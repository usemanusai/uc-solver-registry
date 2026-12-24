#!/usr/bin/env node
/**
 * Download and check every packaged record.
 *
 * A `store` record is checked against the Chrome Web Store update endpoint; an
 * `artifact` record is downloaded from its URL. Either way the bytes are hashed
 * and, for a package, the manifest inside is read back — so a record cannot
 * claim a version the package does not carry, and a URL that starts serving a
 * different build fails CI instead of shipping.
 *
 * `local` records are skipped: the directory is on the operator's machine, not
 * in CI. `scripts/validate.mjs` still checks their shape.
 *
 * Usage:
 *   node scripts/verify-artifact.mjs            # every packaged record
 *   node scripts/verify-artifact.mjs --slug rea-extractor
 *   node scripts/verify-artifact.mjs --offline  # shape only, no network
 */

import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

import { unzipSync } from "fflate";

import { loadRecords } from "./lib.mjs";

const STORE_UPDATE_ENDPOINT = "https://clients2.google.com/service/update2/crx";
const STORE_PRODUCT_VERSION = "120.0.6099.130";
const MIN_PACKAGE_BYTES = 1024;
const DOWNLOAD_TIMEOUT_MS = 60_000;


/** Strip the CRX envelope and return the zip payload. */
export function crxPayload(bytes) {
  if (bytes.length < 16 || bytes.toString("latin1", 0, 4) !== "Cr24") {
    throw new Error("not a CRX package: missing the Cr24 magic");
  }
  const version = bytes.readUInt32LE(4);
  if (version === 3) {
    const headerLength = bytes.readUInt32LE(8);
    const start = 12 + headerLength;
    if (start >= bytes.length) throw new Error("CRX3 header runs past the end of the file");
    return bytes.subarray(start);
  }
  if (version === 2) {
    const publicKeyLength = bytes.readUInt32LE(8);
    const signatureLength = bytes.readUInt32LE(12);
    const start = 16 + publicKeyLength + signatureLength;
    if (start >= bytes.length) throw new Error("CRX2 header runs past the end of the file");
    return bytes.subarray(start);
  }
  throw new Error(`unsupported CRX version ${version}`);
}

/** Read `manifest.json` out of a package. */
export function readManifest(bytes, format) {
  const payload = format === "crx" ? crxPayload(bytes) : bytes;
  let files;
  try {
    files = unzipSync(new Uint8Array(payload));
  } catch (error) {
    throw new Error(`package is not a readable zip: ${error.message}`);
  }
  const entry = files["manifest.json"];
  if (!entry) throw new Error("package carries no manifest.json at its root");
  let manifest;
  try {
    manifest = JSON.parse(Buffer.from(entry).toString("utf-8"));
  } catch (error) {
    throw new Error(`manifest.json does not parse: ${error.message}`);
  }
  return manifest;
}

async function download(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "user-agent": "uc-solver-registry-ci" }
    });
    if (!response.ok) {
      throw new Error(`download failed: HTTP ${response.status} ${response.statusText}`);
    }
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

function storeDownloadUrl(id) {
  const params = new URLSearchParams({
    response: "redirect",
    prodversion: STORE_PRODUCT_VERSION,
    acceptformat: "crx3,crx2",
    x: `id=${id}&uc`
  });
  return `${STORE_UPDATE_ENDPOINT}?${params.toString()}`;
}

async function verifyRecord(record) {
  const problems = [];
  const warnings = [];
  const { source } = record;

  if (source.type === "local") {
    return { skipped: "local source, not reachable from CI", problems, warnings };
  }

  const url = source.type === "store" ? storeDownloadUrl(source.id) : source.url;
  let bytes;
  try {
    bytes = await download(url);
  } catch (error) {
    return { problems: [`${record.slug}: ${error.message}`], warnings };
  }

  if (bytes.length < MIN_PACKAGE_BYTES) {
    problems.push(
      `${record.slug}: package is ${bytes.length} bytes, below the ${MIN_PACKAGE_BYTES}-byte floor`
    );
  }

  if (source.type === "artifact") {
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== source.sha256) {
      problems.push(
        `${record.slug}: sha256 mismatch — record says ${source.sha256}, the URL serves ${digest}`
      );
    }
    if (typeof source.size_bytes === "number" && source.size_bytes !== bytes.length) {
      problems.push(
        `${record.slug}: size mismatch — record says ${source.size_bytes}, the URL serves ${bytes.length}`
      );
    }
  }

  const format = source.type === "store" ? "crx" : source.format;
  let manifest;
  try {
    manifest = readManifest(bytes, format);
  } catch (error) {
    problems.push(`${record.slug}: ${error.message}`);
    return { problems, warnings, bytes: bytes.length };
  }

  const drift = compareVersions(manifest.version, record.version);
  if (drift < 0) {
    problems.push(
      `${record.slug}: record says version ${record.version}, the package carries the older ${manifest.version}`
    );
  } else if (drift > 0) {
    warnings.push(
      `${record.slug}: the package is ${manifest.version}, newer than the recorded ${record.version} — update the record once the patches are re-verified`
    );
  }

  try {
    problems.push(...patchProblems(record, packageScripts(bytes, format)));
  } catch (error) {
    problems.push(`${record.slug}: ${error.message}`);
  }

  if (typeof manifest.name !== "string" || !manifest.name.trim()) {
    problems.push(`${record.slug}: the package manifest has no name`);
  }
  if (manifest.manifest_version !== 3) {
    problems.push(`${record.slug}: the package is manifest v${manifest.manifest_version}, not v3`);
  }

  return {
    problems,
    warnings,
    bytes: bytes.length,
    manifestVersion: manifest.version,
    name: manifest.name
  };
}

/** Every JavaScript file in a package, as text. */
export function packageScripts(bytes, format) {
  const payload = format === "crx" ? crxPayload(bytes) : bytes;
  let files;
  try {
    files = unzipSync(new Uint8Array(payload));
  } catch (error) {
    throw new Error(`package is not a readable zip: ${error.message}`);
  }
  const scripts = [];
  for (const [name, contents] of Object.entries(files)) {
    if (!name.endsWith(".js")) continue;
    scripts.push({ name, text: Buffer.from(contents).toString("utf-8") });
  }
  return scripts;
}

/**
 * Check that every bundle patch still has something to rewrite.
 *
 * A patch is a literal `find` string. When the store ships a new build the
 * string can disappear, and the patch then silently does nothing — which is
 * worse than failing, because the extension keeps its shipped defaults and the
 * run looks like it worked.
 */
export function patchProblems(record, scripts) {
  const problems = [];
  for (const patch of record.bundle_patches || []) {
    const found = scripts.some((script) => script.text.includes(patch.find));
    if (!found) {
      problems.push(
        `${record.slug}: bundle patch "${patch.label}" no longer applies — no packaged script contains ${JSON.stringify(patch.find)}`
      );
    }
  }
  return problems;
}

/** Compare two dotted versions. */
export function compareVersions(left, right) {
  const parse = (value) => String(value).split(/[.+-]/).slice(0, 3).map((part) => Number(part) || 0);
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0);
  }
  return 0;
}

async function main() {
  const args = process.argv.slice(2);
  const offline = args.includes("--offline");
  const slugIndex = args.indexOf("--slug");
  const onlySlug = slugIndex >= 0 ? args[slugIndex + 1] : null;

  const { records, problems: loadProblems } = await loadRecords();
  if (loadProblems.length > 0) {
    for (const problem of loadProblems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  const selected = onlySlug ? records.filter(({ slug }) => slug === onlySlug) : records;
  if (onlySlug && selected.length === 0) {
    console.error(`no record with slug "${onlySlug}"`);
    process.exit(1);
  }

  if (offline) {
    const packaged = selected.filter(({ record }) => record.source.type !== "local");
    console.log(`offline: ${packaged.length} packaged record(s) not downloaded`);
    process.exit(0);
  }

  const failures = [];
  const warnings = [];
  for (const { record } of selected) {
    const result = await verifyRecord(record);
    if (result.skipped) {
      console.log(`skip ${record.slug}: ${result.skipped}`);
      continue;
    }
    if (result.problems.length > 0) {
      for (const problem of result.problems) failures.push(problem);
      console.log(`FAIL ${record.slug}`);
      continue;
    }
    for (const warning of result.warnings) warnings.push(warning);
    console.log(
      `ok   ${record.slug} ${result.manifestVersion} — ${result.bytes} bytes — ${result.name}`
    );
  }

  if (warnings.length > 0) {
    console.log(`\n${warnings.length} warning(s):`);
    for (const warning of warnings) console.log(`  - ${warning}`);
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} problem(s):`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }

  console.log("\nevery packaged record matches its package");
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  await main();
}

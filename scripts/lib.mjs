/**
 * Shared helpers for the registry scripts.
 *
 * The JSON Schema in `schema/` is the gate for shape; this module adds the
 * rules a schema cannot express — that a file is named after its slug, that two
 * records cannot claim the same rotation slot, that a capture record cannot
 * claim it solves a CAPTCHA. Both run in CI, so a record that passes locally
 * passes there.
 */

import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

/** Repository root. */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Directory holding one JSON file per extension. */
export const EXTENSIONS_DIR = join(REPO_ROOT, "registry", "extensions");

/** The composed catalogue. */
export const INDEX_PATH = join(REPO_ROOT, "registry", "index.json");

/** The repository README, whose records table is generated from the index. */
export const README_PATH = join(REPO_ROOT, "README.md");

/** Capabilities that only a capture extension may claim. */
export const CAPTURE_ONLY_CAPABILITIES = ["capture"];

/** Capabilities that only a solver may claim. */
export const SOLVER_ONLY_CAPABILITIES = [
  "recaptcha",
  "hcaptcha",
  "turnstile",
  "image_text",
  "image_grid",
  "numeric_text",
  "slider"
];

/** Read and parse one JSON file. */
export async function readJson(path) {
  const raw = await readFile(path, "utf-8");
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`${path}: ${error.message}`);
  }
}

/** Compile the extension schema once. */
export async function buildValidator() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const schema = await readJson(join(REPO_ROOT, "schema", "extension.schema.json"));
  return ajv.compile(schema);
}

/**
 * Load every record, sorted by slug.
 *
 * A file that does not parse is reported rather than thrown, so one bad record
 * does not hide the rest of the problems in a pull request.
 */
export async function loadRecords() {
  const entries = (await readdir(EXTENSIONS_DIR)).filter((name) => name.endsWith(".json")).sort();
  const records = [];
  const problems = [];
  for (const entry of entries) {
    const path = join(EXTENSIONS_DIR, entry);
    try {
      records.push({ file: entry, slug: entry.replace(/\.json$/, ""), record: await readJson(path) });
    } catch (error) {
      problems.push(`${entry}: ${error.message}`);
    }
  }
  return { records, problems };
}

/** The listing URL for a store ID. */
export function storeListingUrl(id) {
  return `https://chromewebstore.google.com/detail/${id}`;
}

/** Format an ajv error list as one line per problem. */
export function formatAjvErrors(errors) {
  return (errors || []).map((error) => {
    const where = error.instancePath || "(root)";
    const extra = error.params?.allowedValues ? ` (${error.params.allowedValues.join(", ")})` : "";
    return `${where} ${error.message}${extra}`;
  });
}

/**
 * Rules the schema cannot express.
 *
 * Returns one line per problem; an empty array means the set is coherent.
 */
export function semanticProblems(records) {
  const problems = [];
  const slugs = new Map();
  const priorities = new Map();

  for (const { file, slug, record } of records) {
    if (record.slug !== slug) {
      problems.push(`${file}: slug "${record.slug}" does not match the file name`);
    }
    if (slugs.has(record.slug)) {
      problems.push(`${file}: slug "${record.slug}" is already used by ${slugs.get(record.slug)}`);
    } else {
      slugs.set(record.slug, file);
    }

    if (typeof record.priority === "number") {
      if (priorities.has(record.priority)) {
        problems.push(
          `${file}: priority ${record.priority} is already used by ${priorities.get(record.priority)}; rotation order must be unambiguous`
        );
      } else {
        priorities.set(record.priority, file);
      }
    }

    const capabilities = Array.isArray(record.capabilities) ? record.capabilities : [];
    if (record.kind === "capture") {
      const claimed = capabilities.filter((name) => SOLVER_ONLY_CAPABILITIES.includes(name));
      if (claimed.length > 0) {
        problems.push(
          `${file}: a capture record cannot claim ${claimed.join(", ")}; it reports page state and never solves a challenge`
        );
      }
      if (!capabilities.includes("capture")) {
        problems.push(`${file}: a capture record must claim the capture capability`);
      }
    }
    if (record.kind === "solver") {
      const claimed = capabilities.filter((name) => CAPTURE_ONLY_CAPABILITIES.includes(name));
      if (claimed.length > 0) {
        problems.push(`${file}: a solver record cannot claim ${claimed.join(", ")}`);
      }
    }

    const patches = Array.isArray(record.bundle_patches) ? record.bundle_patches : [];
    if (patches.length > 0 && record.source?.type === "local") {
      problems.push(
        `${file}: bundle_patches only apply to a packaged source; a local directory is the operator's own build`
      );
    }

    const hosts = Array.isArray(record.host_patterns) ? record.host_patterns : [];
    for (const host of hosts) {
      if (/[:/]/.test(host)) {
        problems.push(`${file}: host pattern "${host}" must be a bare host suffix, not a URL`);
      }
    }
  }

  return problems;
}

/**
 * Compose the index.
 *
 * `generated_at` is the only field that changes without a record changing, so
 * `--check` compares everything else and ignores it.
 */
export function buildIndex(records, generatedAt) {
  const extensions = [...records]
    .map(({ record }) => record)
    .sort((a, b) => a.priority - b.priority || a.slug.localeCompare(b.slug));
  return {
    schema_version: 1,
    generated_at: generatedAt,
    count: extensions.length,
    extensions
  };
}

/** Stable JSON: sorted keys, two-space indent, trailing newline. */
export function canonicalJson(value) {
  const sort = (input) => {
    if (Array.isArray(input)) return input.map(sort);
    if (input && typeof input === "object") {
      return Object.fromEntries(
        Object.keys(input)
          .sort()
          .map((key) => [key, sort(input[key])])
      );
    }
    return input;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

/** The index with `generated_at` removed, for comparison. */
export function withoutTimestamp(index) {
  const { generated_at: _ignored, ...rest } = index;
  return rest;
}

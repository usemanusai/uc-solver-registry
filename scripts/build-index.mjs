#!/usr/bin/env node
/**
 * Compose `registry/index.json` from the per-extension records.
 *
 * It also refreshes the README's generated records table, so the documentation
 * lists every record in the catalogue.
 *
 * `--check` compares the composed index and the README table against the
 * committed files and exits non-zero when they differ, which is what CI runs:
 * a record edited without rebuilding fails the pull request instead of
 * shipping a stale catalogue or stale documentation.
 *
 * `generated_at` is the only field that changes without a record changing, so
 * `--check` ignores it.
 */

import { readFile, writeFile } from "node:fs/promises";

import {
  INDEX_PATH,
  README_PATH,
  buildIndex,
  canonicalJson,
  loadRecords,
  readJson,
  semanticProblems,
  withoutTimestamp
} from "./lib.mjs";
import { recordsProblems, spliceRecordsBlock } from "./records-table.mjs";

const check = process.argv.includes("--check");

const { records, problems: loadProblems } = await loadRecords();
if (loadProblems.length > 0) {
  console.error("cannot build the index: some records do not parse");
  for (const problem of loadProblems) console.error(`  - ${problem}`);
  process.exit(1);
}

const problems = semanticProblems(records);
if (problems.length > 0) {
  console.error("cannot build the index: the records are not coherent");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

if (check) {
  let committed;
  try {
    committed = await readJson(INDEX_PATH);
  } catch (error) {
    console.error(`registry/index.json is missing or unreadable: ${error.message}`);
    console.error("run `npm run build` and commit the result");
    process.exit(1);
  }
  const expected = buildIndex(records, committed.generated_at || new Date().toISOString());
  const same =
    canonicalJson(withoutTimestamp(committed)) === canonicalJson(withoutTimestamp(expected));
  if (!same) {
    console.error("registry/index.json is out of date");
    console.error("run `npm run build` and commit the result");
    process.exit(1);
  }
  const readme = await readFile(README_PATH, "utf-8");
  const readmeProblems = recordsProblems(readme, expected.extensions);
  if (readmeProblems.length > 0) {
    for (const problem of readmeProblems) console.error(problem);
    process.exit(1);
  }
  console.log(`registry/index.json is current: ${committed.count} record(s)`);
  console.log(`README.md lists all ${committed.count} record(s)`);
  process.exit(0);
}

const index = buildIndex(records, new Date().toISOString());
await writeFile(INDEX_PATH, canonicalJson(index), "utf-8");
console.log(`wrote registry/index.json: ${index.count} record(s)`);
const readme = await readFile(README_PATH, "utf-8");
const updated = spliceRecordsBlock(readme, index.extensions);
if (updated !== readme) {
  await writeFile(README_PATH, updated, "utf-8");
  console.log(`updated README.md: ${index.count} record(s) listed`);
} else {
  console.log(`README.md is current: ${index.count} record(s) listed`);
}

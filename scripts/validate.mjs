#!/usr/bin/env node
/**
 * Validate every record in `registry/extensions/`.
 *
 * Two passes: the JSON Schema for shape, then the semantic rules in `lib.mjs`
 * for coherence. Exits non-zero with one line per problem, so a pull request
 * shows everything that is wrong in one run instead of one problem at a time.
 */

import { buildValidator, formatAjvErrors, loadRecords, semanticProblems } from "./lib.mjs";

const { records, problems: loadProblems } = await loadRecords();
const problems = [...loadProblems];

if (records.length === 0 && loadProblems.length === 0) {
  problems.push("registry/extensions/ holds no records");
}

const validate = await buildValidator();
for (const { file, record } of records) {
  if (!validate(record)) {
    for (const line of formatAjvErrors(validate.errors)) {
      problems.push(`${file}: ${line}`);
    }
  }
}

problems.push(...semanticProblems(records));

if (problems.length > 0) {
  console.error(`registry invalid: ${problems.length} problem(s)`);
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}

const byKind = records.reduce((counts, { record }) => {
  counts[record.kind] = (counts[record.kind] || 0) + 1;
  return counts;
}, {});
const bySource = records.reduce((counts, { record }) => {
  counts[record.source.type] = (counts[record.source.type] || 0) + 1;
  return counts;
}, {});

console.log(
  `registry valid: ${records.length} record(s) — ${Object.entries(byKind)
    .map(([kind, count]) => `${count} ${kind}`)
    .join(", ")}; sources ${Object.entries(bySource)
    .map(([type, count]) => `${count} ${type}`)
    .join(", ")}`
);

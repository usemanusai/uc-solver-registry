/**
 * Render the README's "Current records" table from the composed index.
 *
 * The table is generated, not hand-written: `npm run build` refreshes it next
 * to `registry/index.json`, and `npm run build:check` (plus the unit tests)
 * fails when the README no longer matches the records. Every record in the
 * catalogue therefore appears in the documentation, and a record cannot be
 * added, changed or removed without the table following.
 */

export const RECORDS_START = "<!-- records:start -->";
export const RECORDS_END = "<!-- records:end -->";

const SOURCE_ORDER = ["store", "artifact", "local"];
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

const cell = (value) => String(value).replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

const codeList = (values) => (values.length ? values.map((value) => `\`${value}\``).join(", ") : "none");

function nameCell(record) {
  const name = cell(record.name);
  const url = record.source && record.source.type !== "local" ? record.source.url : null;
  return url ? `[${name}](${url})` : name;
}

function sourceCell(record) {
  const source = record.source;
  if (source.type === "store") return `store \`${source.id}\``;
  if (source.type === "artifact") {
    return `artifact \`${source.format}\` sha256 \`${source.sha256}\`${source.size_bytes ? ` (${source.size_bytes.toLocaleString("en-US")} bytes)` : ""}`;
  }
  return `local \`${source.path}\``;
}

function hostCell(record) {
  return record.host_patterns && record.host_patterns.length
    ? codeList(record.host_patterns)
    : "any host";
}

function summaryLine(extensions) {
  const counts = new Map();
  for (const record of extensions) {
    counts.set(record.source.type, (counts.get(record.source.type) || 0) + 1);
  }
  const total = extensions.length;
  const totalWord = total < NUMBER_WORDS.length ? NUMBER_WORDS[total] : String(total);
  const parts = SOURCE_ORDER.filter((kind) => counts.has(kind)).map((kind) => {
    const n = counts.get(kind);
    const word = n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : String(n);
    return `${word} \`${kind}\``;
  });
  const capitalised = totalWord.charAt(0).toUpperCase() + totalWord.slice(1);
  return `${capitalised} record${total === 1 ? "" : "s"}: ${parts.join(", ")}. Generated from \`registry/index.json\` by \`npm run build\`; do not edit by hand.`;
}

/** The text that goes between the markers in README.md. */
export function renderRecordsBlock(extensions) {
  const rows = [
    "| Slug | Name | Version | Kind | Priority | Capabilities | Host scope | Needs | Source |",
    "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |"
  ];
  for (const record of extensions) {
    rows.push(
      `| \`${record.slug}\` | ${nameCell(record)} | \`${record.version}\` | ${record.kind} | ${record.priority} | ${codeList(record.capabilities)} | ${hostCell(record)} | ${codeList(record.secret_fields || [])} | ${cell(sourceCell(record))} |`
    );
  }
  return `${summaryLine(extensions)}\n\n${rows.join("\n")}`;
}

/** Replace the block in `readme` with the one rendered from `extensions`. */
export function spliceRecordsBlock(readme, extensions) {
  const start = readme.indexOf(RECORDS_START);
  const end = readme.indexOf(RECORDS_END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`README.md is missing ${RECORDS_START} / ${RECORDS_END}`);
  }
  const before = readme.slice(0, start);
  const after = readme.slice(end + RECORDS_END.length);
  return `${before}${RECORDS_START}\n${renderRecordsBlock(extensions)}\n${RECORDS_END}${after}`;
}

/** Problems that make the README's records table stale, empty when current. */
export function recordsProblems(readme, extensions) {
  const start = readme.indexOf(RECORDS_START);
  const end = readme.indexOf(RECORDS_END);
  if (start === -1 || end === -1 || end < start) {
    return [`README.md is missing ${RECORDS_START} / ${RECORDS_END}`];
  }
  const current = readme.slice(start + RECORDS_START.length, end).trim();
  const expected = renderRecordsBlock(extensions).trim();
  if (current !== expected) {
    return ["README.md records table is out of date; run `npm run build` and commit the result"];
  }
  return [];
}

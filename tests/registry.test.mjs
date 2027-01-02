import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";

import { zipSync, strToU8 } from "fflate";

import {
  INDEX_PATH,
  README_PATH,
  REPO_ROOT,
  buildIndex,
  buildValidator,
  canonicalJson,
  formatAjvErrors,
  loadRecords,
  semanticProblems,
  storeListingUrl,
  withoutTimestamp
} from "../scripts/lib.mjs";
import {
  RECORDS_END,
  RECORDS_START,
  recordsProblems,
  renderRecordsBlock,
  spliceRecordsBlock
} from "../scripts/records-table.mjs";
import { crxPayload, readManifest } from "../scripts/verify-artifact.mjs";

const record = (overrides = {}) => ({
  slug: "example",
  name: "Example",
  version: "1.0.0",
  kind: "solver",
  source: { type: "store", id: "a".repeat(32) },
  capabilities: ["image_text"],
  priority: 10,
  notes: "A record used by the tests.",
  ...overrides
});

const entry = (overrides = {}) => ({
  file: `${overrides.slug || "example"}.json`,
  slug: overrides.slug || "example",
  record: record(overrides)
});

describe("the committed registry", () => {
  it("validates every record", async () => {
    const { records, problems } = await loadRecords();
    assert.deepEqual(problems, []);
    assert.ok(records.length >= 7, `only ${records.length} records`);

    const validate = await buildValidator();
    for (const { file, record: value } of records) {
      assert.ok(validate(value), `${file}: ${formatAjvErrors(validate.errors).join("; ")}`);
    }
    assert.deepEqual(semanticProblems(records), []);
  });

  it("has a current index", async () => {
    const { records } = await loadRecords();
    const committed = JSON.parse(await readFile(INDEX_PATH, "utf-8"));
    const expected = buildIndex(records, committed.generated_at);
    assert.equal(
      canonicalJson(withoutTimestamp(committed)),
      canonicalJson(withoutTimestamp(expected))
    );
    assert.equal(committed.count, records.length);
  });

  it("orders the index by rotation priority", async () => {
    const committed = JSON.parse(await readFile(INDEX_PATH, "utf-8"));
    const priorities = committed.extensions.map((value) => value.priority);
    assert.deepEqual(priorities, [...priorities].sort((a, b) => a - b));
  });

  it("keeps the capture record out of the solver slots", async () => {
    const committed = JSON.parse(await readFile(INDEX_PATH, "utf-8"));
    const capture = committed.extensions.filter((value) => value.kind === "capture");
    assert.equal(capture.length, 1);
    assert.equal(capture[0].slug, "rea-extractor");
    assert.ok(capture[0].capabilities.includes("capture"));
    assert.notEqual(
      capture[0].source.type,
      "store",
      "the capture suite has no store listing"
    );
  });

  it("pins the published capture archive by digest", async () => {
    const committed = JSON.parse(await readFile(INDEX_PATH, "utf-8"));
    const capture = committed.extensions.find((value) => value.slug === "rea-extractor");
    assert.equal(capture.source.type, "artifact");
    assert.match(capture.source.url, /^https:\/\//);
    assert.match(capture.source.sha256, /^[0-9a-f]{64}$/);
    assert.ok(["crx", "zip"].includes(capture.source.format));
  });
});

describe("the schema", () => {
  it("accepts a minimal record", async () => {
    const validate = await buildValidator();
    assert.ok(validate(record()), formatAjvErrors(validate.errors).join("; "));
  });

  it("rejects a store id that is not 32 characters from a to p", async () => {
    const validate = await buildValidator();
    assert.ok(!validate(record({ source: { type: "store", id: "z".repeat(32) } })));
    assert.ok(!validate(record({ source: { type: "store", id: "abc" } })));
  });

  it("rejects an artifact without a pinned digest", async () => {
    const validate = await buildValidator();
    assert.ok(
      !validate(
        record({
          source: { type: "artifact", url: "https://example.com/x.crx", format: "crx" }
        })
      )
    );
    assert.ok(
      validate(
        record({
          source: {
            type: "artifact",
            url: "https://example.com/x.crx",
            format: "crx",
            sha256: "a".repeat(64)
          }
        })
      )
    );
  });

  it("rejects an artifact over plain http", async () => {
    const validate = await buildValidator();
    assert.ok(
      !validate(
        record({
          source: {
            type: "artifact",
            url: "http://example.com/x.crx",
            format: "crx",
            sha256: "a".repeat(64)
          }
        })
      )
    );
  });

  it("rejects an unknown source type", async () => {
    const validate = await buildValidator();
    assert.ok(!validate(record({ source: { type: "ftp", path: "/x" } })));
  });

  it("rejects an unknown capability", async () => {
    const validate = await buildValidator();
    assert.ok(!validate(record({ capabilities: ["telepathy"] })));
  });

  it("rejects a slug that is not kebab-case", async () => {
    const validate = await buildValidator();
    assert.ok(!validate(record({ slug: "Not_Kebab" })));
  });
});

describe("the semantic rules", () => {
  it("rejects a slug that does not match the file name", () => {
    const problems = semanticProblems([{ file: "other.json", slug: "other", record: record() }]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /does not match the file name/);
  });

  it("rejects two records sharing a priority", () => {
    const problems = semanticProblems([
      entry({ slug: "one" }),
      entry({ slug: "two" })
    ]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /rotation order must be unambiguous/);
  });

  it("rejects a capture record that claims a CAPTCHA family", () => {
    const problems = semanticProblems([
      entry({ kind: "capture", capabilities: ["capture", "turnstile"] })
    ]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /cannot claim turnstile/);
  });

  it("rejects a capture record without the capture capability", () => {
    const problems = semanticProblems([entry({ kind: "capture", capabilities: ["detection"] })]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /must claim the capture capability/);
  });

  it("rejects a solver that claims capture", () => {
    const problems = semanticProblems([entry({ kind: "solver", capabilities: ["capture"] })]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /a solver record cannot claim capture/);
  });

  it("rejects bundle patches on a local source", () => {
    const problems = semanticProblems([
      entry({
        source: { type: "local", path: "~/ext" },
        bundle_patches: [{ find: "a", replace: "b", label: "c" }]
      })
    ]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /only apply to a packaged source/);
  });

  it("rejects a host pattern that is a URL", () => {
    const problems = semanticProblems([entry({ host_patterns: ["https://example.com/login"] })]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /bare host suffix/);
  });

  it("accepts a coherent set", () => {
    assert.deepEqual(
      semanticProblems([
        entry({ slug: "one", priority: 10 }),
        entry({ slug: "two", priority: 20, kind: "capture", capabilities: ["capture"] })
      ]),
      []
    );
  });
});

describe("the index", () => {
  it("sorts by priority then slug", () => {
    const index = buildIndex(
      [
        { record: record({ slug: "b", priority: 20 }) },
        { record: record({ slug: "a", priority: 20 }) },
        { record: record({ slug: "c", priority: 10 }) }
      ],
      "2026-01-01T00:00:00.000Z"
    );
    assert.deepEqual(
      index.extensions.map((value) => value.slug),
      ["c", "a", "b"]
    );
    assert.equal(index.count, 3);
    assert.equal(index.schema_version, 1);
  });

  it("serialises with sorted keys", () => {
    const text = canonicalJson({ b: 1, a: { d: 2, c: 3 } });
    assert.equal(text, '{\n  "a": {\n    "c": 3,\n    "d": 2\n  },\n  "b": 1\n}\n');
  });

  it("drops the timestamp when comparing", () => {
    assert.deepEqual(withoutTimestamp({ generated_at: "x", count: 1 }), { count: 1 });
  });
});

describe("the README catalog", () => {
  const readmeBody = async () => {
    const readme = await readFile(README_PATH, "utf-8");
    const start = readme.indexOf(RECORDS_START);
    const end = readme.indexOf(RECORDS_END);
    assert.ok(start !== -1 && end > start, "README.md needs the records markers");
    return readme.slice(start + RECORDS_START.length, end);
  };

  it("lists every record in the index, in index order", async () => {
    const committed = JSON.parse(await readFile(INDEX_PATH, "utf-8"));
    const readme = await readFile(README_PATH, "utf-8");
    assert.deepEqual(recordsProblems(readme, committed.extensions), []);
    const body = await readmeBody();
    const listed = [...body.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((match) => match[1]);
    assert.deepEqual(listed, committed.extensions.map((value) => value.slug));
  });

  it("states the record count and the source kinds", async () => {
    const committed = JSON.parse(await readFile(INDEX_PATH, "utf-8"));
    const kinds = committed.extensions.map((value) => value.source.type);
    const count = (kind) => kinds.filter((value) => value === kind).length;
    const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    const body = await readmeBody();
    const expected = `Ten records: ${words[count("store")]} \`store\`, ${words[count("artifact")]} \`artifact\`, ${words[count("local")]} \`local\`.`;
    assert.ok(body.includes(expected), body.split("\n")[0]);
  });

  it("names each record's version, priority, capabilities and source", async () => {
    const committed = JSON.parse(await readFile(INDEX_PATH, "utf-8"));
    const body = await readmeBody();
    for (const record of committed.extensions) {
      const row = body.split("\n").find((line) => line.startsWith(`| \`${record.slug}\` |`));
      assert.ok(row, `${record.slug} has no row in README.md`);
      assert.ok(row.includes(`| \`${record.version}\` |`), `${record.slug}: version missing`);
      assert.ok(row.includes(`| ${record.priority} |`), `${record.slug}: priority missing`);
      for (const capability of record.capabilities) {
        assert.ok(row.includes(`\`${capability}\``), `${record.slug}: capability ${capability} missing`);
      }
      if (record.source.type === "store") assert.ok(row.includes(record.source.id), `${record.slug}: store id missing`);
      if (record.source.type === "artifact") assert.ok(row.includes(record.source.sha256), `${record.slug}: sha256 missing`);
      if (record.source.type === "local") assert.ok(row.includes(record.source.path), `${record.slug}: local path missing`);
    }
  });
});

describe("the records table renderer", () => {
  const sample = [
    record({ slug: "zeta", name: "Zeta", priority: 20, capabilities: ["image_text"] }),
    record({
      slug: "alpha",
      name: "Alpha",
      priority: 10,
      capabilities: ["recaptcha", "detection"],
      source: { type: "artifact", url: "https://example.com/a.zip", format: "zip", sha256: "b".repeat(64) }
    }),
    record({
      slug: "local-one",
      name: "Local One",
      priority: 30,
      source: { type: "local", path: "/opt/local-one" },
      secret_fields: ["api_key"]
    })
  ];

  it("renders a row per record with a summary of the source kinds", () => {
    const block = renderRecordsBlock(sample);
    const lines = block.split("\n");
    assert.equal(lines[0], "Three records: one `store`, one `artifact`, one `local`. Generated from `registry/index.json` by `npm run build`; do not edit by hand.");
    assert.deepEqual(
      lines.filter((line) => line.startsWith("| `")).map((line) => line.split("|")[1].trim()),
      ["`zeta`", "`alpha`", "`local-one`"]
    );
    assert.ok(block.includes("`api_key`"), "secret fields are listed");
    assert.ok(block.includes("`/opt/local-one`"), "local path is listed");
    assert.ok(block.includes("b".repeat(64)), "artifact digest is listed");
  });

  it("splices the block between the markers", () => {
    const readme = `# Title\n\n${RECORDS_START}\nold\n${RECORDS_END}\n\n## Next\n`;
    const updated = spliceRecordsBlock(readme, sample);
    assert.ok(updated.startsWith("# Title\n\n" + RECORDS_START + "\n"));
    assert.ok(updated.endsWith(RECORDS_END + "\n\n## Next\n"));
    assert.deepEqual(recordsProblems(updated, sample), []);
  });

  it("reports a stale block", () => {
    const readme = `${RECORDS_START}\n| only a header |\n${RECORDS_END}\n`;
    assert.deepEqual(recordsProblems(readme, sample), [
      "README.md records table is out of date; run `npm run build` and commit the result"
    ]);
  });

  it("reports missing markers", () => {
    assert.equal(recordsProblems("# no markers\n", sample).length, 1);
    assert.match(recordsProblems(`${RECORDS_END}\n${RECORDS_START}\n`, sample)[0], /missing/);
    assert.throws(() => spliceRecordsBlock("# no markers\n", sample), /missing/);
  });
});

describe("the package reader", () => {
  const manifest = { manifest_version: 3, name: "Fixture", version: "1.2.3" };
  const zip = () =>
    Buffer.from(
      zipSync({
        "manifest.json": strToU8(JSON.stringify(manifest)),
        "background.js": strToU8("console.log(1);")
      })
    );

  it("reads a manifest out of a zip", () => {
    assert.deepEqual(readManifest(zip(), "zip"), manifest);
  });

  it("strips a CRX3 header", () => {
    const payload = zip();
    const header = Buffer.alloc(12);
    header.write("Cr24", 0, "latin1");
    header.writeUInt32LE(3, 4);
    header.writeUInt32LE(0, 8);
    const crx = Buffer.concat([header, payload]);
    assert.deepEqual(crxPayload(crx), payload);
    assert.deepEqual(readManifest(crx, "crx"), manifest);
  });

  it("strips a CRX2 header", () => {
    const payload = zip();
    const header = Buffer.alloc(16);
    header.write("Cr24", 0, "latin1");
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(4, 8);
    header.writeUInt32LE(8, 12);
    const crx = Buffer.concat([header, Buffer.alloc(12), payload]);
    assert.deepEqual(crxPayload(crx), payload);
  });

  it("refuses a file that is not a CRX", () => {
    assert.throws(() => crxPayload(Buffer.from("not a crx at all")), /Cr24 magic/);
  });

  it("refuses a package with no manifest", () => {
    const bare = Buffer.from(zipSync({ "readme.txt": strToU8("hi") }));
    assert.throws(() => readManifest(bare, "zip"), /no manifest\.json/);
  });

  it("refuses a manifest that does not parse", () => {
    const broken = Buffer.from(zipSync({ "manifest.json": strToU8("{not json") }));
    assert.throws(() => readManifest(broken, "zip"), /does not parse/);
  });
});

describe("the store listing URL", () => {
  it("derives the listing from the id", () => {
    assert.equal(
      storeListingUrl("a".repeat(32)),
      `https://chromewebstore.google.com/detail/${"a".repeat(32)}`
    );
  });
});

describe("the repository layout", () => {
  it("keeps the schema next to the scripts that read it", async () => {
    const schema = JSON.parse(
      await readFile(join(REPO_ROOT, "schema", "extension.schema.json"), "utf-8")
    );
    assert.equal(schema.$id.endsWith("extension.schema.json"), true);
    assert.ok(schema.required.includes("slug"));
    assert.ok(schema.required.includes("source"));
  });
});

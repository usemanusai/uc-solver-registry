# UC solver registry

The catalogue of browser extensions the [UC-2](https://github.com/usemanusai/UC-2) validator installs, and the CI that keeps it honest.

One JSON file per extension. A pull request adds, updates, or removes a record; CI proves the record matches its schema, that the set is coherent, and that the package it names is really the package it describes. Merging to `main` publishes the composed catalogue.

## The three source kinds

A record says where its extension comes from. Nothing here assumes the Chrome Web Store.

| `source.type` | What it means | Who can use it |
| :--- | :--- | :--- |
| `store` | A Chrome Web Store ID. CI downloads the CRX from the store update endpoint. | Anyone |
| `artifact` | A direct HTTPS URL to a `.crx` or `.zip`, with a pinned SHA-256. Any host: a GitHub release, an object store, a self-hosted server. | Anyone |
| `local` | An unpacked directory on the operator's machine. `%USERPROFILE%` and `~` expand to the home directory. | The operator's own build |

`artifact` is the one that matters for a private extension: publish the package wherever you like, pin its digest here, and the validator installs it without a store listing. The `rea-extractor` record is the worked example — its archive is attached to the [rea-v4.4.0 release](https://github.com/usemanusai/uc-solver-registry/releases/tag/rea-v4.4.0) in this repository, and the record pins its SHA-256.

## Adding an extension

1. Write `registry/extensions/<slug>.json`. The file name is the slug.
2. Run `npm install`, then `npm run validate`.
3. Run `npm run build` to regenerate `registry/index.json`, and commit both files.
4. Run `npm run verify` if the record is packaged — it downloads the package and reads the manifest back.
5. Open a pull request.

`CONTRIBUTING.md` has the field-by-field reference.

## Removing or updating one

Delete or edit the file, then `npm run build` and commit the regenerated index. CI fails a pull request that changes a record without rebuilding the index, so the catalogue can never drift from the records.

## What CI checks

`ci.yml` runs two jobs.

**Schema and index** — the unit tests, the JSON Schema for every record, the semantic rules (a file named after its slug, no two records sharing a rotation slot, a capture record that cannot claim it solves a CAPTCHA, bundle patches only on a packaged source, host patterns that are bare suffixes), and that the committed index matches the records.

**Packages match their records** — every packaged record is downloaded, hashed, and unpacked. The manifest inside must carry the recorded version (a newer store build is a warning, an older one is a failure), be manifest v3, and have a name. Every `bundle_patches` entry must still find its literal string in the packaged JavaScript — a patch that no longer applies silently does nothing, which is worse than failing.

## Consuming the catalogue

The live catalogue is `registry/index.json` on `main`:

```
https://raw.githubusercontent.com/usemanusai/uc-solver-registry/main/registry/index.json
```

`publish.yml` also cuts a dated release (`registry-YYYY.MM.DD`) with the index attached, so a consumer can pin a known-good catalogue instead of tracking `main`.

## Trust model

There is no signature. The index is served over HTTPS from this repository, and every `artifact` record pins the SHA-256 of the exact bytes it expects — so a compromised host cannot swap the package without failing CI and the consumer's own check. A `store` record trusts the Chrome Web Store's own signing.

That is the same model as an npm lockfile. It is stated plainly here rather than dressed up as something stronger.

## Layout

```
registry/extensions/   one record per extension
registry/index.json    the composed catalogue, generated
schema/                JSON Schema for a record and for the index
scripts/               validate, build-index, verify-artifact
tests/                 the scripts' own tests
```

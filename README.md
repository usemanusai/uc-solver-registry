# UC solver registry

The catalogue of browser extensions the [UC-2](https://github.com/usemanusai/UC-2) validator installs, and the CI that keeps it honest.

One JSON file per extension. A pull request adds, updates, or removes a record; CI proves the record matches its schema, that the set is coherent, and that the package it names is really the package it describes. Merging to `main` publishes the composed catalogue.

## Current records

<!-- records:start -->
Ten records: eight `store`, one `artifact`, one `local`. Generated from `registry/index.json` by `npm run build`; do not edit by hand.

| Slug | Name | Version | Kind | Priority | Capabilities | Host scope | Needs | Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `raptor-recaptcha` | [Free AI ReCaptcha Solver by Raptor (Captcha Plugin)](https://chromewebstore.google.com/detail/free-ai-recaptcha-solver/iomcoelgdkghlligeempdbfcaobodacg) | `0.2.4900` | solver | 10 | `recaptcha`, `detection` | any host | none | store `iomcoelgdkghlligeempdbfcaobodacg` |
| `raptor-turnstile` | [Captcha Plugin: Turnstile Solver by Raptor](https://chromewebstore.google.com/detail/captcha-plugin-turnstile/ijmhjekchmipnifjiahkapifokdffffo) | `0.0.21` | solver | 12 | `turnstile`, `detection` | any host | none | store `ijmhjekchmipnifjiahkapifokdffffo` |
| `nonecap-hcaptcha` | [hCaptcha Solver by NoneCap](https://chromewebstore.google.com/detail/hcaptcha-solver-by-noneca/kahepbmokpbbkfognbmimpmnlfibcolf) | `0.3.123` | solver | 14 | `hcaptcha`, `detection` | any host | none | store `kahepbmokpbbkfognbmimpmnlfibcolf` |
| `inpainting-slider` | UC Inpainting Slider Solver | `1.0.0` | solver | 16 | `slider`, `detection` | any host | none | local `/opt/uc-extensions/inpainting_slider` |
| `captcha-helper` | [Captcha Helper](https://chromewebstore.google.com/detail/captcha-helper/jdpjgicecfidnfbpfdnihpjhpjcahada) | `2.0.1` | solver | 20 | `image_text`, `numeric_text`, `image_grid`, `slider`, `detection` | any host | none | store `jdpjgicecfidnfbpfdnihpjhpjcahada` |
| `captchax` | [CaptchaX - Auto CAPTCHA Recognition](https://chromewebstore.google.com/detail/captchax-auto-captcha-rec/chfieifmclkhjakoadihfkiengbokicf) | `1.2.7` | solver | 24 | `image_text`, `detection` | any host | none | store `chfieifmclkhjakoadihfkiengbokicf` |
| `blazcaptcha` | [BlazCaptcha: Free and Lightweight Image Captcha Solver](https://chromewebstore.google.com/detail/blazcaptcha-free-and-ligh/gkmfeoalfalpfokmllngkdolbahpjjba) | `1.2.0` | solver | 28 | `image_text`, `detection` | any host | none | store `gkmfeoalfalpfokmllngkdolbahpjjba` |
| `auto-captcha-llm` | [Auto CAPTCHA with LLM](https://chromewebstore.google.com/detail/auto-captcha-with-llm/opmhaocokfchpadepjolomhlgeopjdgo) | `3.0.3` | solver | 32 | `numeric_text`, `image_text` | any host | `byok_provider`, `byok_api_key`, `byok_model` | store `opmhaocokfchpadepjolomhlgeopjdgo` |
| `rea-extractor` | [REA Polymorphic Network, CSS, API & Full-Spectrum Extractor](https://github.com/usemanusai/uc-solver-registry/releases/download/rea-v4.4.0/rea-extractor-4.4.0.zip) | `4.4.0` | capture | 36 | `capture`, `detection` | any host | none | artifact `zip` sha256 `114e80b149ca278025c8a17f5b9f5bf52b3fa4f489a3b8a992b35fb9a0199d63` (419,126 bytes) |
| `universal-captcha-detector` | [Universal CAPTCHA Detector](https://chromewebstore.google.com/detail/universal-captcha-detecto/hkcccjmddpbainifnoomlihpiolmkkpi) | `1.0.0` | solver | 40 | `detection` | any host | none | store `hkcccjmddpbainifnoomlihpiolmkkpi` |
<!-- records:end -->

Each record's `notes`, `maintainer`, `min_uc_version` and `bundle_patches` stay in `registry/extensions/<slug>.json` and in `registry/index.json`.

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
3. Run `npm run build` to regenerate `registry/index.json` and the records table in this README, and commit the record, the index and the README together.
4. Run `npm run verify` if the record is packaged — it downloads the package and reads the manifest back.
5. Open a pull request.

`CONTRIBUTING.md` has the field-by-field reference.

## Removing or updating one

Delete or edit the file, then `npm run build` and commit the regenerated index and README table. CI fails a pull request that changes a record without rebuilding, so the catalogue and its documentation can never drift from the records.

## What CI checks

`ci.yml` runs two jobs.

**Schema and index** — the unit tests, the JSON Schema for every record, the semantic rules (a file named after its slug, no two records sharing a rotation slot, a capture record that cannot claim it solves a CAPTCHA, bundle patches only on a packaged source, host patterns that are bare suffixes), that the committed index matches the records, and that the records table in this README lists exactly the index's records.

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
scripts/               validate, build-index, records-table, verify-artifact
tests/                 the scripts' own tests
```

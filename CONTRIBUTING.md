# Contributing a record

One file per extension, `registry/extensions/<slug>.json`. The file name is the slug, and the slug inside the file must match it.

## Required fields

| Field | Type | Notes |
| :--- | :--- | :--- |
| `slug` | string | Kebab-case, unique, matches the file name. |
| `name` | string | The extension's own name. |
| `version` | string | The build this record describes. CI compares it against the package manifest. |
| `kind` | `solver` \| `capture` | `solver` fills or clears a challenge; `capture` reports page state and never fills. |
| `source` | object | See below. |
| `capabilities` | string[] | What it can do. |
| `priority` | integer | Rotation order, lower first. Must be unique across the registry. |
| `notes` | string | Why it sits at this position. |

## Optional fields

| Field | Type | Default | Notes |
| :--- | :--- | :--- | :--- |
| `host_patterns` | string[] | `[]` | Bare host suffixes. Empty means every host. |
| `secret_fields` | string[] | `[]` | Operator-provided values the extension cannot run without. |
| `bundle_patches` | object[] | `[]` | Literal rewrites applied at unpack time. Packaged sources only. |
| `maintainer` | string | — | Who owns the record. |
| `min_uc_version` | string | — | Oldest UC-2 release that understands the record. |

## Sources

```json
{ "type": "store", "id": "ijmhjekchmipnifjiahkapifokdffffo" }
```

The ID is 32 characters from `a` to `p`. `url` is optional and derived from the ID when omitted.

```json
{
  "type": "artifact",
  "url": "https://github.com/usemanusai/rea-chrome-extension/releases/download/v4.4.0/rea-4.4.0.crx",
  "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
  "format": "crx",
  "size_bytes": 123456
}
```

HTTPS only. `sha256` is lowercase hex and is the whole point: CI downloads the URL and refuses a mismatch, so the record pins the exact bytes. `format` is `crx` for a signed Chrome package or `zip` for an unpacked archive. `size_bytes` is optional and checked when present.

```json
{ "type": "local", "path": "%USERPROFILE%\\.mcp\\rea-chrome-extension" }
```

A directory on the operator's machine. `%USERPROFILE%` and `~` expand to the home directory. CI cannot reach it, so it checks the shape and skips the download.

## Capabilities

`recaptcha`, `hcaptcha`, `turnstile`, `image_text`, `image_grid`, `numeric_text`, `slider`, `detection`, `site_autofill`, `capture`.

A `capture` record may claim only `capture` and `detection`. A `solver` record may not claim `capture`. CI enforces both.

## Secret fields

`gemini_api_key`, `cloud_vision_api_key`, `custom_model`, `byok_provider`, `byok_api_key`, `byok_model`, `byok_base_url`.

These name what the operator must supply. The values never live in this repository.

## Bundle patches

```json
{ "find": "onboardingComplete:!1}", "replace": "onboardingComplete:!0}", "label": "onboarding complete" }
```

`find` is a literal string in the packaged JavaScript. CI unpacks the package and fails the pull request when no script contains it, because a patch that no longer applies silently does nothing — the extension keeps its shipped defaults and the run looks like it worked.

Patches are rejected on a `local` source: that directory is the operator's own build, not something to rewrite.

## Before you open a pull request

```sh
npm install
npm run validate     # schema and semantic rules
npm run build        # regenerate registry/index.json
npm run verify       # download the package and read its manifest back
npm test
```

Commit `registry/index.json` with the record. CI fails a pull request that changes a record without rebuilding the index.

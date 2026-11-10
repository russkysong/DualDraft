# Project identity

Canonical configuration for DualDraft. Updated during `setup` or when hosting
changes. Other files point here; do not duplicate these facts elsewhere.

## Identity

| Field | Value |
|-------|-------|
| Name | DualDraft |
| Maintainer | russkysong |
| License | Proprietary (see [LICENSE](../LICENSE)) |
| Product | Two-column bilingual `.docx` draft generator |

## Source control

| Field | Value |
|-------|-------|
| Canonical remote | https://codeberg.org/russkysong/dualdraft.git |
| Host | Codeberg (not GitHub) |
| PRs / issues | On Codeberg only |

## Production

| Field | Value |
|-------|-------|
| App URL | https://dualdraft.pages.dev/app/ |
| Hosting | Cloudflare Pages |
| API | `functions/api/translate.ts` (DeepL + fallback) |

## Privacy

- Documents pass through the translation proxy and are never stored or logged.
- No telemetry, no accounts, no user API keys.

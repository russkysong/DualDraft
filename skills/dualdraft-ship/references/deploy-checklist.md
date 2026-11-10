# Deploy checklist

| Step | Action |
|------|--------|
| 1 | `03-verify` artifact = PASS |
| 2 | `npm run check` exits 0 |
| 3 | `npm run build:site` succeeds |
| 4 | Human confirms deploy (unless `_config` says auto) |
| 5 | `npm run deploy` if approved |
| 6 | Record URL in `04-ship/output/[slug]-ship.md` |

Secrets: `DEEPL_API_KEY` in Cloudflare Pages env / `.dev.vars` locally — never commit.

Canonical remote: Codeberg only.

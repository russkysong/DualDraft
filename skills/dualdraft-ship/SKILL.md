---
name: dualdraft-ship
description: This skill should be used when building DualDraft for production, running npm run build:site or deploy, wrangler pages deploy, or executing stages/04-ship after verification.
---

# DualDraft ship

## Gate (mandatory)

**Do not deploy** unless `stages/03-verify/output/` shows **overall PASS** for
the current task. If verify failed, return to `02-implement`.

Read `stages/04-ship/CONTEXT.md` before acting.

## Commands

From `_config/dev-environment.md`:

```bash
npm run check          # before ship
npm run build:site     # landing + /app/ + download artifact
npm run deploy         # build:site + wrangler pages deploy
```

Production URL: `_config/project.md` (default `https://dualdraft.pages.dev/app/`).

## Build outputs

| Script | Output |
|--------|--------|
| `npm run build` | Single HTML → `.build/▶ Open DualDraft.html` (gitignored; tests and `build:site` use it) |
| `npm run ship:html` | Build, then copy to the tracked `▶ Open DualDraft.html` for a release commit |
| `npm run build:site` | `dist/` with landing at `/`, app at `/app/` |

## Ship artifact

Write `stages/04-ship/output/[slug]-ship.md`:

- Commands run
- Build paths
- Deploy URL (if deployed)
- Timestamp

## Privacy audit before deploy

Confirm no new logging of user document content in `functions/api/translate.ts`.

## References

- Deploy checklist: `references/deploy-checklist.md`

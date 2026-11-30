# 03-verify — Checks and QA

Confirm the implementation meets the plan's acceptance criteria.

## Inputs

| Source | File/Location | Section/Scope | Why |
|--------|--------------|---------------|-----|
| Plan | `../01-plan/output/` | Acceptance criteria section | Pass conditions |
| Implementation | `../02-implement/output/` | Full file | What changed |
| Size tiers | `../../_config/qa-size-tiers.md` | Full file | Free Hosted vs unlock/Local caps — use on every “QA test” |
| Conventions | `../../shared/build-conventions.md` | "Checks before ship" | Commands to run |
| Skills | `../../skills/` | Per plan task type | Format / engine verify checklists |

## Process

1. Run `npm run check`. Record pass/fail.
2. If format task: confirm code matches `shared/format-spec.md`.
3. Manual smoke / **QA test** as needed (dev server, sample doc). Note steps taken.
   When the user asks for a QA test, load `_config/qa-size-tiers.md` and pick
   fixtures that match Free Hosted vs DeepL unlock vs Local caps.
   UI in a real browser: Cursor browser MCP, or `node scripts/devtools/preview-layout-proof.mjs`.
   Never exec `/Applications/Chromium.app/Contents/MacOS/Chromium`, never
   Playwright `executablePath` of the user’s Chromium.app, never `killall Chromium`.
4. Mark each acceptance criterion PASS or FAIL.
5. Save `output/[slug]-verification.md`. If any FAIL, stop before `04-ship`.

## Audit

| Check | Pass Condition |
|-------|---------------|
| Typecheck | `npm run check` exits 0 |
| Scope | Changes match plan file list (or documented deviations) |
| Format | If DOCX task, grid/fonts match `shared/format-spec.md` |
| Privacy | No logging of user document content added |

## Outputs

| Artifact | Location | Format |
|----------|----------|--------|
| Verification report | `output/[slug]-verification.md` | Markdown: command results, criteria table, overall PASS/FAIL |

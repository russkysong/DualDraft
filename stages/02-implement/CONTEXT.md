# 02-implement — Code changes

Execute the plan from `01-plan`. Edit `src/` and `functions/` directly; record
what changed in the output artifact.

## Inputs

| Source | File/Location | Section/Scope | Why |
|--------|--------------|---------------|-----|
| Plan | `../01-plan/output/` | Full `[slug]-plan.md` | Scope and file list |
| Conventions | `../../shared/build-conventions.md` | Full file | Coding rules |
| Format (if layout) | `../../shared/format-spec.md` | Full file | Must match spec |
| Target sources | `../../src/`, `../../functions/` | Per plan | Implementation |
| Skills | `../../skills/` | Per plan task type | Format / engine / ship rules |

## Process

1. Read the plan artifact from `01-plan/output/`.
2. Implement changes in the listed files only (expand scope only with human OK).
3. If format spec changed, update `shared/format-spec.md` before code.
4. Run `npm run check` locally if possible; fix type errors introduced.
5. Write `output/[slug]-implementation.md` listing files changed and any follow-ups.

## Outputs

| Artifact | Location | Format |
|----------|----------|--------|
| Implementation notes | `output/[slug]-implementation.md` | Markdown: files changed, deviations, open questions |

# DualDraft — Task Routing

Read this when entering the workspace. Pick a task type, open the matching stage,
then read that stage's `CONTEXT.md`.

## Pipeline

```
01-plan  →  02-implement  →  03-verify  →  04-ship
 scope        code            checks         deploy
```

Each stage writes artifacts to its `output/` folder. Edit any output before the
next stage runs; the agent reads whatever is on disk.

## Task routing table

| Task | Stage | Also load | Skill |
|------|-------|-----------|-------|
| Feature, enhancement | `stages/01-plan/` | `shared/architecture.md`, `shared/file-map.md` | `dualdraft-workspace` |
| Bug fix | `stages/01-plan/` | `shared/architecture.md`, affected `src/` files | `dualdraft-workspace` |
| Format / DOCX layout | `stages/01-plan/` | `shared/format-spec.md` (full file) | `dualdraft-format` |
| UI / styling | `stages/01-plan/` | `shared/ui-kits/`, `src/app.css` | `dualdraft-workspace` |
| Translation engine / API | `stages/01-plan/` | `functions/api/translate.ts`, `src/engine.ts` | `dualdraft-engine` |
| Verify only (code done) | `stages/03-verify/` | prior `output/*-plan.md` if it exists | `dualdraft-workspace` |
| Deploy / release | `stages/04-ship/` | `stages/03-verify/output/` (must pass) | `dualdraft-ship` |
| Quality research loop | `program.md` | `scripts/eval/autoresearch-eval.mts` (do not edit) | `dualdraft-autoresearch` |
| Onboarding | `setup/questionnaire.md` | `_config/` templates | `dualdraft-workspace` |

## User paths (not ICM pipeline)

Translators using **ChatGPT, Cursor, or another AI agent** → `docs/choose-your-path.md` Path 2
(`consumer/ai-agent-kit/`). Do not point them at maintainer `skills/` or stages.

## Stable reference (Layer 3)

| File | Purpose |
|------|---------|
| `_config/project.md` | Identity, license, remote URL |
| `_config/dev-environment.md` | Local dev and secrets |
| `_config/qa-size-tiers.md` | Free Hosted vs unlock/Local size caps (QA test law) |
| `shared/architecture.md` | System design |
| `shared/format-spec.md` | Two-column DOCX spec (the law) |
| `shared/file-map.md` | What each source file does |
| `shared/build-conventions.md` | Coding rules for this repo |
| `shared/ui-kits/` | React UI reference (not production code) |
| `skills/` | Maintainer domain skills — developers only; see `docs/choose-your-path.md` |
| `consumer/ai-agent-kit/` | AI agent kit for translators (Path 2) |

## Per-run input (Layer 4)

User-provided task description, sample documents, and prior stage `output/`
artifacts. Collect the task slug and goal at the start of `01-plan`.

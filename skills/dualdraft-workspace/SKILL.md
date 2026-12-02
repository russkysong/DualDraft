---
name: dualdraft-workspace
description: This skill should be used when working in the DualDraft repository — ICM task routing, pipeline stages, setup/status triggers, Codeberg and proprietary rules, or any change to src/, functions/, or shared/ docs.
---

# DualDraft workspace (ICM)

DualDraft is a proprietary bilingual `.docx` translator (ko/en/ru/ja). Agents
follow **Interpretable Context Methodology**: load only what the current stage
contract specifies.

## User paths (not ICM)

| User | Direct to |
|------|-----------|
| Translator, AI agent chat only | `docs/choose-your-path.md` Path 2 → `consumer/ai-agent-kit/` |
| Developer in this repo | ICM pipeline below |

Do not give chat users maintainer `skills/` or `npm run check` workflows.

## Layer map

| Layer | Path | When to load |
|-------|------|--------------|
| L0 | `AGENTS.private.md` if present, else `CONTEXT.md` | Always (repo entry) |
| L1 | `CONTEXT.private.md` if present, else `CONTEXT.md` / `docs/agent-workspace.md` | Pick task type → stage |
| L3 | `shared/`, `_config/`, `skills/` | Per task / stage Inputs |
| L4 | `stages/*/output/` | Prior stage handoffs |

## Pipeline

```
01-plan → 02-implement → 03-verify → 04-ship
```

Each stage has `CONTEXT.md` (Inputs / Process / Outputs). Write artifacts to
that stage's `output/` folder only.

## Task routing (summary)

| Task | Start | Domain skill |
|------|-------|--------------|
| Feature, bug | `stages/01-plan/` | per task type below |
| Format / DOCX | `stages/01-plan/` | `dualdraft-format` |
| UI / styling | `stages/01-plan/` | — (ui-kits only) |
| Translation / API | `stages/01-plan/` | `dualdraft-engine` |
| Verify only | `stages/03-verify/` | — |
| Deploy | `stages/04-ship/` | `dualdraft-ship` |
| Onboarding | `setup/questionnaire.md` | — |

Full table: `CONTEXT.md`.

## Trigger keywords

**`setup`** — Read `setup/questionnaire.md`, collect answers in one pass, write
`_config/project.md` and `_config/dev-environment.md`, grep for `{{PLACEHOLDER}}`.

**`status`** — Scan `stages/*/output/`. Mark COMPLETE when files exist besides
`.gitkeep`. Render:

```
Pipeline Status: dualdraft

  [01-plan]  ------>  [02-implement]  ------>  [03-verify]  ------>  [04-ship]
     STATE                  STATE                  STATE                STATE
```

## Hard rules

- Code lives in `src/` and `functions/` only; do not reorganize `src/`.
- `shared/format-spec.md` is format law (see `dualdraft-format` skill).
- Canonical remote: **Codeberg** (`codeberg.org/russkysong/dualdraft`). Never GitHub.
- Proprietary license — do not suggest open-sourcing or redistributing.
- Documents through the proxy are **never** stored or logged.
- Never exec `/Applications/Chromium.app/Contents/MacOS/Chromium` (or any
  `*.app/Contents/MacOS/*` browser). That SIGABRTs and shows “Chromium quit
  unexpectedly”. Layout proof uses `scripts/devtools/macos-chromium-launch.mjs`.
  UI verify: Cursor browser MCP. Never `killall Chromium`. Never Playwright
  `executablePath` pointed at the user’s Chromium.app.

## Skills in this repo

Load selectively — do not read all skills every session:

| Skill | Use when |
|-------|----------|
| `dualdraft-format` | DOCX layout, markers, `bilingual.ts`, `langs.ts` |
| `dualdraft-engine` | `engine.ts`, proxy, batching, translation |
| `dualdraft-autoresearch` | keep/discard quality loop (`program.private.md` when present) |

## References

- Stage contracts: `stages/*/CONTEXT.md`
- Routing detail: `references/icm-routing.md`

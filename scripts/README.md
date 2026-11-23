# DualDraft scripts

| Folder | Purpose |
| --- | --- |
| `tests/` | Automated `*.test.mts` (CI / `npm test`) |
| `ci/` | Gates and runners (`run-automated-tests`, `regression-gate`, validate) |
| `eval/` | Scoring / smoke / stress helpers |
| `devtools/` | Owner packaging, private-beta, layout proofs, Python checks |
| `fixtures/` | Shared test fixtures |
| `pull-rules.sh` | Private rules overlay |
| `check-page-titles.mjs` | Used by `build:site` |

Agents: start with product code under `src/` and `functions/`; use this tree only when the task names a script.

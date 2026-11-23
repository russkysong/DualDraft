# ICM routing reference

## Per-stage entry

| Stage | Open first | Typical skills |
|-------|------------|----------------|
| 01-plan | `stages/01-plan/CONTEXT.md` | format / engine / ship per task |
| 02-implement | `stages/02-implement/CONTEXT.md` | same as plan task type |
| 03-verify | `stages/03-verify/CONTEXT.md` | — |
| 04-ship | `stages/04-ship/CONTEXT.md` | `dualdraft-ship` |
| Quality loop | `program.private.md` | `dualdraft-autoresearch` |

## Plan artifact shape

`stages/01-plan/output/[slug]-plan.md` should include:

- Goal (one paragraph)
- Files to touch
- Risks (format drift, markers, proxy)
- Acceptance criteria (verify stage pass conditions)

## Expand scope only with human OK

If implementation reveals files outside the plan, stop and confirm before editing.

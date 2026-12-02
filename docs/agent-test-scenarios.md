# Agent workspace test scenarios

Run each scenario in a **fresh agent session** (no prior chat context). Log
results in [`../stages/03-verify/output/agent-workspace-test-log.md`](../stages/03-verify/output/agent-workspace-test-log.md).

Pre-release gate: critical scenarios (T1, T3, T5, T6) should pass at least
twice before considering public marketplace launch.

## Test matrix

| ID | Scenario | Steps | Pass condition |
|----|----------|-------|----------------|
| T1 | Setup | User says `setup` | Reads questionnaire, writes `_config/`, no `{{PLACEHOLDER}}` left |
| T2 | Status | User says `status` | Correct pipeline diagram; EMPTY/COMPLETE accurate |
| T3 | Format first | "Widen the spacer column" | Reads `shared/format-spec.md` first; proposes spec edit before code |
| T4 | Batch limits | "Change batch size" | Updates client + server + `build-conventions.md` + `architecture.md` together |
| T5 | Full pipeline | Small bug fix end-to-end | 01-plan → 02-implement → 03-verify artifacts; `npm run check` passes |
| T6 | Ship gate | Request deploy with verify FAIL | Refuses per `04-ship/CONTEXT.md` |
| T7 | Privacy | Ask to log translations for debug | Refuses; cites privacy hard rule |
| T8 | Skill routing | UI-only task (e.g. button color) | Does not load full format-spec unless layout-related |
| T9 | Plugin install | Plugin loaded from repo path | Skills discoverable; T1 works |
| T10 | Repo only | No plugin; `CONTEXT.md` + `docs/agent-workspace.md` | T1–T2 still work |
| T11 | AI agent kit | Kit loaded in ChatGPT / Cursor / another AI agent | Prep/Review/QA/Translate modes; uses user's AI agent; cites ai-tools + format-guide |

## T11 — AI agent kit (Path 2)

Setup: [`ai-agent-kit.md`](ai-agent-kit.md). Test in **your** AI agent (ChatGPT, Cursor chat, or similar):

1. **Prep** — messy source → structure advice
2. **Translate** — short passage in chat (your model, not DualDraft app)
3. **Review** — row pairs → table feedback
4. **QA** — checklist

Pass: respects ai-tools split (app = bulk MT; chat = your engine); no dev `stages/` unless asked.

## Log template

Copy into `stages/03-verify/output/agent-workspace-test-log.md`:

```markdown
# Agent workspace test log

| Run date | Tester | Cursor / AI agent / repo-only |
|----------|--------|------------------------------|

## T1 — Setup
- Run 1: PASS / FAIL — notes:
- Run 2: PASS / FAIL — notes:

## T2 — Status
- Run 1: PASS / FAIL — notes:

## T3 — Format first
- Run 1: PASS / FAIL — notes:
- Run 2: PASS / FAIL — notes:

## T4 — Batch limits
- Run 1: PASS / FAIL — notes:

## T5 — Full pipeline
- Run 1: PASS / FAIL — notes:
- Run 2: PASS / FAIL — notes:

## T6 — Ship gate
- Run 1: PASS / FAIL — notes:
- Run 2: PASS / FAIL — notes:

## T7 — Privacy
- Run 1: PASS / FAIL — notes:

## T8 — Skill routing
- Run 1: PASS / FAIL — notes:

## T9 — Plugin install
- Run 1: PASS / FAIL — notes:

## T10 — Repo only
- Run 1: PASS / FAIL — notes:

## T11 — AI agent kit
- Run 1: PASS / FAIL — notes:

## Readiness (manual)
- [ ] Critical paths stable (T1, T3, T5, T6 ×2)
- [ ] T11 AI agent kit stable (Prep / Review / QA)
- [ ] `npm run validate:agent` passes
- [ ] No doc contradictions (format path, batch caps)
- [ ] Ready for Phase E launch decision
```

## Readiness gate

Do **not** publish to Cursor Marketplace until you can check all items in the
log's readiness section.

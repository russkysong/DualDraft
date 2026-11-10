# AI agent — setup order

Many chat products ask for a short goal **before** the project or custom GPT
exists. Full `INSTRUCTIONS.md` and knowledge files come **after** you create it.

## Screen 1 — Create project / custom GPT

| Field | What to enter |
|-------|----------------|
| **What are you working on?** (if asked) | `Document translation` |
| **Name** | `DualDraft review` |
| **What are you trying to achieve?** / description | Paste the short goal below (not `INSTRUCTIONS.md`) |

**Short goal** (copy-paste):

```
Help me work with DualDraft bilingual Word drafts (Korean, English, Russian, Japanese): prep source before upload, translate short passages in chat, review two-column row pairs, and QA before client delivery. For whole-file machine translation I use https://dualdraft.pages.dev/app/ — this project is for prep, review, and chat translation using my AI agent.
```

Click **Create** (or equivalent).

## Screen 2 — Inside the project (settings)

Open project **settings** (gear or ⋯ menu — label may be “Project instructions” / “Custom instructions” / “Set project context”).

| Step | Action |
|------|--------|
| A | Paste **entire** [`INSTRUCTIONS.md`](INSTRUCTIONS.md) into **custom / project instructions** → Save |
| B | Open **knowledge** / “Add content” / file uploads |
| C | Upload all five files from [`knowledge/`](knowledge/): `format-guide.md`, `review-workflow.md`, `markers-glossary.md`, `ai-tools.md`, `app-howto.md` |

Order: **instructions first**, then **knowledge uploads**.

## Screen 3 — First chat (T11 test)

Inside this project, start a **new chat** and try:

1. **Prep** — paste a short paragraph → “Prep this for DualDraft”
2. **Translate** — “Translate these 2 sentences ko→en: …”
3. **Review** — paste `source | translation` rows → “Review row by row”

Log: `stages/03-verify/output/agent-workspace-test-log.md` → T11

Full guide: [`docs/ai-agent-kit.md`](../../docs/ai-agent-kit.md).

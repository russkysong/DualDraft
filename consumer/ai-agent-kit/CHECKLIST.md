# AI agent kit — setup checklist

Works in **ChatGPT**, **Cursor chat**, or any AI agent that
supports custom instructions + file uploads.

Read [`AI-AGENT-SETUP.md`](AI-AGENT-SETUP.md) first if the product has a short
create-screen before full instructions.

## A — Create project / custom GPT

- [ ] **What are you working on?** → `Document translation` (optional)
- [ ] **Name** → `DualDraft review`
- [ ] **What are you trying to achieve?** → short goal from `AI-AGENT-SETUP.md` (not full INSTRUCTIONS)
- [ ] Click **Create**

## B — Settings (after create)

- [ ] Paste full `INSTRUCTIONS.md` → **project / custom instructions** → Save
- [ ] Upload all `knowledge/*.md` (5 files)

## C — Test chat

- [ ] **Prep** — paste source; ask to clean structure before DualDraft
- [ ] **Translate** — short passage in chat (your model)
- [ ] **Review** — row pairs; row-by-row feedback
- [ ] **QA** — client-ready checklist

## Cursor (this repo)

- [ ] `skills/dualdraft-translator/` is present (loaded by the DualDraft Cursor plugin for translation/review)
- [ ] Same four tests as section C

Full guide: [`docs/ai-agent-kit.md`](../../docs/ai-agent-kit.md)

Log: `stages/03-verify/output/agent-workspace-test-log.md` → T11 · `npm run validate:agent`

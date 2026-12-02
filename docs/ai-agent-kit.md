# AI agent kit (ChatGPT, Cursor, …)

Use **your** AI agent with DualDraft’s format and workflows. Load the kit wherever
you can set custom instructions and attach files — no single product is a
DualDraft dependency.

**Pre-release** — internal testing; not on a public marketplace.

## Two engines (do not mix them up)

| Job | Use | Engine |
|-----|-----|--------|
| Bulk `.docx` / `.hwpx` / `.pdf` → two-column file | [DualDraft app](https://dualdraft.pages.dev/app/) | Built-in (keyless) |
| Prep, review, QA, chat translation | This kit in **your** AI agent | Your model (ChatGPT, Cursor, etc.) |

See [`ai-tools.md`](../consumer/ai-agent-kit/knowledge/ai-tools.md).

## Setup

### ChatGPT and other project-style agents (Projects & custom GPTs)

1. Create a Project or custom GPT — short goal only on the create screen
   → [`AI-AGENT-SETUP.md`](../consumer/ai-agent-kit/AI-AGENT-SETUP.md)
2. After create — paste [`INSTRUCTIONS.md`](../consumer/ai-agent-kit/INSTRUCTIONS.md)
   into project / custom instructions
3. Upload all files from [`knowledge/`](../consumer/ai-agent-kit/knowledge/)
4. Start a new chat to test

### Cursor

1. For **translation/review** (not coding) **in this repo:** the skill at
   [`skills/dualdraft-translator/SKILL.md`](../skills/dualdraft-translator/SKILL.md)
   loads with the DualDraft plugin (same content as [`consumer/ai-agent-kit/SKILL.md`](../consumer/ai-agent-kit/SKILL.md)).
2. **Elsewhere:** copy that folder to `~/.cursor/skills/dualdraft-translator/`.
3. For **code**: use Path 3 [`agent-workspace.md`](agent-workspace.md) instead

### Other AI agents

Paste the same `INSTRUCTIONS.md` into custom instructions and upload the same
`knowledge/*.md` files wherever the product allows.

Checklist: [`consumer/ai-agent-kit/CHECKLIST.md`](../consumer/ai-agent-kit/CHECKLIST.md)

## Modes in chat

| Mode | Say |
|------|-----|
| Prep | “Prep this source for DualDraft” |
| Translate in chat | “Translate these paragraphs (ko→en)” |
| Review | “Review these row pairs” |
| QA | “QA before I send to client” |

## Testing

Log Path 2 results as **T11** in
[`stages/03-verify/output/agent-workspace-test-log.md`](../stages/03-verify/output/agent-workspace-test-log.md).

Automated repo checks: `npm run validate:agent`

## License

Proprietary — same as DualDraft (`LICENSE`).

# Choose your path

DualDraft offers three ways to work. Pick what matches how you use the tool.

## Path 1 — Translate documents (most users)

**Best for:** A full-document machine draft in Word’s two-column layout.

**Engine:** DualDraft’s **built-in** translator (Cloudflare AI, with owner-unlocked DeepL where configured). No API key.

**Start:** [https://dualdraft.pages.dev/app/](https://dualdraft.pages.dev/app/)

---

## Path 2 — Your AI agent + DualDraft format

**Best for:** Translators who already use **ChatGPT, Cursor**, or a similar AI
agent for prep, review, terminology, or translating passages in chat.

**Engine:** **Whatever you use today** — your AI agent’s model and
subscription. Not DualDraft’s web engine.

**Kit:** Instructions + knowledge files → paste/upload into your AI agent.

**Start:** [`ai-agent-kit.md`](ai-agent-kit.md) (see
[`ai-tools.md`](../consumer/ai-agent-kit/knowledge/ai-tools.md))

---

## Path 3 — Maintain the codebase

**Best for:** Developers changing DualDraft (`src/`, deploy, format spec).

**Start:** [`agent-workspace.md`](agent-workspace.md)

---

## Quick comparison

| | Path 1 App | Path 2 Your AI agent | Path 3 Dev |
|--|------------|----------------------|------------|
| **Translate whole file** | Yes (built-in MT) | Optional in chat; app often faster |
| **Engine** | DualDraft proxy | Your AI agent’s model |
| **API key for MT** | None | Your provider’s account (if any) |
| **Review / QA** | Word | Your AI agent + kit |
| **Install** | None | Paste + upload kit |

## Not sure?

- Full file, keyless MT → **Path 1**
- You live in ChatGPT / Cursor / another AI agent → **Path 2**
- Code change → **Path 3**

# Your AI agent (ChatGPT, Cursor, …)

DualDraft supports **two different “engines”** — pick what fits the task.

## DualDraft app (bulk machine translation)

| | |
|--|--|
| **Where** | https://dualdraft.pages.dev/app/ |
| **Engine** | Built-in — DeepL when available, then Cloudflare AI fallback |
| **Your keys** | Not required — keyless for visitors |
| **Best for** | Keyless pass when you have no capable assistant, a very large file, or confidential material (DualDraft does not store/log; Cloudflare still processes in flight) |

You do **not** plug your OpenAI, Cursor, or other AI subscription into the web app.

## Your AI agent (translate → file, prep, review)

| | |
|--|--|
| **Where** | ChatGPT (custom GPT / project), Cursor chat, other project-style agents, etc. |
| **Engine** | **Whatever you already use** — GPT-4/o, Cursor’s model, etc. |
| **Your keys** | Your existing account or API billing with that provider |
| **Best for** | **Translating a whole document to a finished `name.kr-en.docx` pair** (the default), plus prep, row-by-row review, terminology, QA |

Load this kit’s instructions + knowledge into **your** tool. There is no separate
“DualDraft AI engine” for Path 2 — **you use the model you chose when you opened
ChatGPT, Cursor, or another AI agent.**

## Common workflows

| Goal | Tool |
|------|------|
| Translate a whole file to a finished `name.kr-en.docx` | **Your AI agent** (default) — deliver the file in-chat; follow format-guide |
| Keyless pass / very large file / confidential | **DualDraft app** |
| Polish / fix pairs after export | **Your AI agent** + review-workflow |
| Clean source before upload | **Your AI agent** prep mode |
| Change DualDraft code | Developer workspace (Path 3) — not this kit |

## Privacy

- **App:** DualDraft does not store or log; Cloudflare processes plaintext in flight (see app-howto).
- **Your AI agent:** follows **that provider’s** data policy. Do not upload confidential
  material unless your org allows that provider.

## Same kit, different products

| Product | How to load this kit |
|---------|----------------------|
| **ChatGPT** | Custom GPT or Project instructions + uploaded files (where supported) |
| **Cursor** | In this repo: `skills/dualdraft-translator/` loads with the DualDraft plugin. Otherwise: copy that folder to `~/.cursor/skills/dualdraft-translator/`. For code use Path 3 instead |
| **Other** | Paste `INSTRUCTIONS.md` + upload `knowledge/` wherever the product allows |

Kit content is **tool-agnostic**.

# DualDraft Local MT engine

Local (Ollama) translation for developing DualDraft rules offline — same
pattern as Legaldoomscrolling Local Write. **Never silent cloud fallback.**

Named model: **`dualdraft-mt`** (like LDS `irac-coach`).

## Prerequisites

1. [Ollama](https://ollama.com) installed and running
2. Base model pulled: `ollama pull qwen3.5:9b`
3. Named model created: `npm run engine:setup` (or `bash engine/setup.sh`)
4. Repo deps: `npm install` (uses `tsx`)

## Start

```bash
npm run engine:setup   # once: builds dualdraft-mt from engine/Modelfile
npm run engine:local   # → http://127.0.0.1:8787/api/translate
```

Optional env:

| Variable | Default | Meaning |
|----------|---------|---------|
| `DUALDRAFT_ENGINE_PORT` | `8787` | Listen port |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama API |
| `DUALDRAFT_OLLAMA_MODEL` | `dualdraft-mt` | Named model |
| `DUALDRAFT_BASE_MODEL` | `qwen3.5:9b` | Base for `engine:setup` only |

## App usage

In DualDraft UI, choose **Local (Ollama)**. The client posts to
`http://127.0.0.1:8787` only — not `dualdraft.pages.dev`.

## Rule pack

Prompts and fidelity repairs live in `functions/lib/mt-rules.ts` (shared with
the hosted Workers AI proxy). Develop exceptions against Local, then the same
module applies online. The Modelfile SYSTEM line is a short bias; the live
system prompt still comes from `buildSystemPrompt` per request.

## Health

```bash
curl -s http://127.0.0.1:8787/health
```

## Note on Qwen3.5

The server sends `think: false` on every `/api/chat` call. Without it, Qwen3.5
spends the request budget on hidden chain-of-thought and appears hung.

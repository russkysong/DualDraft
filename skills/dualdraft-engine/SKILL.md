---
name: dualdraft-engine
description: This skill should be used when changing DualDraft translation batching, the client engine, outline marker strip/attach, language detection, or the Cloudflare translate proxy (functions/api/translate.ts).
---

# DualDraft translation engine

## Data flow

```
Browser
  ├─ Hosted → POST /api/translate → functions/api/translate.ts
  │    ├─ DeepL (DEEPL_API_KEY, unlock-gated)
  │    ├─ Workers AI: Llama 3.1 8B Fast → Gemma 4 → guarded m2m100 floor
  │    └─ Groq (GROQ_API_KEY) when Workers AI returns all_engines_failed
  └─ Local → POST http://127.0.0.1:8787/api/translate → engine/server.mts → Ollama `dualdraft-mt`
       (never silent cloud fallback; shared rule pack in functions/lib/mt-rules.ts)
       Setup once: `npm run engine:setup` (like LDS `irac-coach`)
```

Client: `src/engine.ts` batches, strips markers, reports progress.
Downloaded `file://` HTML calls `https://dualdraft.pages.dev/api/translate` when Hosted;
Local mode always uses loopback.

Full design: `shared/architecture.md`.

## Rule pack

Prompts, strip, fidelity repairs, and critical guards: `functions/lib/mt-rules.ts`.
Develop against Local, then Hosted imports the same module.

## Batch limits (keep client + server in sync)

| Constant | Location | Value |
|----------|----------|-------|
| `MAX_BATCH_TEXTS` | `src/engine.ts` | 8 |
| `MAX_BATCH_CHARS` | `src/engine.ts` | 20_000 |
| `MAX_TEXTS` | `functions/api/translate.ts` | 8 |
| `MAX_TOTAL_CHARS` | `functions/api/translate.ts` | 25_000 |

Client caps are ≤ server caps. Changing either requires updating both plus
`shared/build-conventions.md` and `shared/architecture.md`.

## Privacy (non-negotiable)

- Never log or persist user document text in the proxy
- No telemetry on translation content

## Key modules

| Module | Role |
|--------|------|
| `src/engine.ts` | Batching, markers, progress callbacks |
| `src/markers.ts` | Outline marker detection |
| `src/langs.ts` | Lang pairs; extend `LANGS` + proxy `LANG_CODES` together |
| `functions/api/translate.ts` | Proxy, CORS, rate cap, rate limit, engine ladder |

## Verify

```bash
npm run check
```

After engine changes, run `npm run smoke:live` against the deployed service.

## References

- Proxy contract notes: `references/proxy-contract.md`

# Development environment

Local setup defaults. Populated by `setup` questionnaire.

## Ports

| Service | Port | Command |
|---------|------|---------|
| Vite app | 5173 | `npm run dev` |
| API proxy | 8788 | `npm run dev:api` |

Vite proxies `/api` to the wrangler dev server (see `vite.config.ts`).

## Secrets

Copy `.dev.vars.example` to `.dev.vars` and set `DEEPL_API_KEY` and
`DEEPL_UNLOCK` for the owner-unlocked DeepL flow. Optionally set
`GROQ_API_KEY` so the proxy can fail over when Workers AI is exhausted.
Key ends in `:fx` on the DeepL Free plan. Visit
`http://localhost:5173/#unlock=<passphrase>` once to store the unlock token
in that browser.

Engine mode for local dev: **DeepL**

- `DeepL` — requires `.dev.vars` key + unlock token
- `fallback-only` — exercises Cloudflare AI with no DeepL key
- Groq failover — requires `GROQ_API_KEY` when Workers AI fails

## Commands

```bash
npm install
npm run dev:api      # terminal A
npm run dev          # terminal B
npm run check        # svelte-check + tsc
npm run build        # single-file → .build/▶ Open DualDraft.html (gitignored)
npm run ship:html    # build, then copy it to the tracked ▶ Open DualDraft.html
npm run build:site   # landing + /app + download artifact
npm run deploy       # build:site + wrangler pages deploy
```

## Abuse guard

Production deploys use the `RATE_LIMIT` KV namespace plus per-request caps.
The limiter stores only short-lived request counters, never document text.
Cloudflare Pages does not accept Workers `ratelimits` in `wrangler.toml`;
configure zone-level WAF/rate limiting outside this repo if a stronger global
guard is needed.

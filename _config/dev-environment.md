# Development environment

Local setup defaults. Populated by `setup` questionnaire.

## Ports

| Service | Port | Command |
|---------|------|---------|
| Vite app | 23187 | `npm run dev` |
| API proxy | 23189 | `npm run dev:api` |

Vite proxies `/api` to the wrangler dev server (see `vite.config.ts`).

## Secrets

Copy `.dev.vars.example` to `.dev.vars` and set `DEEPL_API_KEY` and
`DEEPL_UNLOCK` for the owner-unlocked DeepL flow.
Key ends in `:fx` on the DeepL Free plan. Visit
`http://127.0.0.1:23187/#unlock=<passphrase>` once to store the unlock token
in that browser.

Engine mode for local dev: **DeepL**

- `DeepL` — requires `.dev.vars` key + unlock token
- `fallback-only` — exercises Cloudflare AI with no DeepL key

## Commands

```bash
npm install
npm run dev:api      # terminal A
npm run dev          # terminal B
npm run check        # svelte-check + tsc
npm run build        # single-file → ▶ Open DualDraft.html
npm run build:site   # landing + /app + download artifact
npm run deploy       # build:site + wrangler pages deploy
```

## Abuse guard

Production deploys use the `RATE_LIMIT` KV namespace plus per-request caps.
The limiter stores only short-lived request counters, never document text.
Cloudflare Pages does not accept Workers `ratelimits` in `wrangler.toml`;
configure zone-level WAF/rate limiting outside this repo if a stronger global
guard is needed.

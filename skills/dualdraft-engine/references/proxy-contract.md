# Translate proxy contract

**Endpoint:** `POST /api/translate`

**Request body (JSON):**

- `texts`: string[] (max 8 items)
- `source`, `target`: `ko` | `en` | `ru` | `ja` (distinct)
- `mode?`: `fast` | `quality` (default `quality`)
- `glossary?`: `{ source, target }[]`, at most 20 entries of at most 80 characters each;
  otherwise `400 bad_request`. Defined-term renderings the document already uses
  (`src/glossary.ts`). The proxy adds one Quality prompt line to each text that
  contains an entry's source term, and nothing to other texts. Fast and DeepL
  ignore it. Never stored or logged.
- optional header `X-DD-Unlock`: owner passphrase for DeepL

**Response:**

- `translations`: string[]
- `engine`: `deepl` | `workers-ai`
- `fallback?`: `{ from: 'deepl', reason: 'quota' | 'rate_limited' | 'error' }`
- `quality?`: `{ primaryModel, secondaryModel, routes: { primary, secondary, floor }, degraded }`

**Client:** `src/engine.ts` — `apiBase()` is same-origin on http(s), hosted URL on `file://`.

**Engines:** Workers AI for public users. DeepL is used only when the server has
`DEEPL_API_KEY`/`DEEPL_UNLOCK` and the request carries a matching unlock header;
Workers AI handles quota/failure fallback through independent Gemma 4 and
Mistral Small 3.1 routes. m2m100 is an emergency floor: limited use is reported, while widespread
use returns `503 engine_degraded`. Daily neuron exhaustion returns
`502 workers_ai_quota`; the client pauses without retrying and shows the reset time. Do not expose user API keys in the browser.

# DualDraft

> Drop a `.docx`, `.hwpx`, `.pdf`, `.txt`, `.html`, or `.md`, get a **two-column bilingual `.docx` draft** back —
> source on the left, translation on the right, paired row-by-row for review in Word.
> **Korean · English · Russian · Japanese, any direction. No API key, no account, no install.**

![License](https://img.shields.io/badge/license-Proprietary-lightgrey.svg)
![Languages](https://img.shields.io/badge/languages-ko%20%C2%B7%20en%20%C2%B7%20ru%20%C2%B7%20ja-brightgreen)
![Engine](https://img.shields.io/badge/engine-Cloudflare%20AI-blue)
![Keyless](https://img.shields.io/badge/visitors-no%20key%20needed-brightgreen)

**Live:** [dualdraft.pages.dev](https://dualdraft.pages.dev/app/) · **Codeberg:** [russkysong/dualdraft](https://codeberg.org/russkysong/dualdraft)

**[Open DualDraft](https://dualdraft.pages.dev/app/)** — drop a document and translate. Nothing to set up.

**AI agent or coding agents?** See [docs/choose-your-path.md](docs/choose-your-path.md) — app, AI agent kit, or developer workspace.

---

## What is this tool

DualDraft is a tool for **working human translators**. Its job is to produce a
reviewable first draft quickly and literally, in the exact deliverable shape the
work requires: a two-column bilingual `.docx` (source on the left, translation
on the right, nested grids for tables). The human post-edits in Word.
The format is the product; the machine translation is just the starting point.

| Property | Value |
|---|---|
| **Input** | `.docx`, `.hwpx`, `.pdf`, `.txt`, `.html`, or `.md` |
| **Output** | Two-column bilingual `.docx`, named like `brief.kr-ru.docx` |
| **Languages** | Korean, English, Russian, Japanese — any of the 12 directions, source auto-detected |
| **Engine** | Built-in: Cloudflare AI for public users; optional owner-unlocked DeepL path |
| **Setup** | None — no key, no account, no install. Both the hosted site and the downloadable file are keyless to the user |

## How to use it

1. **[Open the app](https://dualdraft.pages.dev/app/)** and drop a `.docx`, `.hwpx`, `.pdf`, `.txt`, `.html`, or `.md` (or click to browse). For a first online try, use a short file.
2. Check the detected language pair — override source/target in the file strip if needed.
3. **Preview sample** translates the first three substantive paragraphs so you can sanity-check before committing. Prefer this before a full translate on Free Hosted (shared daily Workers AI capacity).
4. Edit the document name if needed, then **Translate document**. The language
   direction is added automatically, for example `brief.kr-ru.docx`. Review in Word.

**Skeleton mode** needs no engine at all: it generates the two-column layout with
an empty translation column — a formatting template for manual work. Works offline.

### What survives translation

- **Outline markers** (`가.` `나.` · `제1조` · `第1条` · `①` · `(a)` · `а)` · `§2`)
  are positional labels, not words. They are stripped before the engine sees them
  and re-attached verbatim, so the columns track 1:1 across languages.
- **PDF paragraphs** are reconstructed from wrapped lines (gap analysis, marker
  recognition, sentence terminators) so the engine translates whole paragraphs.
- **DOCX/HWPX paragraphs and native tables** are extracted into the same bilingual
  DOCX output shape.
- **Tables** from PDF positional data and native DOCX/HWPX XML are rendered as real
  grids on both sides of the output, translated cell-by-cell. Page-spanning PDF
  tables are stitched.

### Bad fits

- Scanned/image-only PDFs → run OCR first, then feed the text-based file in.
- Final, no-review translation → this is a drafting aid for translators.
- Output formats other than two-column `.docx` → deliberately out of scope.
- Highly stylistic text (poetry, marketing) → literal drafts won't serve you.

## Download version

The whole app builds to **one self-contained HTML file** (`▶ Open DualDraft.html`,
downloadable from the site). Keep it on your desktop or a USB drive and open it by
double-clicking. It is keyless like the hosted site — translation requests relay
through the hosted proxy (DeepL can't be called from a browser directly), so
translating needs internet (unless you pick the Local engine, below), but there is nothing to configure. Skeleton mode works
fully offline.

The downloaded copy also does something the hosted site doesn't: **multi-file
lanes** — drop several documents at once and each translates in its own lane,
two at a time, with per-file progress, pause, and retry. The footer shows the
copy's build date so you know how old it is.

## About the engine

DeepL can't be called from a browser (no CORS), so the optional DeepL path is
owner-unlocked through a tiny **Cloudflare Pages Function**
(`functions/api/translate.ts`). Public users use the built-in Cloudflare AI
engine. If the owner's unlocked DeepL path hits quota or fails, the proxy
returns a typed error; completed paragraphs are saved and the job resumes once
DeepL is available. Owner documents are never silently rerouted to another
engine. The browser only ever talks to this proxy; documents are relayed, never stored
or logged.

The public route uses Gemma 4 first, Mistral Small 3.1 as an
independent secondary, and a guarded m2m100 emergency floor. Route totals are
returned to the UI; limited floor use is disclosed, while widespread use fails
closed instead of quietly lowering every translation. If Workers AI fails
entirely, the request fails with a typed error; document text is never sent to
another provider.

The downloaded copy, and the app when served on `localhost`, also has a **Local** engine option (the hosted site does not show it). It sends requests only to a loopback
engine at `127.0.0.1:23173` backed by Ollama (`npm run engine:setup`, then
`npm run engine:local`; see [engine/README.md](engine/README.md)). Local mode
never falls back to the cloud.

## Architecture

```
Hosted app (/app)                     Downloaded single-file HTML (file://)
      │ POST /api/translate                 │ POST https://dualdraft.pages.dev/api/translate
      ▼                                     ▼
  functions/api/translate.ts   (Cloudflare Pages Function)
      ├─ public: Cloudflare AI (keyless): Gemma → Mistral → guarded m2m100 floor
      └─ owner-unlocked: DeepL API only; a DeepL failure returns a typed error
```

| File | Role |
|---|---|
| `src/App.svelte` | UI shell: drop zone, language pair picker, live progress canvas, fallback notice, download |
| `src/engine.ts` | Client engine: batching, marker strip/re-attach, progress + fallback reporting |
| `src/document-extract.ts` | Lightweight DOCX/HWPX block extraction + shared source-block type |
| `src/langs.ts` | The four languages: labels, DOCX typography, script detection |
| `src/markers.ts` | Outline-marker recognition for all four languages |
| `src/bilingual.ts` | Two-column `.docx` generator (the format core; loaded on demand) |
| `src/pdf.ts` | PDF → blocks: paragraph reconstruction + table detection |
| `src/storage.ts` | `dualdraft.*` persistence + legacy key migration |
| `functions/api/translate.ts` | Cloudflare AI ladder + owner-unlocked DeepL path + CORS + caps |

## Self-hosting

The site is a Cloudflare Pages project (free tier covers everything).

```bash
npm install
npm run build:site                       # landing at /, app at /app, download artifact refreshed
wrangler pages secret put DEEPL_API_KEY  # your DeepL key (Free plan works; key ends in :fx)
wrangler pages secret put DEEPL_UNLOCK   # owner passphrase for /app/#unlock=<passphrase>
wrangler kv namespace create RATE_LIMIT  # replace wrangler.toml id if self-hosting elsewhere
wrangler pages deploy dist --project-name <your-project>
```

`npm run deploy` is the hosted site's own deploy: it runs `build:site`, then
`wrangler pages deploy`. It builds from whatever files the checkout holds, so
the hosted site needs the private rules overlay (see License below) applied
first with `bash scripts/pull-rules.sh`, which needs a `CODEBERG_TOKEN` with
access to it. A self-hosted build from this tree uses the public stubs.
Production is the `main` branch: deploying from any other git branch makes a
preview unless `--branch main` is passed to `wrangler pages deploy`.

After deploy, visit `/app/#unlock=<passphrase>` once in the browser that should
use DeepL. Public browsers stay on Cloudflare AI.

The proxy enforces per-request caps, a KV-backed request throttle, and a daily
Workers AI neuron budget on the public `/api/translate` path (UTC day; the
DeepL path is not counted). Both the throttle and the budget use the
`RATE_LIMIT` KV namespace. They store only short-lived counters and a daily
neuron total, never document text. Set `AI_DAILY_NEURON_BUDGET` in the Pages
dashboard to override the default cap. Cloudflare Pages does
not accept Workers `ratelimits` in `wrangler.toml`; for an additional zone-level
guard, add a Cloudflare WAF/rate limiting rule outside this repo. That requires
a custom domain on your own Cloudflare zone (WAF rules can't be attached to
`*.pages.dev`). The rule, in the dashboard under Security → WAF → Rate limiting
rules (one rule is included on the free plan):

- **If incoming requests match:** `(http.request.uri.path eq "/api/translate" and http.request.method eq "POST")`
- **Rate:** 30 requests per 1 minute, counted by IP
- **Action:** Block for 1 minute

The git source stays on Codeberg (`codeberg.org/russkysong/dualdraft`); only
hosting is on Cloudflare Pages, deployed by `wrangler` from the local checkout.

## Development

```bash
npm install
npm run dev:api      # terminal A — the proxy at :23189 (reads .dev.vars)
npm run dev          # terminal B — the app at :23187 (proxies /api → :23189)
npm run check        # svelte-check + tsc (app, node, functions)
npm run build        # single-file build → ./▶ Open DualDraft.html (gitignored)
```

Copy `.dev.vars.example` to `.dev.vars` and add your DeepL key for local
end-to-end testing; leave it empty to exercise the fallback path. Then run
`chmod 600 .dev.vars` so other OS users cannot read the key. Prefer an unlock
passphrase of at least 12 characters (`DEEPL_UNLOCK` / `#unlock=`).

Production: rotate DeepL via `wrangler pages secret put DEEPL_API_KEY` if this
working tree was ever synced or shared broadly. The proxy stores only short-lived
KV rate-limit counters — never document text.

## Privacy

- DualDraft does **not store or log** document text. Paragraphs are relayed in flight to Cloudflare Workers AI (DeepL only on the owner-unlock path). Local mode sends nothing off the machine.
- No accounts; the user needs no key. The public marketing site may load Cloudflare Web Analytics for page views only — that beacon never receives document text.
- Free Hosted capacity is a shared daily Workers AI allowance (resets 00:00 UTC). Prefer **Preview sample** for marketing demos; if the engine pauses for capacity, completed paragraphs stay saved and Resume works after the reset.
- The owner's DeepL key lives only as an encrypted Cloudflare secret, never in the page.
- Skeleton mode runs entirely in the browser — zero network calls.

## License

Proprietary. See [LICENSE](LICENSE). © 2026 russkysong. No permission is
granted to copy, modify, or redistribute the source or the two-column template
format without prior written permission. Hosted use for translating documents
does not grant rights to the underlying code or format.

The drafting rule pack and product document format used by the hosted app are
a private overlay. This repository ships stub versions of those files on the
same paths (for example `functions/lib/mt-rules.ts`, `src/bilingual.ts`,
`src/markers.ts`, `FORMAT.md`, `shared/format-spec.md`), so a build from this
tree works but produces the generic format. The hosted build overlays the real
files from a private rules repo before the build (`scripts/pull-rules.sh`).
The downloadable single-file HTML is produced by a
full (overlay) build and ships from the hosted site, not from this tree.

Third-party dependencies remain under their own licenses; see [NOTICE](NOTICE) and
[LICENSES/Apache-2.0.txt](LICENSES/Apache-2.0.txt).

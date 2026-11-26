# Architecture

Canonical system design for DualDraft. The README summarizes for humans; this
file is the agent reference.

## Data flow

```
Browser (Svelte app)
  ├─ Hosted: POST /api/translate
  │    → functions/api/translate.ts (Cloudflare Pages Function)
  │      ├─ public: Cloudflare AI (Gemma 4 → Mistral Small 3.1 → guarded m2m100 floor)
  │      └─ owner-unlocked: DeepL only (typed error on failure; no Workers AI fallback)
  └─ Local: POST http://127.0.0.1:23173/api/translate
       → engine/server.mts → Ollama (never silent cloud fallback)
```

Shared prompts / fidelity repairs / guards: `functions/lib/mt-rules.ts`.

Downloaded single-file HTML (`▶ Open DualDraft.html`) calls the hosted proxy
at `https://dualdraft.pages.dev/api/translate` when Hosted is selected (DeepL has
no CORS). Local mode always targets the loopback engine.

## Client pipeline

1. User drops `.docx`, `.hwpx`, `.pdf`, `.txt`, `.html`, or `.md`
2. Parse to text blocks (`src/pdf.ts` for PDF, JSZip + `src/document-extract.ts` for DOCX/HWPX)
3. Detect language pair (`src/langs.ts`)
4. Strip outline markers and substitute Black-Bar redaction labels (`src/markers.ts`), translate via `src/engine.ts`
5. Re-attach markers / restore redaction labels and open the hosted app's review workspace: edit the draft,
   search/filter rows, mark reviewed, and revert changes (`src/ReviewWorkspace.svelte`)
6. Build two-column DOCX (`src/bilingual.ts`) or bilingual HTML
   (`src/bilingual-html.ts`) from the current draft, then download
   `<chosen-name>.<source>-<target>.docx` or `.html`

Review recovery is opt-in: one active draft is saved in browser IndexedDB with
a 24-hour expiry. Expired records are removed when recovery is next loaded;
download, file reset, disabling recovery, and discard also clear the record.
This local storage is separate from the proxy's no-storage/no-logging policy.

The downloadable single-file build uses multiple file lanes with up to two
jobs at a time and downloads completed translations directly. The hosted
single-document flow includes the editable review step.

## Skeleton mode

Generates layout with empty translation column. Fully offline, no network.

## Local MT mode

Hosted pages always use the online proxy, including when a saved preference says Local.
The Hosted vs Local (Ollama) toggle (`dualdraft.mtEngine`) appears only on
`file://`, `localhost`, `127.0.0.1`, and `[::1]`. Local requires
`npm run engine:local` and never falls back to Workers AI / DeepL. Use
Local to develop rule-pack exceptions, then smoke Hosted when quota allows.
See `engine/README.md` and `stages/02-implement/output/local-mt-engine-implementation.md`.

Experimental private EN→KR CTranslate2 NMT stays Mac-local only. Public
try-online and Free Hosted remain Workers AI until Agenda A gates pass and an
explicit hosting override is recorded (`docs/model-checkpoint.md`).

## Fast / Quality modes

Collapsed translation settings (`dualdraft.mtMode`, default Quality). Engine, mode,
and languages stay fixed during active work, pause, and review. Recovery records
retain the draft mode; legacy records without mode use Quality. Fast uses a short prompt and
`stripModelArtifacts` only (hosted: primary model → passthrough on miss). Quality
keeps the full `functions/lib/mt-rules.ts` ladder. Free Hosted size caps vs
elevated (unlock / Local) are defined in `_config/qa-size-tiers.md` and
`src/size-tiers.ts`. Fast downloads use `Name.en-kr.fast.docx`.

## Key modules

| Module | Role |
|--------|------|
| `src/App.svelte` | UI: drop zone, language picker, progress, download |
| `src/ReviewWorkspace.svelte` | Paired source/draft editor, review status, search and filters |
| `src/review-model.ts` | Immutable draft edits, revert, and review filtering |
| `src/review-checks.ts` | Local row warnings and possible term-inconsistency warnings |
| `src/review-storage.ts` | Opt-in IndexedDB draft recovery and expiry |
| `src/FileLane.svelte`, `src/JobDetail.svelte` | File lanes, actions, and translation progress views |
| `src/jobs.ts`, `src/job-controller.svelte.ts` | Downloadable app job state, bounded queue, and per-job timing |
| `src/engine.ts` | Batching, marker strip/attach, redaction-label substitute/restore, progress and typed service failures |
| `src/document-extract.ts` | Lightweight DOCX/HWPX paragraph extraction + source-block type |
| `src/bilingual.ts` | Two-column DOCX generator, loaded only when building output |
| `src/bilingual-html.ts` | Bilingual HTML generator |
| `src/pdf.ts` | PDF paragraph reconstruction + table detection |
| `src/langs.ts` | Four languages, typography, script detection |
| `src/markers.ts` | Outline markers (kr/en/ru/jp) + Black-Bar redaction labels |
| `src/storage.ts` | `dualdraft.*` localStorage persistence |
| `functions/api/translate.ts` | Proxy, CORS, per-request caps, rate limit, fallback |

The public model route is returned as aggregate `quality` metadata. A small
amount of guarded floor use is visible in the UI; widespread floor use fails closed with `503 engine_degraded`. Daily neuron
exhaustion pauses the client with the reset time; no external backup is used.

## Build outputs

| Script | Output |
|--------|--------|
| `npm run build` | Single self-contained HTML at repo root |
| `npm run build:site` | `dist/` with landing at `/`, app at `/app/` |

## Out of scope

- Scanned PDFs (OCR first)
- Output formats other than DOCX and HTML
- User-provided API keys in production (owner key only, server-side)

# Source file map

One-line role for each production file. Agents use this to find edit targets.

## App (`src/`)

| File | Role |
|------|------|
| `App.svelte` | Main UI shell and state |
| `FileLane.svelte` | Downloadable app file lane and per-file actions |
| `JobDetail.svelte` | Document actions and live translation progress |
| `ReviewWorkspace.svelte` | Paired draft editor with search, filters, review status, and recovery controls |
| `review-model.ts` | Draft cloning, edits, revert, and review filtering |
| `review-checks.ts` | Local row warnings and possible term-inconsistency warnings |
| `review-storage.ts` | Opt-in IndexedDB draft recovery with expiry |
| `jobs.ts` | Job types and bounded queue |
| `job-controller.svelte.ts` | Reactive per-job progress and timing |
| `progress-timing.ts` | ETA, throughput, and displayed progress calculations |
| `app.css` | Global styles |
| `main.ts` | Svelte mount |
| `engine.ts` | Client translation orchestration; Hosted vs Local apiBase; Fast/Quality mode |
| `glossary.ts` | Defined-term glossary per document: find quoted terms, learn renderings, pick entries per batch |
| `document-extract.ts` | DOCX/HWPX/TXT/HTML extraction + shared source-block type |
| `md-extract.ts` | Markdown → source blocks (headings, lists, fences, pipe tables) |
| `file-meta.ts` | Import extension detect + size/count validation |
| `size-tiers.ts` | Free Hosted vs elevated (unlock/Local) upload/extract caps |
| `import-limits.ts` | Shared import size and expanded archive limits |
| `bilingual.ts` | Two-column DOCX builder |
| `bilingual-html.ts` | Bilingual HTML builder |
| `output-name.ts` | Download filenames (`.en-kr.docx` / `.fast` / `.skeleton`) |
| `pdf.ts` | PDF to blocks |
| `pdf-limits.ts` | PDF resource limits (tier-aware page caps) |
| `pdf-paragraphs.ts` | Reconstruction of PDF lines into paragraphs |
| `langs.ts` | Language labels, fonts, detection |
| `markers.ts` | Outline marker regex + Black-Bar redaction-label tokens |
| `app-environment.ts` | Hosted/local availability policy shared by UI, storage, and engine routing |
| `storage.ts` | Browser persistence (`mtEngine`, `mtMode`, unlock) |
| `vite-env.d.ts` | Vite types |

## API (`functions/`)

| File | Role |
|------|------|
| `api/translate.ts` | Cloudflare AI + owner-unlocked DeepL + CORS |
| `lib/mt-rules.ts` | Shared prompts, strip, fidelity repairs, critical guards |

## Local engine (`engine/`)

| File | Role |
|------|------|
| `server.mts` | Ollama-backed POST /api/translate |
| `launch.mjs` | Start local server on :23173 |
| `Modelfile` | Named Ollama model `dualdraft-mt` (LDS-style) |
| `setup.mjs` | `ollama create dualdraft-mt` from Modelfile (`npm run engine:setup`) |
| `setup.sh` | `exec node` wrapper so `bash engine/setup.sh` still works |
| `nmt/` | Agenda A EN→KR CTranslate2 scaffold (`serve.py` stdin/stdout; not wired yet) |
| `README.md` | Setup |
| `AGENTS.md` / `AGENTS.private.md` | Public slim entry; private owner layer (gitignored) |

## Site

| File | Role |
|------|------|
| `landing/index.html` | Marketing landing page |
| `landing/robots.txt` | AI discovery policy — allow GPT/Perplexity crawlers; block training bots |
| `landing/sitemap.xml` | `/` and `/app/` for Search Console on dualdraft.pages.dev |
| `index.html` | Vite entry (app shell) |
| `vite.config.ts` | Vite + singlefile plugin + API proxy |
| `wrangler.toml` | Cloudflare Pages config |

## Reference (not production)

| Path | Role |
|------|------|
| `shared/ui-kits/translator/` | React UI mockup for design exploration |
| `shared/format-spec.md` | DOCX format law (canonical) |
| `consumer/ai-agent-kit/` | AI agent kit for translators (Path 2) |
| `docs/` | choose-your-path, ai-agent-kit, agent-workspace, tests |
| `skills/` | Maintainer agent skills (Path 3) |
| `program.private.md` | Autoresearch loop contract (local only; Karpathy keep/discard) |
| `scripts/eval/autoresearch-eval.mts` | Immutable `val_score` metric — agents do not edit |
| `scripts/en-kr-teacher-generate.py` | Agenda A overnight Qwen teacher (resume-safe) |
| `scripts/en-kr-teacher-filter.mts` | Teacher pair filter (critical guards + register) |
| `scripts/en-kr-finetune-opus.py` | Full Opus EN→KR fine-tune (MPS fp32, no LoRA) |
| `scripts/en-kr-finetune-opus-chunked.sh` | Restart-every-N-steps wrapper (MPS thrash workaround) |
| `scripts/en-kr-ft-to-ct2.sh` | FT checkpoint → CT2 int8 + separate vocabs |
| `scripts/en-kr-bench-score.py` | Bench scorecard (digits/ops/chrF/COMET) |
| `scripts/devtools/macos-chromium-launch.mjs` | Darwin-safe Chromium spawn (LaunchServices, isolated profile) |
| `scripts/devtools/preview-layout-proof.mjs` | Headless preview layout assertions |
| `commands/` | Slash commands for dev workspace + AI agent kit pointer |
| `.cursor-plugin/` | Cursor plugin manifest (pre-release) |
| `.cursor/skills/dualdraft-translator/` | Path 2 translator skill (Cursor) |

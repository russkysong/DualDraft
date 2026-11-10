# Build conventions

Coding rules for DualDraft. Follow existing style in each file you touch.

## General

- TypeScript throughout `src/` and `functions/`
- Svelte 5 in `src/App.svelte`; do not introduce React in production code
- Minimal scope: fix only what the task requires
- No new dependencies unless clearly necessary

## Format changes

Any change to DOCX layout, grid, fonts, or sizes:

1. Edit `shared/format-spec.md` first with the new value and reason
2. Update `src/langs.ts` and/or `src/bilingual.ts` to match
3. Note the change in verify stage output

Grid widths `source | spacer | translation` and per-language fonts are load-bearing.

## Translation

- Outline markers are stripped before engine call, re-attached verbatim after
- Batch size ≤8 texts and ≤20_000 chars per client batch (`src/engine.ts`);
  server cap ≤8 texts and ≤25_000 chars per request (`functions/api/translate.ts`)
- Public model ladder: Llama 3.1 8B Fast → Gemma 4 → guarded m2m100 floor (each `ai.run` wall-clock bounded)
- Never silently treat the floor model as normal service: return route metadata,
  show limited floor use, and fail closed when it becomes widespread
- Never log or persist user document content in the proxy

## UI

- Production styles live in `src/app.css` and `App.svelte`
- `shared/ui-kits/` is reference only; lift patterns, do not import JSX

## Checks before ship

```bash
npm run check
npm run validate:agent   # agent workspace + AI agent kit files
npm run build        # if refreshing the downloadable single-file app
npm run build:site   # if deploying
```

## Git

- Canonical remote is Codeberg
- Do not commit `.dev.vars`, `node_modules/`, `dist/`, or sample `.docx`/`.hwpx`/`.pdf`

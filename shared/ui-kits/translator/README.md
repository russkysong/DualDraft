# Translator UI kit

A pixel-faithful React recreation of the **single screen** that is DualDraft. The Svelte source lives in `src/App.svelte`; this kit renders the same surface in JSX so designers can mock up new states without touching Svelte.

## Files

- `index.html` — the running app. Click-thru: drop a (fake) file → see loaded state → run a (fake) preview → run a (fake) full translation.
- `App.jsx` — top-level state container.
- `Header.jsx` — brand wordmark + free-engine status chip.
- `DropZone.jsx` — empty-state drop target.
- `FileStrip.jsx` — loaded-state meta row.
- `Actions.jsx` — primary CTA + secondary buttons + cancel/progress.
- `PreviewCanvas.jsx` — bilingual preview rows.
- `ErrorBanner.jsx` — inline error block.

## What's faked

There is no real PDF parsing, no translation proxy call, no DOCX generator. The "Translate & generate" button fakes a 47-paragraph progress over ~5 seconds, then "downloads" a dummy `.txt`. The bilingual preview text is a static legal sample (Korean ↔ English).

## What's exact

Every spacing, color, radius, font-family, and string is lifted directly from `src/App.svelte` and `src/app.css`. The preview-row grid is `1fr 12px 1fr` — the same DXA proportions as the output `.docx`.

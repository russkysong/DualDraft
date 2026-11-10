# How to use DualDraft (the app)

DualDraft is a **web tool** — no install, no API key, no account.

**URL:** https://dualdraft.pages.dev/app/

## Supported

| | |
|--|--|
| **Input** | `.docx`, `.hwpx`, `.pdf`, `.txt`, `.html`, or `.md` |
| **Output** | Two-column bilingual `.docx` (filename ends with `.source-target.docx`) |
| **Languages** | Korean, English, Russian, Japanese — any direction; source auto-detected |

## Steps

1. Open the app URL in a browser.
2. Choose target language (or pair) if prompted.
3. Drop your file or use the file picker.
4. Wait for translation progress to finish.
5. Download the `.source-target.docx`.
6. Open in **Microsoft Word** (or compatible). Review row by row: left = source, right = translation.

## Skeleton mode

If offered or selected, skeleton mode builds the **layout** with an empty
translation column — useful for offline structure checks. Full translation needs
network access to the translation service.

## Downloadable single file

The repository also builds `▶ Open DualDraft.html` — a single offline-capable
page that still calls the hosted translation API when you translate (internet
required for full translate).

## Privacy

DualDraft does **not** store or log document text. Paragraphs are relayed in
flight to Cloudflare Workers AI (and DeepL only on the owner-unlock path).
Treat this like any cloud translation step for sensitive material.

## When to use your AI agent vs the app

| Task | Tool |
|------|------|
| Machine-translate whole document into paired columns | **DualDraft app** (built-in engine) |
| Post-edit, terminology, QA row pairs | **Your AI agent** (ChatGPT, Cursor, …) |
| Fix source structure before translating | **Your AI agent** prep mode, then app |
| Translate a few lines only in chat | **Your AI agent** — use the model you already pay for |

See `ai-tools.md` in this folder for the full split.

## Limits (expectations)

- Scanned PDFs (image-only) need OCR first — DualDraft does not OCR.
- **Logos, photos, and other images** in PDF/DOCX/HWPX are not copied into the
  bilingual output — only text (and detected tables). Add branding manually in
  Word if needed.
- Output is `.docx` only — not PDF or other formats.
- Quality is **draft** level; human post-editing is assumed.

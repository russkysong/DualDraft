# QA size tiers (canonical)

**Source of truth** for DualDraft upload / translate size gates and for any
agent run that the user calls a **QA test**. Do not invent different caps in
chat; update this file if product policy changes.

## Tiers

| Path | When | Cap |
|------|------|-----|
| **Free Hosted** | Workers AI / Groq public path; DeepL unlock **not** active | **5 MB** file · **20 PDF pages** · **2,000** extract paragraphs |
| **DeepL unlock** | Owner unlock (`X-DD-Unlock` / `#unlock=`) | **100 MB** · **500 PDF pages** (near-unlimited; browser-safe ceiling) |
| **Local (Ollama)** | UI Local engine / `npm run engine:local` | Same as DeepL unlock: **100 MB** · **500 PDF pages** |

### What each cap applies to

| Cap | Applies to |
|-----|------------|
| **File bytes** (5 MB / 100 MB) | **All** supported imports: `.docx`, `.hwpx`, `.pdf`, `.txt`, `.html`/`.htm`, `.md`/`.markdown` — checked in `validateImportFile` before parse |
| **PDF pages** (20 / 500) | `.pdf` only (page count during extract) |
| **Extract paragraphs** (2,000 / 10,000) | All supported types after text extraction (DOCX/HWPX/PDF/TXT/HTML/MD) |

**Not supported** (no XML / no importer): `.doc`, `.hwp` — rejected by extension, not size-tiered.

Reject Free Hosted over-cap **before** burning neurons; public hosted guidance should suggest a smaller file or splitting the document.
Local translation is available only in downloaded files or on loopback hosts.

## QA test checklist (when user says “QA test”)

1. Confirm which tier is under test (Free Hosted vs unlock vs Local).
2. Use fixtures that **respect** that tier’s caps (or deliberately probe
   over-cap rejection for Free Hosted).
3. Record tier + measured size/pages in the verify artifact.
4. Format / fidelity / speed QA still follow `shared/format-spec.md` and the
   active plan acceptance criteria; this file only governs **size**.

## Related

- Import helpers: `src/size-tiers.ts`, `src/file-meta.ts`, `src/import-limits.ts`, `src/pdf-limits.ts`
  (must match the tiers above).
- Verify stage: `stages/03-verify/CONTEXT.md`

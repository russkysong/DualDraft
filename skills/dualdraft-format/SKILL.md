---
name: dualdraft-format
description: This skill should be used when changing DualDraft two-column DOCX layout, grid widths, per-language fonts, outline markers, bilingual.ts, langs.ts, or any output that must match the proprietary bilingual draft format.
---

# DualDraft format law

The two-column bilingual `.docx` is the product. **`shared/format-spec.md` is
the law.** Code must not drift from it.

## Change order (mandatory)

1. Edit `shared/format-spec.md` — record new value and reason
2. Update `src/langs.ts` and/or `src/bilingual.ts` to match
3. Note the change in `03-verify` output

Do **not** change grid/fonts in code first.

## Load-bearing values

- Grid widths (DXA): **source | spacer | translation** (source | spacer | translation)
- Per-language fonts and sizes — see full spec file
- One source block → one table row; source left, target right

## Implementation files

| File | Role |
|------|------|
| `shared/format-spec.md` | Canonical spec |
| `src/bilingual.ts` | DOCX builder |
| `src/langs.ts` | Typography per language |
| `src/markers.ts` | Outline marker regex (ko/en/ru/ja) |

## Markers vs translatable text

- **Outline markers** (`가.`, `제1조`, `①`, `第1条`, `а)`) — strip before MT,
  re-attach verbatim after (`src/engine.ts` + `src/markers.ts`)
- **Structural openers** ("Article 1", "Статья 1") — ordinary text; translate

## Verify

- Read `shared/format-spec.md` and compare to `src/bilingual.ts` / `src/langs.ts`
- Run `npm run check`
- For layout tasks, acceptance criteria must cite spec sections

## Canonical spec vs chat guide

- **Developers:** `shared/format-spec.md` (law — edit before code)
- **AI agent kit users:** `consumer/ai-agent-kit/knowledge/format-guide.md` (reviewer-facing; must stay aligned with spec)

## References

- Checklist: `references/verify-checklist.md`
- Marker patterns: read `src/markers.ts` when editing marker behavior

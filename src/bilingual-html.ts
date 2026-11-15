// @dualdraft-public-stub: public example version; the hosted build overlays the private one.
/**
 * Example HTML twin of the two-column bilingual document for the public tree.
 * The hosted app loads the private format over this file via
 * `scripts/pull-rules.sh` before a full build or deploy.
 */
import { LANGS, type Lang, type LangPair } from './langs'
import type { SourceBlock } from './document-extract'
import type { IndentationMode } from './indentation'

const COL_SOURCE_PCT = 49
const COL_SPACER_PCT = 2
const COL_TARGET_PCT = 49

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function columnCss(lang: Lang): string {
  const { font, sizeHalfPoints } = LANGS[lang].docx
  const rem = (sizeHalfPoints / 22).toFixed(3)
  return `font-family: ${font}, serif; font-size: ${rem}rem;`
}

function nestedTable(rows: string[][]): string {
  const trs = rows
    .map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
    .join('')
  return `<table class="grid">${trs}</table>`
}

function cellContent(block: SourceBlock | undefined): string {
  if (!block) return ''
  if (block.kind === 'table') return nestedTable(block.rows)
  return esc(block.text)
}

// `_indentation` is accepted for call compatibility; the public example format ignores it.
export function buildBilingualHtml(blocks: SourceBlock[], pair: LangPair, translations?: SourceBlock[], _indentation: IndentationMode = 'original'): string {
  const rows = blocks
    .map((b, i) => {
      const t = translations?.[i]
      const tgt = t && t.kind === b.kind ? t : undefined
      return `<tr><td class="src">${cellContent(b)}</td><td class="gap"></td><td class="tgt">${cellContent(tgt)}</td></tr>`
    })
    .join('\n')

  const title = `${LANGS[pair.source].label} → ${LANGS[pair.target].label}`

  return `<!doctype html>
<html lang="${pair.target}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 24px; background: #fff; color: #111; }
  @media (prefers-color-scheme: dark) { body { background: #1a1a1a; color: #e8e8e8; } }
  table.bilingual { width: 100%; max-width: 900px; margin: 0 auto; border-collapse: collapse; table-layout: fixed; }
  table.bilingual > tbody > tr > td { vertical-align: top; padding: 4px 8px; text-align: justify; line-height: 1.5; }
  td.src { width: ${COL_SOURCE_PCT}%; ${columnCss(pair.source)} }
  td.gap { width: ${COL_SPACER_PCT}%; }
  td.tgt { width: ${COL_TARGET_PCT}%; ${columnCss(pair.target)} }
  table.grid { width: 100%; border-collapse: collapse; margin: 4px 0; }
  table.grid td { border: 0.5px solid #808080; padding: 2px 4px; }
</style>
</head>
<body>
<table class="bilingual"><tbody>
${rows}
</tbody></table>
</body>
</html>
`
}

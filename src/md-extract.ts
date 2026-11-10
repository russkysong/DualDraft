import { assertExtractParagraphBudget } from './import-limits'
import { decodeTxt, MAX_DOCX_TABLE_CELLS, type SourceBlock } from './document-extract'

/** Strip common Markdown inline markers so the bilingual columns get plain text.
 * Emphasis markers only match at word boundaries so snake_case ids and
 * arithmetic like 2*3*4 are left intact (naive `_…_` / `*…*` ate both). */
function stripInlineMd(s: string): string {
  let t = s
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  t = t.replace(/`([^`]+)`/g, '$1')
  t = t.replace(/(?<!\w)\*\*([^*]+)\*\*(?!\w)/g, '$1')
  t = t.replace(/(?<!\w)__([^_]+)__(?!\w)/g, '$1')
  t = t.replace(/(?<!\w)\*([^*]+)\*(?!\w)/g, '$1')
  t = t.replace(/(?<!\w)_([^_]+)_(?!\w)/g, '$1')
  t = t.replace(/~~([^~]+)~~/g, '$1')
  return t.replace(/\s+/g, ' ').trim()
}

function isMdTableRow(line: string): boolean {
  const t = line.trim()
  return t.startsWith('|') && t.includes('|', 1)
}

function isMdTableSep(line: string): boolean {
  const t = line.trim()
  if (!t.includes('|') || !/-/.test(t)) return false
  return /^\|?[\s:|-]+\|[\s:|-]*\|?$/.test(t)
}

function parseMdTableRow(line: string): string[] {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|')) t = t.slice(0, -1)
  return t.split('|').map((c) => stripInlineMd(c.trim()))
}

function normalizeTableRows(rows: string[][]): string[][] {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  if (rows.length * width > MAX_DOCX_TABLE_CELLS) {
    throw new Error(`Table is too large (max ${MAX_DOCX_TABLE_CELLS} cells).`)
  }
  return rows.map((row) => (row.length === width ? row : [...row, ...Array(width - row.length).fill('')]))
}

function isMdStructuralStart(line: string): boolean {
  if (/^#{1,6}\s+\S/.test(line)) return true
  if (/^([`]{3,}|[~]{3,})/.test(line)) return true
  if (/^\s*([-*+]|\d+\.)\s+\S/.test(line)) return true
  return false
}

/**
 * Extract paragraph + table blocks from Markdown without a library.
 * ATX headings, blank-line paragraphs, list items (marker stripped), fenced
 * code (one paragraph), and GFM pipe tables. YAML front matter is dropped.
 */
export function extractMdBlocks(buf: ArrayBuffer): SourceBlock[] {
  let text = decodeTxt(buf)
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---\n', 4)
    if (end !== -1) text = text.slice(end + 5)
  }

  const lines = text.split('\n')
  const out: SourceBlock[] = []
  let i = 0

  const pushParagraph = (raw: string): void => {
    const body = stripInlineMd(raw)
    if (!body) return
    out.push({ kind: 'paragraph', text: body })
    assertExtractParagraphBudget(out.length)
  }

  while (i < lines.length) {
    const line = lines[i]!
    if (/^\s*$/.test(line)) {
      i++
      continue
    }

    const fence = line.match(/^([`]{3,}|[~]{3,})(.*)$/)
    if (fence) {
      const marker = fence[1]!
      i++
      const code: string[] = []
      while (i < lines.length && !lines[i]!.startsWith(marker)) {
        code.push(lines[i]!)
        i++
      }
      if (i < lines.length) i++
      pushParagraph(code.join(' '))
      continue
    }

    const heading = line.match(/^#{1,6}\s+(.+?)(?:\s+#*)?\s*$/)
    if (heading) {
      pushParagraph(heading[1]!)
      i++
      continue
    }

    if (isMdTableRow(line) && i + 1 < lines.length && isMdTableSep(lines[i + 1]!)) {
      const rows: string[][] = [parseMdTableRow(line)]
      i += 2
      while (i < lines.length && isMdTableRow(lines[i]!)) {
        rows.push(parseMdTableRow(lines[i]!))
        i++
      }
      if (rows.length) {
        out.push({ kind: 'table', rows: normalizeTableRows(rows) })
        assertExtractParagraphBudget(out.length)
      }
      continue
    }

    const list = line.match(/^\s*([-*+]|\d+\.)\s+(.+)$/)
    if (list) {
      pushParagraph(list[2]!)
      i++
      continue
    }

    const para: string[] = []
    while (i < lines.length && !/^\s*$/.test(lines[i]!)) {
      const cur = lines[i]!
      if (isMdStructuralStart(cur)) break
      if (isMdTableRow(cur) && i + 1 < lines.length && isMdTableSep(lines[i + 1]!)) break
      para.push(cur)
      i++
    }
    if (para.length) pushParagraph(para.join(' '))
  }

  return out
}

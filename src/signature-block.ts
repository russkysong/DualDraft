import type { Run, SourceBlock } from './document-extract'
import type { Lang } from './langs'

/**
 * Signature blocks: the closing lines where each party signs (company name,
 * a signature line, "Name:", "Title:", "Date:"). The bilingual output keeps
 * them together in one row, parties side by side, with labels in both
 * languages ("Title / Должность: …") and names and values left as written.
 *
 * Detection is deliberately strict: a window of short paragraphs (or a table)
 * counts only when it holds a signature line (underscores) or a "By:" /
 * "Signature:" label, so notice and contact blocks with "Name:" stay prose.
 */

export type SignatureLabel = 'by' | 'name' | 'title' | 'date'

export interface SignatureLine {
  /** `party`: a company or "For and on behalf of" line; `line`: a place to sign;
   * `label`: "Name: X" and the like. */
  kind: 'party' | 'line' | 'label'
  text: string
  /** The label as the source wrote it ("Print Name"), without the colon. */
  rawLabel?: string
  label?: SignatureLabel
  /** Text after the colon, kept verbatim (names are never translated). */
  value?: string
  /** Source runs, for a paragraph line, so emphasis carries over. */
  runs?: Run[]
}

export interface SignatureParty { lines: SignatureLine[] }

/** Blocks `start` (inclusive) to `end` (exclusive) render as signature rows. */
export interface SignatureBlock { start: number; end: number; parties: SignatureParty[] }

export const SIGNATURE_LABELS: Record<SignatureLabel, Record<Lang, string>> = {
  by: { en: 'By', ru: 'Подпись', kr: '서명', jp: '署名' },
  name: { en: 'Name', ru: 'Ф.И.О.', kr: '성명', jp: '氏名' },
  title: { en: 'Title', ru: 'Должность', kr: '직위', jp: '役職' },
  date: { en: 'Date', ru: 'Дата', kr: '일자', jp: '日付' },
}

const LABEL_WORDS: [SignatureLabel, RegExp][] = [
  ['by', /^(?:by|signature|signed|подпись|서명|署名)$/iu],
  ['name', /^(?:print(?:ed)? name|full name|name|ф\.?\s?и\.?\s?о\.?|фио|имя|성명|이름|氏名)$/iu],
  ['title', /^(?:title|position|должность|직위|직책|役職)$/iu],
  ['date', /^(?:date|дата|일자|날짜|日付)$/iu],
]

const SIGN_LINE = /_{4,}/
const ONLY_SIGN_LINE = /^[\s_.…]*_{4,}[\s_.…]*$/
const LABELED = /^\s*([^:：\n]{1,40}?)\s*[:：]\s*(.*)$/su
const MAX_LINE_CHARS = 80
const MAX_LINE_WORDS = 12

function labelOf(raw: string): SignatureLabel | undefined {
  // A source label may already be bilingual ("Title / Должность"): any half counts.
  for (const part of raw.split('/').map(p => p.trim())) {
    for (const [label, re] of LABEL_WORDS) if (re.test(part)) return label
  }
  return undefined
}

/** One source line as a signature line; plain prose comes back as a `party` line. */
export function classifyLine(text: string, runs?: Run[]): SignatureLine {
  const trimmed = text.trim()
  if (ONLY_SIGN_LINE.test(trimmed)) return { kind: 'line', text: trimmed, runs }
  const labeled = trimmed.match(LABELED)
  const label = labeled ? labelOf(labeled[1]!) : undefined
  if (labeled && label) {
    const value = labeled[2]!.trim()
    return { kind: SIGN_LINE.test(value) && !value.replace(/[\s_.…]/g, '') ? 'line' : 'label', text: trimmed, rawLabel: labeled[1]!.trim(), label, value, runs }
  }
  return { kind: 'party', text: trimmed, runs }
}

function short(text: string): boolean {
  const t = text.trim()
  return t.length > 0 && t.length <= MAX_LINE_CHARS && t.split(/\s+/).length <= MAX_LINE_WORDS
}

const isMarker = (line: SignatureLine) => line.kind !== 'party'
const qualifies = (lines: SignatureLine[]) => lines.some(line => line.kind === 'line' || line.label === 'by')

/** Split lines into parties: a party line after the current party has a
 * signature line or label starts the next party. Trailing parties with no
 * signature marks (an annex title after the block) are not part of it. */
function partiesOf(lines: SignatureLine[]): { parties: SignatureParty[]; used: number } {
  const parties: SignatureParty[] = []
  let current: SignatureLine[] = []
  let used = 0
  let consumed = 0
  for (const line of lines) {
    if (line.kind === 'party' && current.some(isMarker)) {
      parties.push({ lines: current })
      used = consumed
      current = []
    }
    current.push(line)
    consumed++
  }
  if (current.some(isMarker)) {
    parties.push({ lines: current })
    used = consumed
  }
  return { parties, used }
}

/** A source table laid out as parties side by side: each column is a party. */
function tableSignature(rows: string[][]): SignatureParty[] | undefined {
  const columns = Math.max(0, ...rows.map(row => row.length))
  if (columns < 2 || columns > 4) return undefined
  const parties: SignatureParty[] = []
  for (let c = 0; c < columns; c++) {
    const lines = rows.flatMap(row => (row[c] ?? '').split('\n')).filter(text => text.trim()).map(text => classifyLine(text))
    if (lines.some(line => !short(line.text))) return undefined
    if (lines.length) parties.push({ lines })
  }
  const all = parties.flatMap(party => party.lines)
  return parties.length >= 2 && qualifies(all) && parties.every(party => party.lines.some(isMarker)) ? parties : undefined
}

export function findSignatureBlocks(blocks: SourceBlock[]): SignatureBlock[] {
  const out: SignatureBlock[] = []
  let i = 0
  while (i < blocks.length) {
    const block = blocks[i]!
    if (block.kind === 'table') {
      const parties = tableSignature(block.rows)
      if (parties) out.push({ start: i, end: i + 1, parties })
      i++
      continue
    }
    if (!short(block.text)) { i++; continue }
    let j = i
    const lines: SignatureLine[] = []
    while (j < blocks.length) {
      const next = blocks[j]!
      if (next.kind !== 'paragraph' || !short(next.text) || next.footnote != null) break
      lines.push(classifyLine(next.text, next.runs))
      j++
    }
    const { parties, used } = partiesOf(lines)
    // Lines before the first party line with a mark are heading-like prose.
    if (parties.length && qualifies(lines.slice(0, used))) out.push({ start: i, end: i + used, parties })
    // A short footnote paragraph ends the window before it starts: still move on.
    i = Math.max(j, i + 1)
  }
  return out
}

/** The target-language label to add after the source's own, or undefined
 * when the source label is already bilingual or reads the same. */
export function targetLabel(line: SignatureLine, target: Lang): string | undefined {
  const raw = line.rawLabel ?? ''
  if (!line.label || raw.includes('/')) return undefined
  const other = SIGNATURE_LABELS[line.label][target]
  return other.toLocaleLowerCase() === raw.toLocaleLowerCase() ? undefined : other
}

/** "Title / Должность" for a label line; the source's own wording first. */
export function bilingualLabel(line: SignatureLine, target: Lang): string {
  const other = targetLabel(line, target)
  return other ? `${line.rawLabel} / ${other}` : line.rawLabel ?? ''
}

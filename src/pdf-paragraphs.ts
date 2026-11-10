/**
 * PDF line → paragraph reconstruction (no pdfjs dependency — testable in Node).
 */
import { OUTLINE_MARKER_ONLY, PDF_PARAGRAPH_START_AT_START, PRESS_BRIEFING_LINE_AT_START } from './markers'

export interface PdfLine {
  text: string
  y: number
  height: number
  /** Cell left edge from PDF.js, when the row was not flattened. */
  x?: number
  /** Cell right edge; used with `x` to keep same-row cells separate. */
  xEnd?: number
}

/** Previous line ends with sentence-terminating punctuation. */
const SENTENCE_TERMINATOR = /[.?!。](?:['"”’)\]])?\s*$/

/** Next line starts like a sentence: capital Latin/Cyrillic letter, Hangul,
 * kana, or kanji (Japanese has no case — any script start counts). */
const STARTS_WITH_SENTENCE_START = /^[A-Z\u0410-\u042F\u0401\uAC00-\uD7A3\u3040-\u30FF\u4E00-\u9FFF]/

/** Cap so a flyer/menu with identical line spacing and no periods cannot
 * become one page-long MT unit (those 1k+ mixed blocks 502 the public ladder).
 * Wrapped legal sentences stay well under this. */
const MAX_JOINED_PARAGRAPH_CHARS = 800

const HANGUL_CHAR = /[가-힣]/
const LATIN_CHAR = /[A-Za-z]/

/** Flyer cells: Hangul owns clause punct at the cut. A Latin-side number may
 * include `.` / `:` / `-` only after a digit (`12:30`, `010.1234.5678`) so
 * `메뉴:` cannot match as a numeric start. */
const FLYER_PHRASE_SPLIT =
  /(?<=[가-힣][,.:;!?…]*)\s*(?=[0-9][0-9.\s:\-]*[A-Za-z]|[A-Za-z])|(?<=[A-Za-z][0-9.\s:\-]*)\s*(?=[가-힣])/

const PUNCT_ONLY = /^[,.:;!?…]+$/

/** Matches pdf.ts SAME_ROW_Y_EPS: same-row marker/body still one line. */
const SAME_ROW_Y_EPS = 2

/** Matches pdf.ts MIN_COLUMN_GAP: gap from a cell's right edge to the next
 * cell's left must at least clear the table column-start minimum. */
const MIN_COLUMN_GAP = 20

/** A same-row gutter is empty space wider than the smaller cell, or at least
 * three column-start minima (justified word-space can exceed 20pt). */
const COLUMN_GUTTER_FLOOR = MIN_COLUMN_GAP * 3

function scriptRuns(text: string): Array<'H' | 'L'> {
  const runs: Array<'H' | 'L'> = []
  for (const ch of text) {
    const kind: 'H' | 'L' | null = HANGUL_CHAR.test(ch) ? 'H' : LATIN_CHAR.test(ch) ? 'L' : null
    if (kind && runs[runs.length - 1] !== kind) runs.push(kind)
  }
  return runs
}

function spanOf(text: string, re: RegExp): string {
  const from = text.search(re)
  if (from < 0) return ''
  let last = from
  for (let i = from; i < text.length; i++) {
    if (re.test(text[i])) last = i
  }
  return text.slice(from, last + 1)
}

/** Multi-eojeol Hangul is a clause (RCEP), not a one-word flyer noun (소다). */
function hangulLooksLikeKoreanClause(text: string): boolean {
  return /\s/.test(spanOf(text, HANGUL_CHAR))
}

/** English sentence that ends on a Korean term (`영업비밀.`), not `Soda 소다`. */
function hangulHasSentencePunct(text: string): boolean {
  return /[가-힣](?:['"”’)\]])*[.?!。](?:['"”’)\]])*\s*$/.test(text)
}

/** Single Latin-side token with a digit is a field/code (`AB-1000`), not a flyer phrase. */
function latinLooksLikeInlineCode(text: string): boolean {
  const from = text.search(LATIN_CHAR)
  if (from < 0) return false
  const side = text.slice(from).trim()
  return side.length > 0 && !/\s/.test(side) && /[0-9]/.test(side)
}

/**
 * Classify a *flushed group*, not a wrap fragment. Two edge-stacked script
 * runs are a bilingual label unless the Hangul side is a clause (whitespace
 * or sentence punct) or the Latin side is an identifier with a digit.
 * More than two runs is an inline term (particles after a token).
 */
function isBilingualLabelLine(text: string): boolean {
  const runs = scriptRuns(text)
  if (runs.length !== 2) return false
  if (runs[0] === 'L' && runs[1] === 'H' && hangulLooksLikeKoreanClause(text)) return false
  if (runs[0] === 'L' && runs[1] === 'H' && hangulHasSentencePunct(text)) return false
  if (runs[0] === 'H' && runs[1] === 'L' && latinLooksLikeInlineCode(text)) return false
  return true
}

function splitFlyerPhrases(text: string): string[] {
  const parts = text
    .split(FLYER_PHRASE_SPLIT)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  const merged: string[] = []
  for (const part of parts) {
    if (PUNCT_ONLY.test(part)) {
      if (merged.length > 0) merged[merged.length - 1] += part
      else merged.push(part)
      continue
    }
    if (merged.length > 0 && PUNCT_ONLY.test(merged[merged.length - 1])) {
      merged[merged.length - 1] += part
      continue
    }
    merged.push(part)
  }
  const phrases = merged.filter((s) => !PUNCT_ONLY.test(s))
  return phrases.length ? phrases : [text]
}

function isCommittedLabel(text: string): boolean {
  return isBilingualLabelLine(text) && splitFlyerPhrases(text).length >= 2
}

function adjacentColumnGap(left: PdfLine, right: PdfLine): boolean {
  if (left.x == null || left.xEnd == null || right.x == null) return false
  const gap = right.x - left.xEnd
  if (gap <= MIN_COLUMN_GAP) return false
  const leftWidth = left.xEnd - left.x
  const rightWidth = right.xEnd != null ? Math.max(0, right.xEnd - right.x) : leftWidth
  const smaller = Math.min(leftWidth, rightWidth || leftWidth)
  return gap > smaller || gap > COLUMN_GUTTER_FLOOR
}

/** Two or more cells on a row with a column-sized xEnd gap — script-independent. */
function prevRowLooksLikeColumns(prevRow: PdfLine[]): boolean {
  for (let i = 1; i < prevRow.length; i++) {
    if (adjacentColumnGap(prevRow[i - 1], prevRow[i])) return true
  }
  return false
}

function leadingScript(text: string): 'H' | 'L' | null {
  return scriptRuns(text)[0] ?? null
}

function rowHasMixedScripts(row: PdfLine[]): boolean {
  const kinds = new Set<'H' | 'L'>()
  for (const cell of row) {
    const kind = leadingScript(cell.text)
    if (kind) kinds.add(kind)
  }
  return kinds.size >= 2
}

function groupVisualRows(lines: PdfLine[]): PdfLine[][] {
  const rows: PdfLine[][] = []
  for (const line of lines) {
    const last = rows[rows.length - 1]
    if (last && Math.abs(last[0].y - line.y) <= SAME_ROW_Y_EPS) last.push(line)
    else rows.push([line])
  }
  return rows
}

function nearestRowCell(lineX: number, row: PdfLine[]): PdfLine | null {
  let best: PdfLine | null = null
  let bestDist = Infinity
  for (const cell of row) {
    if (cell.x == null) continue
    const dist = Math.abs(lineX - cell.x)
    if (dist < bestDist) {
      best = cell
      bestDist = dist
    }
  }
  return best
}

/** Next row is wrap fragments, not another gutter/column row. */
function isWordFragmentContinuation(next: PdfLine[] | undefined): next is PdfLine[] {
  if (!next || next.length === 0) return false
  return !prevRowLooksLikeColumns(next)
}

function continuationTarget(row: PdfLine[], next: PdfLine[] | undefined): PdfLine | null {
  if (!isWordFragmentContinuation(next) || next[0].x == null) return null
  return nearestRowCell(next[0].x, row)
}

/**
 * One gutter row is not columns. Confirm when a neighboring row also has a
 * gutter, when a wrap line (one cell, or several word fragments without a
 * gutter) lines up under a non-leftmost cell, or at EOF when the row already
 * looks like a flyer. A wrap under the leftmost cell is left-margin wrap.
 */
function shouldSplitRow(
  row: PdfLine[],
  next: PdfLine[] | undefined,
  prev: PdfLine[] | undefined,
): boolean {
  if (!prevRowLooksLikeColumns(row)) return false
  if (next && prevRowLooksLikeColumns(next)) return true
  if (prev && prevRowLooksLikeColumns(prev)) return true
  const target = continuationTarget(row, next)
  if (target && target !== row[0]) return true
  if (!next && (row.length >= 3 || rowHasMixedScripts(row))) return true
  return false
}

function looksLikeFlyerList(text: string): boolean {
  const runs = scriptRuns(text)
  if (runs.length < 4) return false
  return !SENTENCE_TERMINATOR.test(text) && !hangulHasSentencePunct(text)
}

function emitParagraph(text: string, paras: string[]): void {
  const trimmed = text.trim()
  if (!trimmed) return
  if (isBilingualLabelLine(trimmed) || looksLikeFlyerList(trimmed)) {
    paras.push(...splitFlyerPhrases(trimmed))
  } else {
    paras.push(trimmed)
  }
}

/** Stitch lines back into semantic paragraphs using gap + prefix + terminator
 * heuristics, then classify the flushed group. Returns paragraphs in order. */
export function joinLinesIntoParagraphs(lines: PdfLine[]): string[] {
  if (lines.length === 0) return []

  const rawGaps: number[] = []
  for (let i = 1; i < lines.length; i++) {
    const dy = lines[i - 1].y - lines[i].y
    if (dy > 0) rawGaps.push(dy)
  }
  rawGaps.sort((a, b) => a - b)
  const gapBreak = (rawGaps.length > 0 ? rawGaps[Math.floor(rawGaps.length / 2)] : 12) * 1.6

  const merged: PdfLine[] = []
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i]
    if (OUTLINE_MARKER_ONLY.test(cur.text) && i + 1 < lines.length) {
      const next = lines[i + 1]
      const dy = cur.y - next.y
      const sameRow = Math.abs(dy) <= SAME_ROW_Y_EPS
      const stacked = dy > 0 && dy <= gapBreak
      if (sameRow || stacked) {
        merged.push({
          ...next,
          text: `${cur.text.trim()} ${next.text.trim()}`,
          x: cur.x ?? next.x,
          xEnd: next.xEnd ?? cur.xEnd,
        })
        i++
        continue
      }
    }
    merged.push(cur)
  }

  const rows = groupVisualRows(merged)
  const paras: string[] = []
  let buf = ''
  let prevY: number | null = null
  let prevSplit = false

  const appendLine = (line: PdfLine, startNewUnit: boolean) => {
    let breakHere = startNewUnit
    if (prevY !== null) {
      const gap = prevY - line.y
      if (gap > gapBreak) breakHere = true
    }
    if (PDF_PARAGRAPH_START_AT_START.test(line.text) || PRESS_BRIEFING_LINE_AT_START.test(line.text)) {
      breakHere = true
    }
    if (buf && SENTENCE_TERMINATOR.test(buf) && STARTS_WITH_SENTENCE_START.test(line.text)) {
      breakHere = true
    }
    if (buf && buf.length + 1 + line.text.length > MAX_JOINED_PARAGRAPH_CHARS) {
      breakHere = true
    }
    if (buf && isCommittedLabel(buf) && isCommittedLabel(line.text)) {
      breakHere = true
    }

    if (breakHere && buf) emitParagraph(buf, paras)
    if (breakHere) buf = ''
    buf += (buf ? ' ' : '') + line.text
    prevY = line.y
  }

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    const prevRow = rows[r - 1]
    const split = shouldSplitRow(row, rows[r + 1], prevRow)
    for (let c = 0; c < row.length; c++) {
      let startNew = split
      if (
        !split &&
        c === 0 &&
        prevSplit &&
        prevRow &&
        isWordFragmentContinuation(row) &&
        row[0].x != null
      ) {
        const nearest = nearestRowCell(row[0].x, prevRow)
        startNew = nearest !== prevRow[prevRow.length - 1]
      }
      appendLine(row[c], startNew)
    }
    prevSplit = split
  }
  if (buf) emitParagraph(buf, paras)
  return paras
}

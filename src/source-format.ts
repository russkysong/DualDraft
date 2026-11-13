import type { Run, SourceBlock } from './document-extract'

const HIGHLIGHTS: Record<string, string> = {
  yellow: 'FFFF00', green: '00FF00', cyan: '00FFFF', magenta: 'FF00FF', blue: '0000FF', red: 'FF0000',
  darkBlue: '000080', darkCyan: '008080', darkGreen: '008000', darkMagenta: '800080', darkRed: '800000',
  darkYellow: '808000', darkGray: '808080', lightGray: 'D3D3D3', black: '000000', white: 'FFFFFF',
}

export function sourceRunStyle(run: Run): string {
  const styles: string[] = []
  if (run.b) styles.push('font-weight:700')
  if (run.i) styles.push('font-style:italic')
  const decoration = [run.u || run.link ? 'underline' : '', run.strike ? 'line-through' : ''].filter(Boolean)
  if (decoration.length) styles.push(`text-decoration:${decoration.join(' ')}`)
  if (run.color && /^[\da-f]{6}$/i.test(run.color)) styles.push(`color:#${run.color}`)
  if (run.highlight && Object.hasOwn(HIGHLIGHTS, run.highlight)) styles.push(`background-color:#${HIGHLIGHTS[run.highlight]}`)
  if (run.vert === 'super' || run.vert === 'sub') styles.push(`vertical-align:${run.vert};font-size:0.75em`)
  return styles.join(';')
}

type TextRange = { start: number; end: number }
type HighlightRange = TextRange & { highlight: string }

function trimmedRange(text: string, start: number, end: number): TextRange {
  const piece = text.slice(start, end)
  return { start: end - piece.trimStart().length, end: start + piece.trimEnd().length }
}

function sentenceRanges(text: string): (TextRange & { complete: boolean })[] {
  const ranges = []
  let start = 0
  // Numeric sentence openers count too. A decimal has no whitespace after its dot.
  for (const match of text.matchAll(/[。！？]+|[.!?]+(?=\s|$)/gu)) {
    const end = match.index + match[0].length
    ranges.push({ ...trimmedRange(text, start, end), complete: true })
    start = end
  }
  if (text.slice(start).trim()) {
    ranges.push({ ...trimmedRange(text, start, text.length), complete: false })
  }
  return ranges
}

const LEADING_LABEL = /^\s*([\p{L}\p{M}]+(?:[ \t]+[\p{L}\p{M}]+){0,3})[ \t]*[:：](?=\s*\S)/u

export function translatedHighlightRuns(block: SourceBlock, text: string): Run[] | undefined {
  if (block.kind !== 'paragraph' || !block.runs?.length || !text.trim()) return undefined
  let offset = 0
  const sourceRanges: HighlightRange[] = []
  for (const run of block.runs) {
    const start = offset
    offset += run.text.length
    if (!run.text || !run.highlight || !Object.hasOwn(HIGHLIGHTS, run.highlight)) continue
    const last = sourceRanges.at(-1)
    if (last && last.end === start && last.highlight === run.highlight) last.end = offset
    else sourceRanges.push({ start, end: offset, highlight: run.highlight })
  }
  if (!sourceRanges.length) return undefined
  const source = block.runs.map(run => run.text).join('')
  const whole = trimmedRange(source, 0, source.length)
  const fullColor = sourceRanges.find(range => whole.start < whole.end && range.start <= whole.start && range.end >= whole.end)
  if (fullColor) return [{ text, highlight: fullColor.highlight }]

  const targetRanges: HighlightRange[] = []
  const sourceLabel = source.match(LEADING_LABEL)
  const targetLabel = text.match(LEADING_LABEL)
  if (sourceLabel && targetLabel) {
    const labelStart = sourceLabel[0].search(/\S/)
    const color = sourceRanges.find(range =>
      range.start <= labelStart && range.end >= labelStart + sourceLabel[1].length &&
      !source.slice(sourceLabel[0].length, range.end).trim())
    const start = targetLabel[0].search(/\S/)
    if (color) targetRanges.push({ start, end: start + targetLabel[1].length, highlight: color.highlight })
  }

  // shortcut: only transfer complete sentences in structurally parallel drafts.
  // Use explicit alignment data if phrase mapping or reordered sentences is needed.
  const sourceSentences = sentenceRanges(source)
  const targetSentences = sentenceRanges(text)
  if (sourceSentences.length === targetSentences.length) {
    let rangeIndex = 0
    for (const [i, sentence] of sourceSentences.entries()) {
      while (sourceRanges[rangeIndex] && sourceRanges[rangeIndex].end <= sentence.start) rangeIndex++
      const color = sourceRanges[rangeIndex]
      const target = targetSentences[i]
      if (sentence.complete && target.complete && color && color.start <= sentence.start && color.end >= sentence.end) {
        targetRanges.push({ start: target.start, end: target.end, highlight: color.highlight })
      }
    }
  }
  if (!targetRanges.length) return undefined

  const runs: Run[] = []
  let cursor = 0
  for (const { start, end, highlight } of targetRanges) {
    if (start < cursor) continue
    if (start > cursor) runs.push({ text: text.slice(cursor, start) })
    runs.push({ text: text.slice(start, end), highlight })
    cursor = end
  }
  if (cursor < text.length) runs.push({ text: text.slice(cursor) })
  return runs
}

export function paragraphAlignment(block: SourceBlock): 'left' | 'center' | 'right' {
  if (block.kind !== 'paragraph') return 'left'
  return !block.align || block.align === 'both' ? 'left' : block.align
}

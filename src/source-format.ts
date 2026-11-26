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
type StyledRange<V> = TextRange & { value: V }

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

/** A bracketed blank or placeholder on one line: "[   ]", "[Date]", "［ ］". */
const BLANK = /[[［][^[\]［］\n]{0,80}[\]］]/gu

/** Transferable run styles. Highlight keeps its colour name; bold and
 * underline are on/off. Italic, colour and strike stay source-only. */
type StyleKey = 'highlight' | 'b' | 'u'
const STYLE_KEYS: readonly StyleKey[] = ['highlight', 'b', 'u']

function styleOf(run: Run, key: StyleKey): string | undefined {
  if (key === 'highlight') return run.highlight && Object.hasOwn(HIGHLIGHTS, run.highlight) ? run.highlight : undefined
  return run[key] ? 'on' : undefined
}

/** Where one style sits in the translation, by the same rules for every style:
 * the whole paragraph, a leading label before a colon, complete sentences with
 * matching boundaries and order, and (bold/underline only) a leading name
 * before the first comma, as in a party clause ("Kia Motors Corporation, a
 * corporation…"). Unmatched partial phrases stay unmarked. */
function transferRanges(source: string, ranges: StyledRange<string>[], text: string, key: StyleKey): StyledRange<string>[] {
  const whole = trimmedRange(source, 0, source.length)
  const full = ranges.find(range => whole.start < whole.end && range.start <= whole.start && range.end >= whole.end)
  if (full) return [{ start: 0, end: text.length, value: full.value }]

  const out: StyledRange<string>[] = []
  const sourceLabel = source.match(LEADING_LABEL)
  const targetLabel = text.match(LEADING_LABEL)
  if (sourceLabel && targetLabel) {
    const labelStart = sourceLabel[0].search(/\S/)
    const styled = ranges.find(range =>
      range.start <= labelStart && range.end >= labelStart + sourceLabel[1].length &&
      !source.slice(sourceLabel[0].length, range.end).trim())
    const start = targetLabel[0].search(/\S/)
    // Bold or underline that also covers the colon covers the target's colon
    // too; a highlight stays on the label word alone.
    const end = key !== 'highlight' && styled && styled.end >= sourceLabel[0].length ? targetLabel[0].length : start + targetLabel[1].length
    if (styled) out.push({ start, end, value: styled.value })
  }

  if (key !== 'highlight' && !out.length) {
    const lead = ranges.find(range => range.start <= whole.start)
    const comma = text.search(/[,，、]/)
    if (lead && !source.slice(whole.start, lead.end).match(/[,，、]/) && /^\s*[,，、]/.test(source.slice(lead.end))
      && lead.end - whole.start <= source.length * 0.6 && comma > 0 && comma <= text.length * 0.6) {
      const target = trimmedRange(text, 0, comma)
      if (target.start < target.end) out.push({ ...target, value: lead.value })
    }
  }

  // Highlighted blanks to fill in ("[   ]", "[date]"): the k-th bracket in the
  // source maps to the k-th bracket in the translation when both hold the same
  // number of brackets, wherever the sentence put them.
  if (key === 'highlight') {
    const sourceBlanks = [...source.matchAll(BLANK)]
    const targetBlanks = [...text.matchAll(BLANK)]
    if (sourceBlanks.length && sourceBlanks.length === targetBlanks.length) {
      sourceBlanks.forEach((blank, k) => {
        const start = blank.index
        const styled = ranges.find(range => range.start <= start && range.end >= start + blank[0].length)
        const target = targetBlanks[k]!
        if (styled) out.push({ start: target.index, end: target.index + target[0].length, value: styled.value })
      })
    }
  }

  // shortcut: only transfer complete sentences in structurally parallel drafts.
  // Use explicit alignment data if phrase mapping or reordered sentences is needed.
  const sourceSentences = sentenceRanges(source)
  const targetSentences = sentenceRanges(text)
  if (sourceSentences.length === targetSentences.length) {
    let rangeIndex = 0
    for (const [i, sentence] of sourceSentences.entries()) {
      while (ranges[rangeIndex] && ranges[rangeIndex].end <= sentence.start) rangeIndex++
      const styled = ranges[rangeIndex]
      const target = targetSentences[i]
      if (sentence.complete && target.complete && styled && styled.start <= sentence.start && styled.end >= sentence.end) {
        out.push({ start: target.start, end: target.end, value: styled.value })
      }
    }
  }
  // Keep the first of any overlapping ranges, in text order.
  out.sort((a, b) => a.start - b.start)
  return out.filter((range, i) => !out.slice(0, i).some(prev => prev.end > range.start))
}

/** Runs for a translation that carry the source's highlight, bold and
 * underline wherever their position can be matched (see transferRanges). */
export function translatedFormatRuns(block: SourceBlock, text: string): Run[] | undefined {
  if (block.kind !== 'paragraph' || !block.runs?.length || !text.trim()) return undefined
  const source = block.runs.map(run => run.text).join('')
  const placed: { key: StyleKey; ranges: StyledRange<string>[] }[] = []
  for (const key of STYLE_KEYS) {
    const ranges: StyledRange<string>[] = []
    let offset = 0
    for (const run of block.runs) {
      const start = offset
      offset += run.text.length
      const value = run.text ? styleOf(run, key) : undefined
      // Whitespace between two styled runs does not break the style.
      if (!value) {
        if (run.text.trim()) continue
        const last = ranges.at(-1)
        if (last && last.end === start) last.end = offset
        continue
      }
      const last = ranges.at(-1)
      if (last && last.end === start && last.value === value) last.end = offset
      else ranges.push({ start, end: offset, value })
    }
    for (const range of ranges) Object.assign(range, trimmedRange(source, range.start, range.end))
    if (ranges.length) placed.push({ key, ranges: transferRanges(source, ranges, text, key) })
  }
  if (!placed.some(p => p.ranges.length)) return undefined

  const cuts = new Set([0, text.length])
  for (const { ranges } of placed) for (const range of ranges) { cuts.add(range.start); cuts.add(range.end) }
  const points = [...cuts].sort((a, b) => a - b)
  const runs: Run[] = []
  for (let i = 0; i + 1 < points.length; i++) {
    const [start, end] = [points[i]!, points[i + 1]!]
    if (start >= end) continue
    const run: Run = { text: text.slice(start, end) }
    for (const { key, ranges } of placed) {
      const hit = ranges.find(range => range.start <= start && range.end >= end)
      if (!hit) continue
      if (key === 'highlight') run.highlight = hit.value
      else run[key] = true
    }
    const last = runs.at(-1)
    const same = last && last.highlight === run.highlight && last.b === run.b && last.u === run.u
    if (same) last.text += run.text
    else runs.push(run)
  }
  return runs
}


export function paragraphAlignment(block: SourceBlock): 'left' | 'center' | 'right' {
  if (block.kind !== 'paragraph') return 'left'
  return !block.align || block.align === 'both' ? 'left' : block.align
}

/** Former name, kept for the public ReviewWorkspace stub. Same function: it
 * now carries bold and underline as well as highlight. */
export const translatedHighlightRuns = translatedFormatRuns

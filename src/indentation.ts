import type { Lang } from './langs'
import type { SourceBlock } from './document-extract'
import { LEADING_OUTLINE_MARKER } from './markers'

export type IndentationMode = 'original' | 'none'
export interface ParagraphIndent {
  left?: number
  right?: number
  firstLine?: number
  hanging?: number
}

// Article, chapter and section headings, with an optional branch article
// (제12조의3, 第3条の2). A branch numeral glued to more text ("第3条の一部") is a
// word, and an attached particle ("제12조의3에") makes the whole a reference.
const ARTICLE = /^(?:第\s*[0-9０-９一二三四五六七八九十百千]+\s*[条條章節](?:\s*の\s*[0-9０-９一二三四五六七八九十]+)?|제\s*[0-9０-９]+\s*조(?:\s*의\s*[0-9０-９]+)?)/

export function splitArticleParagraph(block: SourceBlock) {
  if (block.kind !== 'paragraph') return undefined
  const text = block.runs?.length ? block.runs.map(run => run.text).join('') : block.text
  const prefix = block.marker ? undefined : text.match(ARTICLE)?.[0]
  const marker = block.marker?.trim() ?? prefix
  if (!marker || marker.match(ARTICLE)?.[0] !== marker) return undefined
  // A heading is followed by a space, the end, or its title in parentheses
  // ("제5조(목적)", "第1条（目的）"); an attached particle ("제12조에") is a reference.
  if (prefix && (block.align === 'center' || block.align === 'right' || !/^(?:\s|$|[(（])/.test(text.slice(prefix.length)))) return undefined

  const bodyStart = prefix ? text.length - text.slice(prefix.length).trimStart().length : 0
  const runsBetween = (start: number, end: number) => {
    let offset = 0
    return block.runs?.flatMap(run => {
      const text = run.text.slice(Math.max(0, start - offset), Math.max(0, end - offset))
      offset += run.text.length
      return text ? [{ ...run, text }] : []
    })
  }
  const heading = { kind: 'paragraph' as const, text: marker, align: 'left' as const,
    runs: prefix ? runsBetween(0, prefix.length) : undefined }
  const body = { ...block, text: text.slice(bodyStart), runs: prefix ? runsBetween(bodyStart, text.length) : block.runs,
    align: block.align && block.align !== 'both' ? block.align : 'left' as const,
    marker: undefined, indent: undefined, paragraphIndent: undefined }
  return { heading, body, typed: !!prefix }
}

export function translatedArticleHeading(marker: string, lang: Lang): string {
  if ((lang === 'jp' && marker.startsWith('第')) || (lang === 'kr' && marker.startsWith('제'))) return marker
  const parts = marker.normalize('NFKC').match(/^[第제]\s*([0-9一二三四五六七八九十百千]+)\s*([条條章節조])(?:\s*[の의]\s*([0-9一二三四五六七八九十]+))?$/)
  if (!parts) return marker
  const ordinal = arabic(parts[1]!)
  const branch = parts[3] ? arabic(parts[3]) : undefined
  const unit = parts[2] === '章' ? 1 : parts[2] === '節' ? 2 : 0
  // A branch article reads "Article 12-3" / "Статья 12-3", as Korean statutes are cited.
  const number = branch ? `${ordinal}-${branch}` : ordinal
  switch (lang) {
    case 'en': return `${['Article', 'Chapter', 'Section'][unit]} ${number}`
    case 'ru': return `${['Статья', 'Глава', 'Раздел'][unit]} ${number}`
    case 'jp': return branch ? `第${ordinal}条の${branch}` : `第${ordinal}${['条', '章', '節'][unit]}`
    case 'kr': return branch ? `제${ordinal}조의${branch}` : `제${ordinal}${['조', '장', '절'][unit]}`
  }
}

/** Arabic digits for an article number written in digits or kanji (十二 → 12). */
function arabic(number: string): string {
  const kanji = number.match(/^(?:([一二三四五六七八九])?千)?(?:([一二三四五六七八九])?百)?(?:([一二三四五六七八九])?十)?([一二三四五六七八九])?$/)
  if (!kanji || /^\d+$/.test(number)) return number
  const digit = (value: string | undefined) => value ? '一二三四五六七八九'.indexOf(value) + 1 : 1
  return String((number.includes('千') ? 1000 * digit(kanji[1]) : 0)
    + (number.includes('百') ? 100 * digit(kanji[2]) : 0)
    + (number.includes('十') ? 10 * digit(kanji[3]) : 0)
    + (kanji[4] ? digit(kanji[4]) : 0))
}

export function translatedArticleBody(article: NonNullable<ReturnType<typeof splitArticleParagraph>>, text: string): string {
  if (!article.typed || article.body.text.startsWith(article.heading.text)) return text
  const copiedHeading = splitArticleParagraph({ kind: 'paragraph', text })
  return copiedHeading?.heading.text === article.heading.text ? copiedHeading.body.text : text
}

export function paragraphIndentation(block: SourceBlock, mode: IndentationMode = 'original'): ParagraphIndent | undefined {
  if (mode === 'none' || block.kind !== 'paragraph' || splitArticleParagraph(block)) return undefined
  const marker = block.marker ?? block.text.match(LEADING_OUTLINE_MARKER)?.[0].trim()
  if (/^[0-9０-９]+[.)]$/.test(marker ?? '')) return { left: 180, hanging: 180 }
  if (block.paragraphIndent) {
    const indent = { ...block.paragraphIndent }
    const left = Math.min(360, Math.max(0, indent.left ?? 0))
    if (indent.left !== undefined) indent.left = left
    if (indent.right !== undefined) indent.right = Math.min(360, Math.max(0, indent.right))
    if (indent.hanging !== undefined) indent.hanging = Math.min(left, 180, Math.max(0, indent.hanging))
    if (indent.firstLine !== undefined) indent.firstLine = Math.min(360 - left, Math.max(0, indent.firstLine))
    return indent
  }
  return block.indent && block.indent > 0 ? { left: 360, hanging: 180 } : undefined
}

export function paragraphIndentCss(block: SourceBlock, mode: IndentationMode = 'original'): string {
  const indent = paragraphIndentation(block, mode)
  if (!indent) return ''
  return `margin-left:${(indent.left ?? 0) / 20}pt;margin-right:${(indent.right ?? 0) / 20}pt;text-indent:${indent.hanging ? -indent.hanging / 20 : (indent.firstLine ?? 0) / 20}pt;`
}

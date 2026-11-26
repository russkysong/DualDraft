import type { SourceBlock } from './document-extract'
import type { Lang, LangPair } from './langs'
import { LEADING_STRUCTURAL_MARKER, REDACTION_LABEL } from './markers'
import { translationReviewWarnings } from '../functions/lib/translation-review'

export type ReviewIssueKind =
  | 'empty'
  | 'unchanged'
  | 'number'
  | 'marker'
  | 'redaction'
  | 'inconsistency'
  | 'meaning'
  | 'script'

export interface ReviewIssue {
  blockIndex: number
  cell?: { row: number; column: number }
  kind: ReviewIssueKind
  /** False for a possible term split. Row warnings are hard. */
  hard: boolean
  message: string
}

const STOPWORDS: Record<Lang, ReadonlySet<string>> = {
  kr: new Set(['및', '또는', '그', '이', '수', '등', '의', '을', '를', '은', '는', '가', '에', '와', '과', '에서', '하다', '있다', '한다', '위한']),
  en: new Set(['the', 'a', 'an', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'with', 'by', 'as', 'at', 'from', 'that', 'this', 'is', 'are', 'be', 'was', 'were']),
  ru: new Set(['и', 'в', 'во', 'на', 'с', 'со', 'к', 'по', 'о', 'об', 'для', 'не', 'что', 'это', 'как', 'из', 'от', 'за', 'или', 'а', 'но']),
  jp: new Set(['の', 'に', 'は', 'を', 'が', 'と', 'で', 'も', 'へ', 'や', 'から', 'まで', 'より', 'こと', 'ため']),
}

const TOKEN_RE = /[\p{L}\p{N}]+/gu
const NUMBER_RE = /\d+(?:[.,]\d+)*/g
const QUOTE_RE = /["“«「『]([^"”»」』]{1,80})["”»」』]|[(\[（]([^)\]）]{1,80})[)\]）]/g

interface Unit {
  blockIndex: number
  cell?: ReviewIssue['cell']
  source: string
  target: string
}

interface TermHit {
  display: string
  key: string
  tokenCount: number
  units: number[]
}

function unitsOf(source: SourceBlock[], draft: SourceBlock[]): Unit[] {
  const out: Unit[] = []
  const count = Math.min(source.length, draft.length)
  for (let i = 0; i < count; i += 1) {
    const sourceBlock = source[i]
    const draftBlock = draft[i]
    if (!sourceBlock || !draftBlock || sourceBlock.kind !== draftBlock.kind) continue
    if (sourceBlock.kind === 'paragraph' && draftBlock.kind === 'paragraph') {
      out.push({ blockIndex: i, source: sourceBlock.text, target: draftBlock.text })
    } else if (sourceBlock.kind === 'table' && draftBlock.kind === 'table') {
      sourceBlock.rows.forEach((row, rowIndex) => {
        row.forEach((cell, cellIndex) => {
          out.push({
            blockIndex: i,
            cell: { row: rowIndex + 1, column: cellIndex + 1 },
            source: cell,
            target: draftBlock.rows[rowIndex]?.[cellIndex] ?? '',
          })
        })
      })
    }
  }
  return out
}

function tokensOf(text: string): string[] {
  return text.match(TOKEN_RE) ?? []
}

function contentTokens(text: string, lang: Lang): string[] {
  const stop = STOPWORDS[lang]
  return tokensOf(text).filter((token) => token.length >= 2 && !stop.has(token.toLocaleLowerCase()))
}

function leadingMarker(text: string): string | null {
  const match = text.match(LEADING_STRUCTURAL_MARKER)
  return match ? match[0].trim() : null
}

function withoutMarker(text: string): string {
  return text.replace(LEADING_STRUCTURAL_MARKER, '')
}

function wholeNumberMissing(source: string, target: string): boolean {
  const pattern = new RegExp(`(?<!\\d)${source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`)
  return !pattern.test(target)
}

function redactionLabels(text: string): string[] {
  return text.match(new RegExp(REDACTION_LABEL.source, 'g')) ?? []
}

function pushIssue(issues: ReviewIssue[], issue: ReviewIssue) {
  if (issues.some((existing) => existing.blockIndex === issue.blockIndex
    && existing.cell?.row === issue.cell?.row && existing.cell?.column === issue.cell?.column
    && existing.message === issue.message)) return
  issues.push(issue)
}

/** Words that mix Latin and Cyrillic letters: a look-alike letter typed in
 * the wrong keyboard layout ("Тermination" with a Cyrillic Т, "СОК" with a
 * Latin C) or two words run together. Spellcheck reads these as correct. */
const LETTERS_RE = /[\p{L}\p{M}]+/gu
const LATIN_RE = /\p{Script=Latin}/u
const CYRILLIC_RE = /\p{Script=Cyrillic}/u

export function mixedScriptWords(text: string): string[] {
  const words = (text.match(LETTERS_RE) ?? []).filter(word => LATIN_RE.test(word) && CYRILLIC_RE.test(word))
  return [...new Set(words)]
}

function scriptIssues(unit: Unit): ReviewIssue[] {
  const issues: ReviewIssue[] = []
  for (const [side, text] of [['source', unit.source], ['translation', unit.target]] as const) {
    const words = mixedScriptWords(text)
    if (!words.length) continue
    issues.push({
      blockIndex: unit.blockIndex,
      ...(unit.cell ? { cell: unit.cell } : {}),
      kind: 'script',
      hard: true,
      message: `Latin and Cyrillic letters mixed in the ${side}: ${words.slice(0, 3).map(word => `“${word}”`).join(', ')}`,
    })
  }
  return issues
}

function rowIssues(unit: Unit, pair: LangPair): ReviewIssue[] {
  const source = unit.source.trim()
  const target = unit.target.trim()
  if (!source) return []
  const at = (kind: ReviewIssueKind, message: string): ReviewIssue => ({
    blockIndex: unit.blockIndex,
    ...(unit.cell ? { cell: unit.cell } : {}),
    kind,
    hard: true,
    message,
  })
  if (!target) return [at('empty', 'Empty translation')]
  if (source === target) return [at('unchanged', 'Translation matches the source')]

  const issues: ReviewIssue[] = []
  const marker = leadingMarker(unit.source)
  if (marker && !target.startsWith(marker)) issues.push(at('marker', `Missing marker ${marker}`))
  for (const number of withoutMarker(unit.source).match(NUMBER_RE) ?? []) {
    if (wholeNumberMissing(number, withoutMarker(unit.target))) {
      issues.push(at('number', `Missing number ${number}`))
    }
  }
  for (const label of redactionLabels(unit.source)) {
    if (!unit.target.includes(label)) issues.push(at('redaction', `Missing redaction label ${label}`))
  }
  for (const message of translationReviewWarnings(unit.source, unit.target, pair.source, pair.target)) {
    issues.push(at('meaning', message))
  }
  return issues
}

function quotedTerms(text: string, lang: Lang): string[] {
  const stop = STOPWORDS[lang]
  const out: string[] = []
  QUOTE_RE.lastIndex = 0
  for (const match of text.matchAll(QUOTE_RE)) {
    const inner = (match[1] ?? match[2] ?? '').trim()
    const parts = contentTokens(inner, lang)
    if (parts.length === 0 || parts.every((part) => stop.has(part.toLocaleLowerCase()))) continue
    out.push(inner)
  }
  return out
}

function addTerm(terms: Map<string, TermHit>, display: string, unitIndex: number, lang: Lang) {
  const parts = contentTokens(display, lang)
  if (parts.length === 0 || parts.length > 4) return
  const key = parts.map((part) => part.toLocaleLowerCase()).join(' ')
  const existing = terms.get(key)
  if (existing) {
    if (!existing.units.includes(unitIndex)) existing.units.push(unitIndex)
    return
  }
  terms.set(key, { display, key, tokenCount: parts.length, units: [unitIndex] })
}

function collectTerms(units: Unit[], lang: Lang): TermHit[] {
  const terms = new Map<string, TermHit>()
  units.forEach((unit, unitIndex) => {
    for (const quoted of quotedTerms(unit.source, lang)) addTerm(terms, quoted, unitIndex, lang)
    const parts = contentTokens(unit.source, lang)
    for (let size = 2; size <= 4; size += 1) {
      for (let start = 0; start <= parts.length - size; start += 1) {
        addTerm(terms, parts.slice(start, start + size).join(' '), unitIndex, lang)
      }
    }
  })
  const repeated = [...terms.values()].filter((term) => term.units.length >= 2)
  repeated.sort((left, right) => right.tokenCount - left.tokenCount || left.key.localeCompare(right.key))
  const kept: TermHit[] = []
  for (const term of repeated) {
    const covered = kept.some((longer) => (
      term.tokenCount < longer.tokenCount
      && term.key.split(' ').every((part) => longer.key.split(' ').includes(part))
      && term.units.every((unit) => longer.units.includes(unit))
    ))
    if (!covered) kept.push(term)
  }
  const byUnits = new Map<string, TermHit>()
  for (const term of kept) {
    const signature = term.units.join(',')
    const current = byUnits.get(signature)
    if (!current || term.tokenCount > current.tokenCount) byUnits.set(signature, term)
  }
  return [...byUnits.values()]
}

/**
 * A target token is distinctive when it shows up in no more rows than the
 * term does. Those tokens are the candidates for its rendering. Sharing one
 * means the rows still agree; a paraphrase that keeps it is not a warning.
 */
function distinctiveTokens(unit: Unit, freq: Map<string, number>, termRows: number, lang: Lang): Set<string> {
  const out = new Set<string>()
  for (const token of contentTokens(unit.target, lang)) {
    const key = token.toLocaleLowerCase()
    if ((freq.get(key) ?? 0) <= termRows) out.add(key)
  }
  return out
}

function termIssues(units: Unit[], pair: LangPair): ReviewIssue[] {
  const freq = new Map<string, number>()
  units.forEach((unit) => {
    const seen = new Set(contentTokens(unit.target, pair.target).map((token) => token.toLocaleLowerCase()))
    for (const token of seen) freq.set(token, (freq.get(token) ?? 0) + 1)
  })
  const issues: ReviewIssue[] = []
  for (const term of collectTerms(units, pair.source)) {
    const copied = term.units.filter((index) => (
      units[index].target.toLocaleLowerCase().includes(term.display.toLocaleLowerCase())
    ))
    const copiedSome = copied.length > 0 && copied.length < term.units.length
    let disjoint = false
    if (copied.length === 0) {
      const sets = term.units.map((index) => distinctiveTokens(units[index], freq, term.units.length, pair.target))
      const [first, ...rest] = sets
      const shared = new Set(first)
      for (const set of rest) {
        for (const token of shared) if (!set.has(token)) shared.delete(token)
      }
      disjoint = shared.size === 0
    }
    if (!copiedSome && !disjoint) continue
    for (const index of term.units) {
      pushIssue(issues, {
        blockIndex: units[index].blockIndex,
        kind: 'inconsistency',
        hard: false,
        message: `Possible inconsistency: ${term.display}`,
      })
    }
  }
  return issues
}

export function reviewIssues(source: SourceBlock[], draft: SourceBlock[], pair: LangPair): ReviewIssue[] {
  const units = unitsOf(source, draft)
  const issues: ReviewIssue[] = []
  for (const unit of units) for (const issue of rowIssues(unit, pair)) pushIssue(issues, issue)
  for (const unit of units) for (const issue of scriptIssues(unit)) pushIssue(issues, issue)
  for (const issue of termIssues(units, pair)) pushIssue(issues, issue)
  return issues
}

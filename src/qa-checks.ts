/**
 * Mechanical QA checks for a translated draft, run row by row against the
 * source. Pure functions, no network, no storage: the review workspace calls
 * `qaFindings` on every edit and shows the result next to each row.
 *
 * Checks:
 * - glossary: a locked source term must be rendered with its required target
 *   term, and never with one of its forbidden renderings (term-compliance.ts);
 * - numbers, dates, clock times, URLs, e-mail addresses and user-supplied
 *   regex patterns found in the source must reappear unchanged in the target;
 * - brackets and quotes left unbalanced in the target (when the source was
 *   balanced for that family);
 * - leading/trailing whitespace that differs from the source, and double
 *   spaces the source does not have;
 * - doubled words ("the the").
 *
 * Every finding carries a severity and a location (row, optional table cell,
 * which side, and a character range in that side's text).
 */
import { hasNestedRepeat, inlineMatcher, type PatternMatcher, type Span } from './qa-patterns'
import type { SourceBlock } from './document-extract'
import type { Lang, LangPair } from './langs'
import { checkTermCompliance, type LockedTerm } from './term-compliance'

export type QaSeverity = 'error' | 'warning' | 'info'

export type QaCheckKind =
  | 'glossary'
  | 'number'
  | 'date'
  | 'url'
  | 'email'
  | 'pattern'
  | 'bracket'
  | 'quote'
  | 'whitespace'
  | 'double-space'
  | 'doubled-word'

export interface QaLocation {
  /** Index into the document's block list (the review row). */
  blockIndex: number
  /** Table cell, when the block is a table. Zero-based. */
  cell?: { row: number; col: number }
  /** Which text the range points into. */
  side: 'source' | 'target'
  /** Half-open character range [start, end) in that text. */
  start: number
  end: number
}

export interface QaFinding {
  kind: QaCheckKind
  severity: QaSeverity
  message: string
  location: QaLocation
}

export interface QaOptions {
  pair: LangPair
  glossary?: readonly LockedTerm[]
  patterns?: readonly RegExp[]
  /** Where each pattern matches; defaults to running the patterns inline.
   *  The review screen supplies results computed in a worker. */
  patternMatches?: PatternMatcher
}

export const SEVERITY_ORDER: readonly QaSeverity[] = ['error', 'warning', 'info']

type SegmentFinding = Omit<QaFinding, 'location'> & { side: 'source' | 'target'; start: number; end: number }

// ---------------------------------------------------------------------------
// Protected items: URLs, e-mails, dates, clock times, numbers
// ---------------------------------------------------------------------------

interface Item {
  /** Comparison key; equal keys mean "the same value". */
  keys: string[]
  /** Display form. */
  text: string
  start: number
  end: number
  /** A figure written as an ordinal ("3rd", "3-й"). */
  ordinal?: boolean
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`「」『』（）()\[\]{}]+/giu
const URL_TRAIL = /[.,;:!?。、，]+$/u
const EMAIL_RE = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu

/** Replace a matched range with spaces so later extractors skip it but
 *  offsets stay aligned with the original text. */
function mask(text: string, start: number, end: number): string {
  return text.slice(0, start) + ' '.repeat(end - start) + text.slice(end)
}

function extractUrls(text: string): { items: Item[]; rest: string } {
  const items: Item[] = []
  let rest = text
  for (const m of text.matchAll(URL_RE)) {
    const raw = m[0].replace(URL_TRAIL, '')
    const start = m.index
    const end = start + raw.length
    const key = raw.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '').toLowerCase()
    items.push({ keys: [key], text: raw, start, end })
    rest = mask(rest, start, end)
  }
  return { items, rest }
}

function extractEmails(text: string): { items: Item[]; rest: string } {
  const items: Item[] = []
  let rest = text
  for (const m of text.matchAll(EMAIL_RE)) {
    items.push({ keys: [m[0].toLowerCase()], text: m[0], start: m.index, end: m.index + m[0].length })
    rest = mask(rest, m.index, m.index + m[0].length)
  }
  return { items, rest }
}

const EN_MONTHS = [
  'jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?',
  'july?', 'aug(?:ust)?', 'sep(?:t(?:ember)?)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?',
]
// Genitive and nominative stems: "1 января", "январь 2026".
const RU_MONTHS = ['январ', 'феврал', 'март', 'апрел', 'ма[йя]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр']
const EN_MONTH_ALT = EN_MONTHS.join('|')
const RU_MONTH_ALT = RU_MONTHS.join('|')

function monthIndex(name: string, table: readonly string[]): number {
  const lower = name.toLowerCase()
  return table.findIndex((p) => new RegExp(`^(?:${p})`, 'iu').test(lower)) + 1
}

function dateKey(y: number | null, m: number, d: number | null): string {
  return `${y ?? '?'}-${m}-${d ?? '?'}`
}

const validMD = (m: number, d: number | null) => m >= 1 && m <= 12 && (d == null || (d >= 1 && d <= 31))

/** Date formats, tried in order; each consumed range is masked before the next
 *  pattern runs so "2026-10-26" is not also read as three numbers. */
const DATE_PATTERNS: Array<{ re: RegExp; keys: (m: RegExpMatchArray) => string[] }> = [
  {
    // 2026-10-26, 2026/10/26, 2026.10.26, 2026. 10. 26.
    re: /(?<!\d)(\d{4})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/gu,
    keys: (m) => (validMD(+m[3], +m[4]) ? [dateKey(+m[1], +m[3], +m[4])] : []),
  },
  {
    // 2026年10月26日, 2026년 10월 26일, 10月26日, 10월 26일
    re: /(?:(\d{4})\s*[年년]\s*)?(\d{1,2})\s*[月월]\s*(\d{1,2})\s*[日일]/gu,
    keys: (m) => (validMD(+m[2], +m[3]) ? [dateKey(m[1] ? +m[1] : null, +m[2], +m[3])] : []),
  },
  {
    // 26.10.2026, 10/26/2026: day/month order differs by locale, accept both.
    re: /(?<![\d.])(\d{1,2})([./])(\d{1,2})\2(\d{4})(?!\d)/gu,
    keys: (m) => {
      const a = +m[1], b = +m[3], y = +m[4]
      const out: string[] = []
      if (validMD(b, a)) out.push(dateKey(y, b, a))
      if (validMD(a, b)) out.push(dateKey(y, a, b))
      return out
    },
  },
  {
    // October 26, 2026 / Oct 26th 2026 / October 26
    re: new RegExp(`\\b(${EN_MONTH_ALT})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?!\\d)`, 'giu'),
    keys: (m) => {
      const mo = monthIndex(m[1], EN_MONTHS)
      return validMD(mo, +m[2]) ? [dateKey(m[3] ? +m[3] : null, mo, +m[2])] : []
    },
  },
  {
    // 26 October 2026 / 26th of October, 2026 / 17th day of December, 2019
    re: new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:day\\s+)?(?:of\\s+)?(${EN_MONTH_ALT})\\b\\.?(?:,?\\s+(\\d{4}))?(?!\\d)`, 'giu'),
    keys: (m) => {
      const mo = monthIndex(m[2], EN_MONTHS)
      return validMD(mo, +m[1]) ? [dateKey(m[3] ? +m[3] : null, mo, +m[1])] : []
    },
  },
  {
    // 26 октября 2026 г.
    re: new RegExp(`(?<!\\d)(\\d{1,2})\\s+(${RU_MONTH_ALT})\\p{L}*(?:\\s+(\\d{4})(?:\\s*(?:г\\.|года|год))?)?`, 'giu'),
    keys: (m) => {
      const mo = monthIndex(m[2], RU_MONTHS)
      return validMD(mo, +m[1]) ? [dateKey(m[3] ? +m[3] : null, mo, +m[1])] : []
    },
  },
  // Month and year with no day, tried after every full date.
  {
    // 2019년 12월, 2019年12月
    re: /(?<!\d)(\d{4})\s*[年년]\s*(\d{1,2})\s*[月월](?!\s*\d)/gu,
    keys: (m) => (validMD(+m[2], null) ? [dateKey(+m[1], +m[2], null)] : []),
  },
  {
    // December 2019, Dec. 2019 (capitalised, so "may 2019" in running text is left alone)
    re: new RegExp(`(?<![\\p{L}\\d])(${EN_MONTHS.map((p) => p[0].toUpperCase() + p.slice(1)).join('|')})\\.?,?\\s+(\\d{4})(?!\\d)`, 'gu'),
    keys: (m) => [dateKey(+m[2], monthIndex(m[1], EN_MONTHS), null)],
  },
  {
    // декабрь 2019 г., в декабре 2019 года
    re: new RegExp(`(?<![\\p{L}\\d])(${RU_MONTH_ALT})\\p{L}*\\s+(\\d{4})(?!\\d)(?:\\s*(?:г\\.|года|год))?`, 'giu'),
    keys: (m) => [dateKey(+m[2], monthIndex(m[1], RU_MONTHS), null)],
  },
]

function extractDates(text: string): { items: Item[]; rest: string } {
  const items: Item[] = []
  let rest = text
  for (const { re, keys } of DATE_PATTERNS) {
    for (const m of rest.matchAll(re)) {
      const k = keys(m)
      if (k.length === 0) continue
      const start = m.index
      const end = start + m[0].length
      items.push({ keys: k, text: text.slice(start, end).trim(), start, end })
    }
    for (const it of items) rest = mask(rest, it.start, it.end)
  }
  return { items: items.sort((a, b) => a.start - b.start), rest }
}

function clockKey(h: number, min: number): string | null {
  if (h < 0 || h > 24 || min < 0 || min > 59) return null
  return `${String(h % 24).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

const TIME_PATTERNS: Array<{ re: RegExp; key: (m: RegExpMatchArray) => string | null }> = [
  {
    // 5 p.m., 5:30 pm, 11 AM
    re: /(?<![\d:])(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\b\.?/giu,
    key: (m) => {
      const h = +m[1]
      if (h < 1 || h > 12) return null
      const pm = m[3].toLowerCase() === 'p'
      return clockKey((h % 12) + (pm ? 12 : 0), m[2] ? +m[2] : 0)
    },
  },
  {
    // 午後5時30分, 오후 5시 30분, 17時, 9시
    re: /(午前|午後|오전|오후)?\s*(\d{1,2})\s*[時시](?!間|간)(?:\s*(\d{1,2})\s*[分분])?/gu,
    key: (m) => {
      let h = +m[2]
      if (m[1] === '午後' || m[1] === '오후') h = h === 12 ? 12 : h + 12
      else if ((m[1] === '午前' || m[1] === '오전') && h === 12) h = 0
      return clockKey(h, m[3] ? +m[3] : 0)
    },
  },
  {
    // 17:00, 9:30
    re: /(?<![\d:.])(\d{1,2}):(\d{2})(?![\d:])/gu,
    key: (m) => clockKey(+m[1], +m[2]),
  },
]

function extractTimes(text: string): { items: Item[]; rest: string } {
  const items: Item[] = []
  let rest = text
  for (const { re, key } of TIME_PATTERNS) {
    for (const m of rest.matchAll(re)) {
      const k = key(m)
      if (!k) continue
      const start = m.index
      const end = start + m[0].length
      items.push({ keys: [`time:${k}`], text: text.slice(start, end).trim(), start, end })
    }
    for (const it of items) rest = mask(rest, it.start, it.end)
  }
  return { items: items.sort((a, b) => a.start - b.start), rest }
}

/** Multiplier words that may follow a number ("3万", "1.5 million", "2 млн"). */
const MULTIPLIERS: Array<[RegExp, number]> = [
  [/^\s*(?:thousand\b|тыс\.?(?!\p{L})|тысяч\p{L}*)/iu, 1e3],
  [/^\s*(?:million\b|mln\b|млн\.?(?!\p{L})|миллион\p{L}*)/iu, 1e6],
  [/^\s*(?:billion\b|bn\b|млрд\.?(?!\p{L})|миллиард\p{L}*)/iu, 1e9],
]

/** Russian groups thousands with a space ("1 000"); the other three do not,
 *  so "3 100-day periods" stays two numbers there. A space-grouped run that
 *  also has a decimal comma ("1 000,50") is a copied Russian-style number and
 *  is read whole in any language. */
const RU_NUMBER_RE = /\d+(?:(?:[,.]|[ \u00a0\u202f](?=\d{3}(?!\d)))\d+)*/gu
const OTHER_NUMBER_RE = /\d{1,3}(?:[ \u00a0\u202f]\d{3})+,\d+(?!\d)|\d+(?:[,.]\d+)*/gu
const numberRe = (lang: Lang) => (lang === 'ru' ? RU_NUMBER_RE : OTHER_NUMBER_RE)

/**
 * Canonical value of a numeric token, read in the convention of the token's
 * own language. English, Korean and Japanese write "1,000.5": a comma groups
 * thousands, a dot is the decimal point. Russian writes "1 000,5" (or, like
 * German, "1.000,5"): a comma is the decimal point; a space or a dot before
 * exactly three digits groups thousands. A separator the language does not
 * use (an English "2,5", a Russian "3.5") is read as the decimal point.
 * Dotted sequences that are not a number ("3.2.1" section refs) keep their
 * literal form.
 */
export function numberValue(token: string, lang: Lang): string {
  const t = token.replace(/[ \u00a0\u202f]/g, '')
  const hasComma = t.includes(',')
  const hasDot = t.includes('.')
  let normalized: string
  if (hasComma && hasDot) {
    const dec = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.'
    const thou = dec === ',' ? '.' : ','
    normalized = t.split(thou).join('').replace(dec, '.')
  } else if (hasComma) {
    const groups = t.split(',')
    const thousands = groups.slice(1).every((g) => g.length === 3)
    if (lang === 'ru' && groups.length === 2) normalized = t.replace(',', '.')
    else if (thousands) normalized = groups.join('')
    else if (groups.length === 2) normalized = t.replace(',', '.')
    else return t
  } else if (hasDot) {
    const groups = t.split('.')
    if (lang === 'ru' && groups.length === 2 && groups[1].length === 3) normalized = groups.join('')
    else if (groups.length === 2) normalized = t
    else if (groups.slice(1).every((g) => g.length === 3)) normalized = groups.join('')
    else return t
  } else normalized = t
  const n = Number(normalized)
  return Number.isFinite(n) ? String(n) : t
}

/**
 * Comparison keys of a numeric token: its value in its own language's
 * convention, and its literal text. Each side has one reading, so "1,000"
 * in English (one thousand) and "1,5" in Russian (one and a half) differ;
 * identical text on both sides is never a change, because machine
 * translation copies a figure unchanged far more often than it rescales it.
 */
export function numberKeys(token: string, lang: Lang): string[] {
  const t = token.replace(/[ \u00a0\u202f]/g, '')
  return [numberValue(token, lang), `text:${t}`]
}

/**
 * Korean/Japanese amounts written with unit characters: "3万", "3万5千",
 * "1억 2천만", "2천만 원", "3万5000". Every group but an optional last one
 * carries a unit.
 */
const CJK_COMPOUND =
  /(?<![\d.,])(?:\d+(?:\.\d+)?[ \u00a0]?(?:[千천百백十십](?:[ \u00a0]?[億억万萬만])?|[億억万萬만])[ \u00a0]?)+(?:\d+(?![\d.,]))?/gu
const CJK_GROUP = /(\d+(?:\.\d+)?)[ \u00a0]?([千천百백十십])?[ \u00a0]?([億억万萬만])?/gu
const CJK_SMALL: Record<string, number> = { 千: 1e3, 천: 1e3, 百: 100, 백: 100, 十: 10, 십: 10 }
const CJK_BIG: Record<string, number> = { 万: 1e4, 萬: 1e4, 만: 1e4, 億: 1e8, 억: 1e8 }

function cjkCompoundValue(s: string): number {
  let total = 0
  for (const g of s.matchAll(CJK_GROUP)) {
    total += Number(g[1]) * (g[2] ? CJK_SMALL[g[2]] : 1) * (g[3] ? CJK_BIG[g[3]] : 1)
  }
  return total
}

/**
 * Korean/Japanese article-and-paragraph references: "제8조 3항", "제8조 제3항",
 * "第8条3項", optionally with an item ("제8조 3항 2호"). They render a dotted
 * section number ("Section 8.3", "8.3.2"), so they compare as one.
 */
const CJK_SECTION =
  /[제第]?[ \u00a0]*(\d+)[ \u00a0]*[조条][ \u00a0]*(?:[제第][ \u00a0]*)?(\d+)[ \u00a0]*[항項](?:[ \u00a0]*(?:[제第][ \u00a0]*)?(\d+)[ \u00a0]*[호号])?/gu

/**
 * The same references written in English or Russian: "Article 8(3)",
 * "Article 8(3)(ii)", "Article 8, paragraph 3", "Article 8, paragraph 3,
 * item 2", "paragraph 3 of Article 8", "статья 8(3)", "пункт 3 статьи 8".
 * Lower-case Roman items ("(ii)") read as numbers.
 */
const SUB = '\\(\\s*(\\d+|[ivx]+)\\s*\\)'
const HEAD = '(?:articles?|sections?|clauses?|art\\.|§|стать\\p{L}*|ст\\.|раздел\\p{L}*|пункт\\p{L}*|п\\.)'
const PARA = '(?:paragraph|para\\.|пункт\\p{L}*|част\\p{L}*|п\\.)'
const ITEM = '(?:item|subparagraph|sub-paragraph|подпункт\\p{L}*|пп\\.)'
const LATIN_SECTION_RES: Array<{ re: RegExp; parts: (m: RegExpMatchArray) => Array<string | undefined> }> = [
  {
    re: new RegExp(`(?<![\\p{L}\\d])${HEAD}\\s*(\\d+)\\s*${SUB}(?:\\s*${SUB})?`, 'giu'),
    parts: (m) => [m[1], m[2], m[3]],
  },
  {
    re: new RegExp(`(?<![\\p{L}\\d])${HEAD}\\s*(\\d+),?\\s+${PARA}\\s*(\\d+)(?:,?\\s+${ITEM}\\s*(\\d+|[ivx]+|\\(\\s*(?:\\d+|[ivx]+)\\s*\\)))?`, 'giu'),
    parts: (m) => [m[1], m[2], m[3]],
  },
  {
    re: new RegExp(`(?<![\\p{L}\\d])${PARA}\\s*(\\d+)\\s+(?:of\\s+)?${HEAD}\\s*(\\d+)`, 'giu'),
    parts: (m) => [m[2], m[1]],
  },
]

function sectionPart(p: string): string {
  const bare = p.replace(/[()\s]/g, '')
  if (/^\d+$/.test(bare)) return String(Number(bare))
  return String(romanValue(bare.toUpperCase()) ?? bare)
}

/** A dotted number right after one of these is a section reference ("Section 8.3"), never a decimal. */
const SECTION_HEAD_BEFORE = /(?:sections?|articles?|clauses?|paragraphs?|art\.|§|раздел\p{L}*|пункт\p{L}*|стать\p{L}*|п\.|ст\.)\s*$/iu
const DOTTED = /^\d+(?:\.\d+)+$/

function extractNumbers(raw: string, lang: Lang): Item[] {
  const items: Item[] = []
  let text = raw
  for (const m of raw.matchAll(CJK_SECTION)) {
    const dotted = [m[1], m[2], m[3]].filter(Boolean).map(sectionPart).join('.')
    const shown = m[0].trim()
    const start = m.index + (m[0].length - m[0].trimStart().length)
    items.push({ keys: [`sec:${dotted}`, `text:${dotted}`], text: shown, start, end: start + shown.length })
    text = mask(text, start, start + shown.length)
  }
  for (const { re, parts } of LATIN_SECTION_RES) {
    for (const m of text.matchAll(re)) {
      const dotted = parts(m).filter(Boolean).map((p) => sectionPart(p as string)).join('.')
      const lead = /\d/u.exec(m[0])
      const start = m.index + (re === LATIN_SECTION_RES[2].re ? 0 : (lead?.index ?? 0))
      const end = m.index + m[0].length
      items.push({ keys: [`sec:${dotted}`, `text:${dotted}`], text: text.slice(start, end), start, end })
      text = mask(text, m.index, end)
    }
  }
  for (const m of text.matchAll(CJK_COMPOUND)) {
    const shown = m[0].trimEnd()
    const start = m.index
    const end = start + shown.length
    items.push({ keys: [String(cjkCompoundValue(shown))], text: shown, start, end })
    text = mask(text, start, end)
  }
  for (const m of text.matchAll(numberRe(lang))) {
    const start = m.index
    let end = start + m[0].length
    let keys = numberKeys(m[0], lang)
    if (DOTTED.test(m[0])) {
      // "Section 8.3" is a reference, so "Section 8.30" is a different one;
      // a bare "8.3" may be either.
      keys = SECTION_HEAD_BEFORE.test(text.slice(0, start)) ? [`sec:${m[0]}`, `text:${m[0]}`] : [...keys, `sec:${m[0]}`]
    }
    const value = keys[0]
    const after = text.slice(end)
    for (const [re, factor] of MULTIPLIERS) {
      const mm = re.exec(after)
      if (mm && /^\d+(?:\.\d+)?$/.test(value)) {
        keys = [String(Math.round(Number(value) * factor * 1e6) / 1e6)]
        end += mm[0].length
        break
      }
    }
    const ordinal = lang === 'ru' ? /^-?(?:[йяеюм]|го|му|ми|х|ый|ой|ий|ая|ое|ья|ье)(?!\p{L})/u.test(after) : /^(?:st|nd|rd|th|d)(?!\p{L})/iu.test(after)
    items.push({ keys, text: text.slice(start, end).trim(), start, end, ordinal })
  }
  return items.sort((a, b) => a.start - b.start)
}

const EN_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90, hundred: 100, thousand: 1000, once: 1, twice: 2,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50, hundredth: 100,
}
/** Russian ordinal stems ("третий", "третьей", "пятого"). */
const RU_ORDINAL: Array<[RegExp, number]> = [
  [/^перв/u, 1], [/^втор/u, 2], [/^трет/u, 3], [/^четв[её]рт/u, 4], [/^пят[ыоа]/u, 5], [/^шест[ыоа]/u, 6],
  [/^седьм/u, 7], [/^восьм/u, 8], [/^девят[ыоа]/u, 9], [/^десят[ыоа]/u, 10],
]
const RU_ORDINAL_ENDING = /(?:ый|ой|ий|ая|ья|ое|ье|ого|его|ьего|ому|ему|ьему|ую|ью|ые|ьи|ых|ьих|ым|ьим|ыми|ьими|ом|ем|ьем|ей|ьей)$/u

/** Roman numerals after a heading word ("Title V", "Article XX", "Раздел II").
 *  Bare Roman letters are left alone: "I" and list markers like "(v)" are not numbers. */
const ROMAN_HEADED =
  /(?<![\p{L}\p{N}])(?:titles?|articles?|chapters?|parts?|sections?|schedules?|exhibits?|annex(?:es)?|appendix|appendices|books?|divisions?|volumes?|clauses?|items?|phases?|class|tiers?|levels?|stages?|subtitles?|subchapters?|subparts?|раздел\p{L}*|глав\p{L}*|част\p{L}*|стать\p{L}*|том\p{L}*|приложени\p{L}*)\s+([IVXLCDM]+)(?![\p{L}\p{N}])/giu
const ROMAN_VALUE: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }

function romanValue(s: string): number | null {
  if (!/^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/.test(s)) return null
  let total = 0
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN_VALUE[s[i]]
    const next = ROMAN_VALUE[s[i + 1]] ?? 0
    total += v < next ? -v : v
  }
  return total || null
}

/** "제3자" is the idiom for "third party": its number is a word, not a figure.
 *  It stands for an ordinal 3 ("third party", "3rd party") and nothing else,
 *  so a "3 days" dropped next to it is still reported. */
const THIRD_PARTY_IDIOM = /제[ \u00a0]*3[ \u00a0]*자/gu
const RU_WORDS: Record<string, number> = {
  один: 1, одна: 1, одно: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8,
  девять: 9, десять: 10, двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60,
  девяносто: 90, сто: 100, тысяча: 1000,
}
const KANJI_DIGIT: Record<string, number> = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const KANJI_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

function kanjiNumber(s: string): number | null {
  let total = 0
  let digit = -1
  for (const ch of s) {
    if (ch in KANJI_DIGIT) digit = KANJI_DIGIT[ch]
    else if (ch in KANJI_UNIT) {
      total += (digit < 0 ? 1 : digit) * KANJI_UNIT[ch]
      digit = -1
    } else return null
  }
  return total + (digit < 0 ? 0 : digit)
}

/** Values a text writes as words rather than figures: cardinals and ordinals
 *  ("thirty days", "third party", "третьей стороны", "三十日"), Roman numerals
 *  after a heading word ("Title V"). On either side they can stand in for a
 *  figure on the other side, so they satisfy a missing number and excuse an
 *  extra one, but they are never reported themselves. */
function spelledValues(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of text.matchAll(/\p{L}+/gu)) {
    const w = m[0].toLowerCase()
    let v: number | undefined = EN_WORDS[w] ?? RU_WORDS[w]
    if (v == null && RU_ORDINAL_ENDING.test(w)) v = RU_ORDINAL.find(([re]) => re.test(w))?.[1]
    if (v != null) out.add(String(v))
  }
  // "twenty-first", "thirty one", "сорок пять": a tens word joined to a unit word.
  const words = [...text.matchAll(/\p{L}+/gu)]
  for (let i = 0; i + 1 < words.length; i++) {
    const a = words[i], b = words[i + 1]
    if (!/^(?:[-\u2010\u2011]|\s+)$/u.test(text.slice(a.index + a[0].length, b.index))) continue
    const tens = EN_WORDS[a[0].toLowerCase()] ?? RU_WORDS[a[0].toLowerCase()]
    const w = b[0].toLowerCase()
    let unit: number | undefined = EN_WORDS[w] ?? RU_WORDS[w]
    if (unit == null && RU_ORDINAL_ENDING.test(w)) unit = RU_ORDINAL.find(([re]) => re.test(w))?.[1]
    if (tens != null && unit != null && tens >= 20 && tens <= 90 && tens % 10 === 0 && unit >= 1 && unit <= 9) out.add(String(tens + unit))
  }
  for (const m of text.matchAll(ROMAN_HEADED)) {
    // Upper case, or lower case built from i, v and x only ("Article iv").
    const v = romanValue(m[1].toUpperCase() === m[1] || /^[ivx]+$/.test(m[1]) ? m[1].toUpperCase() : '')
    if (v != null) out.add(String(v))
  }
  for (const m of text.matchAll(/[〇零一二三四五六七八九十百千]+/gu)) {
    const v = kanjiNumber(m[0])
    if (v != null) out.add(String(v))
  }
  return out
}

interface Protected {
  urls: Item[]
  emails: Item[]
  dates: Item[]
  times: Item[]
  numbers: Item[]
  spelled: Set<string>
  /** The text has the "제3자" idiom. */
  thirdParty: boolean
}

function protectedItems(raw: string, lang: Lang): Protected {
  // Fold full-width digits and letters ("１０", "ＵＲＬ") one character at a
  // time, keeping a character as-is when folding would change its length so
  // offsets still point into the original text.
  const text = Array.from(raw, (ch) => {
    const folded = ch.normalize('NFKC')
    return folded.length === ch.length ? folded : ch
  }).join('')
  const spelled = spelledValues(text)
  let figures = text
  let thirdParty = false
  for (const m of text.matchAll(THIRD_PARTY_IDIOM)) {
    thirdParty = true
    figures = mask(figures, m.index, m.index + m[0].length)
  }
  const u = extractUrls(figures)
  const e = extractEmails(u.rest)
  const d = extractDates(e.rest)
  const t = extractTimes(d.rest)
  return {
    urls: u.items,
    emails: e.items,
    dates: d.items,
    times: t.items,
    numbers: extractNumbers(t.rest, lang),
    spelled,
    thirdParty,
  }
}

const thirdOrdinal = (it: Item) => it.ordinal === true && it.keys[0] === '3'
const sharesKey = (a: Item, b: Item) => a.keys.some((k) => b.keys.includes(k))

/**
 * Compare two item lists as sets of values. A source value with no target
 * counterpart is "missing"; when the target also has a value the source
 * lacks, the two are paired up in order and reported as "changed".
 */
function compareItems(
  kind: QaCheckKind,
  label: string,
  src: Item[],
  tgt: Item[],
  out: SegmentFinding[],
  satisfied: (it: Item) => boolean = () => false,
  excused: (it: Item) => boolean = () => false,
): void {
  const missing = src.filter((s) => !tgt.some((t) => sharesKey(s, t)) && !satisfied(s))
  const extra = tgt.filter((t) => !src.some((s) => sharesKey(s, t)) && !excused(t))
  const seenMissing = new Set<string>()
  const uniqMissing = missing.filter((s) => !seenMissing.has(s.keys[0]) && seenMissing.add(s.keys[0]))
  const seenExtra = new Set<string>()
  const uniqExtra = extra.filter((t) => !seenExtra.has(t.keys[0]) && seenExtra.add(t.keys[0]))
  const paired = Math.min(uniqMissing.length, uniqExtra.length)
  for (let i = 0; i < paired; i++) {
    const s = uniqMissing[i], t = uniqExtra[i]
    out.push({ kind, severity: 'error', message: `${label} changed: "${s.text}" became "${t.text}"`, side: 'target', start: t.start, end: t.end })
  }
  for (const s of uniqMissing.slice(paired)) {
    out.push({ kind, severity: 'error', message: `${label} missing: "${s.text}"`, side: 'source', start: s.start, end: s.end })
  }
  for (const t of uniqExtra.slice(paired)) {
    out.push({ kind, severity: 'warning', message: `${label} not in source: "${t.text}"`, side: 'target', start: t.start, end: t.end })
  }
}

/** Numbers inside a kept-pattern match ("AB-1234") are judged by the pattern
 *  check; they are masked here so one miss is reported once. */
function maskSpans(text: string, spans: readonly Span[]): string {
  let out = text
  for (const [a, b] of spans) out = mask(out, a, b)
  return out
}

/** Values of the numbers inside the given spans, and nothing else. */
function numbersInSpans(text: string, spans: readonly Span[], lang: Lang): Set<string> {
  const keys = new Set<string>()
  if (spans.length === 0) return keys
  let only = ' '.repeat(text.length)
  for (const [a, b] of spans) only = only.slice(0, a) + text.slice(a, b) + only.slice(b)
  for (const it of extractNumbers(only, lang)) for (const k of it.keys) keys.add(k)
  return keys
}

function checkProtected(
  source: string,
  target: string,
  pair: LangPair,
  out: SegmentFinding[],
  sourceSpans: readonly Span[] = [],
  targetSpans: readonly Span[] = [],
): void {
  const s = protectedItems(maskSpans(source, sourceSpans), pair.source)
  const t = protectedItems(maskSpans(target, targetSpans), pair.target)
  const inSourcePatterns = numbersInSpans(source, sourceSpans, pair.source)
  const inTargetPatterns = numbersInSpans(target, targetSpans, pair.target)
  compareItems('url', 'URL', s.urls, t.urls, out)
  compareItems('email', 'Email', s.emails, t.emails, out)
  compareItems('date', 'Date', s.dates, t.dates, out)
  compareItems('number', 'Time', s.times, t.times, out)
  compareItems(
    'number',
    'Number',
    s.numbers,
    t.numbers,
    out,
    (it) => it.keys.some((k) => t.spelled.has(k) || inTargetPatterns.has(k)) || (t.thirdParty && thirdOrdinal(it)),
    (it) => it.keys.some((k) => s.spelled.has(k) || inSourcePatterns.has(k)) || (s.thirdParty && thirdOrdinal(it)),
  )
}

// ---------------------------------------------------------------------------
// User regex patterns
// ---------------------------------------------------------------------------

function patternItems(text: string, spans: readonly Span[]): Item[] {
  return spans.map(([start, end]) => ({ keys: [text.slice(start, end)], text: text.slice(start, end), start, end }))
}

interface PatternRun {
  findings: SegmentFinding[]
  sourceSpans: Span[]
  targetSpans: Span[]
}

function runPatterns(source: string, target: string, patterns: readonly RegExp[], match: PatternMatcher): PatternRun {
  const run: PatternRun = { findings: [], sourceSpans: [], targetSpans: [] }
  patterns.forEach((re, i) => {
    const s = match(source, i)
    const t = match(target, i)
    if (!s || !t) return // not known yet, or turned off
    run.sourceSpans.push(...s)
    run.targetSpans.push(...t)
    compareItems('pattern', `Pattern /${re.source}/`, patternItems(source, s), patternItems(target, t), run.findings)
  })
  return run
}

// ---------------------------------------------------------------------------
// Brackets and quotes
// ---------------------------------------------------------------------------

/**
 * Pair families. Full-width and CJK forms fold into their Latin family so a
 * source "(a)" rendered as "（a）" or a quote rendered as 「…」 / «…» compares
 * like for like. Single curly quotes are left out: ’ doubles as an apostrophe.
 */
const BRACKET_FAMILIES: Array<{ kind: 'bracket' | 'quote'; name: string; open: string; close: string }> = [
  { kind: 'bracket', name: 'parenthesis', open: '(（', close: ')）' },
  { kind: 'bracket', name: 'square bracket', open: '[【［〔', close: ']】］〕' },
  { kind: 'bracket', name: 'curly brace', open: '{｛', close: '}｝' },
  { kind: 'quote', name: 'quotation mark', open: '“«「『„', close: '”»」』' },
]

interface Imbalance {
  count: number
  /** Position of the first unmatched mark, or -1. */
  at: number
}

function familyImbalance(text: string, open: string, close: string): Imbalance {
  const stack: number[] = []
  const strayCloses: number[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (open.includes(ch)) stack.push(i)
    else if (close.includes(ch)) {
      if (stack.length) stack.pop()
      else strayCloses.push(i)
    }
  }
  const all = [...strayCloses, ...stack].sort((a, b) => a - b)
  return { count: all.length, at: all[0] ?? -1 }
}

/** Positions of straight double quotes; an odd count is unbalanced. */
function straightQuotes(text: string): number[] {
  const out: number[] = []
  for (let i = 0; i < text.length; i++) if (text[i] === '"') out.push(i)
  return out
}

/** Strip a leading list marker like "a)" or "1)" so the stray ")" does not
 *  read as an unbalanced bracket on either side. */
function withoutListMarker(text: string): string {
  return text.replace(/^(\s*)([\p{L}\p{N}]{1,3}[)）])/u, (_, sp: string, m: string) => sp + ' '.repeat(m.length))
}

function checkBrackets(source: string, target: string, out: SegmentFinding[]): void {
  const src = withoutListMarker(source)
  const tgt = withoutListMarker(target)
  for (const fam of BRACKET_FAMILIES) {
    const s = familyImbalance(src, fam.open, fam.close)
    const t = familyImbalance(tgt, fam.open, fam.close)
    if (t.count > s.count) {
      out.push({
        kind: fam.kind,
        severity: 'warning',
        message: `Unbalanced ${fam.name} "${target[t.at]}"`,
        side: 'target',
        start: t.at,
        end: t.at + 1,
      })
    }
  }
  const sq = straightQuotes(src)
  const tq = straightQuotes(tgt)
  if (tq.length % 2 === 1 && sq.length % 2 === 0) {
    const at = tq[tq.length - 1]
    out.push({ kind: 'quote', severity: 'warning', message: 'Unbalanced straight quote (")', side: 'target', start: at, end: at + 1 })
  }
}

// ---------------------------------------------------------------------------
// Whitespace and doubled words
// ---------------------------------------------------------------------------

function checkWhitespace(source: string, target: string, out: SegmentFinding[]): void {
  if (!target.trim()) return
  const sLead = /^\s+/.exec(source)?.[0] ?? ''
  const tLead = /^\s+/.exec(target)?.[0] ?? ''
  const sTrail = /\s+$/.exec(source)?.[0] ?? ''
  const tTrail = /\s+$/.exec(target)?.[0] ?? ''
  if (tLead && !sLead) out.push({ kind: 'whitespace', severity: 'info', message: 'Leading whitespace not in source', side: 'target', start: 0, end: tLead.length })
  if (sLead && !tLead) out.push({ kind: 'whitespace', severity: 'info', message: 'Leading whitespace from source dropped', side: 'target', start: 0, end: 0 })
  if (tTrail && !sTrail) out.push({ kind: 'whitespace', severity: 'info', message: 'Trailing whitespace not in source', side: 'target', start: target.length - tTrail.length, end: target.length })
  if (sTrail && !tTrail) out.push({ kind: 'whitespace', severity: 'info', message: 'Trailing whitespace from source dropped', side: 'target', start: target.length, end: target.length })

  const doubles = (text: string) => [...text.matchAll(/(?<=\S)[ \u00a0]{2,}(?=\S)/gu)]
  const srcCount = doubles(source).length
  const tgt = doubles(target)
  if (tgt.length > srcCount) {
    for (const m of tgt) {
      out.push({ kind: 'double-space', severity: 'info', message: 'Double space', side: 'target', start: m.index, end: m.index + m[0].length })
    }
  }
}

/** Grammatical doubles that are not typos ("that that", "had had"). */
/** Repetitions that are correct in the language. Korean reduplicates many
 *  adverbs and counters for emphasis or distribution ("하나 하나", "가끔 가끔",
 *  "조금 조금"); the list is closed so real slips are still caught. */
const ALLOWED_DOUBLES: Partial<Record<Lang, ReadonlySet<string>>> = {
  en: new Set(['had', 'that']),
  kr: new Set([
    '하나', '가끔', '조금', '하루', '차근', '띄엄', '쉬엄', '대충', '빨리', '자주', '따로', '군데', '구석', '마디',
    '사이', '차례', '걸음', '천천히', '얼른', '어서', '살짝', '줄줄', '송이', '방울', '겹',
    // Halves of mimetic adverbs that are also written spaced ("차곡 차곡").
    '차곡', '꼬박', '꾸역', '반짝', '깜빡', '두근', '터벅', '엉금', '뒤뚱', '알록', '울긋', '싱글', '방긋',
    '소곤', '중얼', '머뭇', '기웃', '굽이', '집집', '두고', '오래',
  ]),
}

// A word followed by itself. The boundaries exclude hyphens, apostrophes and
// combining marks so a word is not compared with part of a longer word
// ("что что-то", "it it's").
const DOUBLED_RE = /(?<![\p{L}\p{N}\p{M}'’-])(\p{L}[\p{L}\p{M}'’-]*)\s+\1(?![\p{L}\p{N}\p{M}'’-])/giu

function doubledWords(text: string): RegExpExecArray[] {
  return [...text.matchAll(DOUBLED_RE)]
}

/** A Korean word and the particle attached to it ("계약을" → "계약" + "을"). */
const KO_WITH_PARTICLE = /^(\p{Script=Hangul}+?)(에서|에게|으로|까지|부터|은|는|이|가|을|를|에|의|로|와|과|도|만)$/u
/** Particles that are never a word of their own, so one standing alone right
 *  after the same particle ("계약의 의", "계약을 을") is a slip. "이", "가",
 *  "도" and "만" are left out: they are also words ("이 계약"). */
const KO_LONE_PARTICLE = new Set(['의', '을', '를', '은', '는', '에', '에서', '에게', '으로', '로', '와', '과'])

/**
 * Korean doubles that the plain "word word" match misses because a particle
 * attaches to the second copy ("계약 계약을", "곳곳 곳곳에") or the particle
 * itself is doubled ("계약의 의"). Reduplicated adverbs on the allowed list
 * are left alone, particle or not ("하나 하나는").
 */
function koreanDoubles(text: string, allowed: ReadonlySet<string> | undefined): Array<{ word: string; start: number; end: number }> {
  const words = [...text.matchAll(/\p{Script=Hangul}+/gu)]
  const out: Array<{ word: string; start: number; end: number }> = []
  for (let i = 0; i + 1 < words.length; i++) {
    const a = words[i], b = words[i + 1]
    if (!/^\s+$/u.test(text.slice(a.index + a[0].length, b.index))) continue
    const end = b.index + b[0].length
    const stem = KO_WITH_PARTICLE.exec(b[0])?.[1]
    if (a[0].length >= 2 && stem === a[0] && !allowed?.has(a[0])) out.push({ word: a[0], start: a.index, end })
    else if (KO_LONE_PARTICLE.has(b[0]) && a[0].length > b[0].length && a[0].endsWith(b[0])) {
      out.push({ word: b[0], start: a.index + a[0].length - b[0].length, end })
    }
  }
  return out
}

function checkDoubledWords(source: string, target: string, lang: Lang, out: SegmentFinding[]): void {
  if (lang === 'jp') return // unspaced script: whitespace-separated doubles do not apply
  const inSource = new Set(doubledWords(source).map((m) => m[1].toLowerCase()))
  const allowed = ALLOWED_DOUBLES[lang]
  for (const m of doubledWords(target)) {
    const w = m[1].toLowerCase()
    if (inSource.has(w) || allowed?.has(w)) continue
    out.push({ kind: 'doubled-word', severity: 'warning', message: `Doubled word "${m[1]}"`, side: 'target', start: m.index, end: m.index + m[0].length })
  }
  if (lang !== 'kr') return
  const koInSource = new Set(koreanDoubles(source, allowed).map((d) => d.word))
  for (const d of koreanDoubles(target, allowed)) {
    if (koInSource.has(d.word)) continue
    out.push({ kind: 'doubled-word', severity: 'warning', message: `Doubled word "${d.word}"`, side: 'target', start: d.start, end: d.end })
  }
}

// ---------------------------------------------------------------------------
// Glossary
// ---------------------------------------------------------------------------

function checkGlossary(source: string, target: string, glossary: readonly LockedTerm[], out: SegmentFinding[]): void {
  if (glossary.length === 0) return
  const r = checkTermCompliance(source, target, [...glossary])
  for (const { term, sourceAt } of r.missingAt) {
    out.push({
      kind: 'glossary',
      severity: 'error',
      message: `Glossary: "${term.source}" should be translated as "${term.target}"`,
      side: 'source',
      ...sourceAt,
    })
  }
  for (const v of r.violations) {
    out.push({
      kind: 'glossary',
      severity: 'error',
      message: `Glossary: "${v.found}" is a forbidden rendering of "${v.source}"`,
      side: 'target',
      ...v.at,
    })
  }
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/** All checks for one source/target text pair, without a row location. */
export function checkSegment(source: string, target: string, opts: QaOptions): SegmentFinding[] {
  const out: SegmentFinding[] = []
  if (!source.trim() || !target.trim()) return out // empty rows are a separate concern
  checkGlossary(source, target, opts.glossary ?? [], out)
  const patterns = opts.patterns ?? []
  const pat = runPatterns(source, target, patterns, opts.patternMatches ?? inlineMatcher(patterns))
  checkProtected(source, target, opts.pair, out, pat.sourceSpans, pat.targetSpans)
  out.push(...pat.findings)
  checkBrackets(source, target, out)
  checkWhitespace(source, target, out)
  checkDoubledWords(source, target, opts.pair.target, out)
  return out
}

function locate(f: SegmentFinding, blockIndex: number, cell?: { row: number; col: number }): QaFinding {
  const { side, start, end, ...rest } = f
  return { ...rest, location: { blockIndex, ...(cell ? { cell } : {}), side, start, end } }
}

/** Per-segment results keyed by source and target text. Only valid for the
 *  options it was filled with: make a new one when the options change. */
export type QaCache = Map<string, SegmentFinding[]>

function cachedSegment(source: string, target: string, opts: QaOptions, cache?: QaCache): SegmentFinding[] {
  if (!cache) return checkSegment(source, target, opts)
  const key = `${source}\u0000${target}`
  let hit = cache.get(key)
  if (!hit) {
    hit = checkSegment(source, target, opts)
    cache.set(key, hit)
  }
  return hit
}

/**
 * Run every check over a whole document. Paragraphs compare text to text;
 * tables compare cell to cell where both sides have the cell. Pass a cache to
 * skip unchanged rows when re-running after an edit.
 */
export function qaFindings(
  source: readonly SourceBlock[],
  draft: readonly SourceBlock[],
  opts: QaOptions,
  cache?: QaCache,
): QaFinding[] {
  const out: QaFinding[] = []
  const n = Math.min(source.length, draft.length)
  for (let i = 0; i < n; i++) {
    const s = source[i]
    const d = draft[i]
    if (s.kind === 'paragraph' && d.kind === 'paragraph') {
      for (const f of cachedSegment(s.text, d.text, opts, cache)) out.push(locate(f, i))
    } else if (s.kind === 'table' && d.kind === 'table') {
      s.rows.forEach((row, r) =>
        row.forEach((cell, c) => {
          const target = d.rows[r]?.[c]
          if (target == null) return
          for (const f of cachedSegment(cell, target, opts, cache)) out.push(locate(f, i, { row: r, col: c }))
        }),
      )
    }
  }
  return out
}

/** "1 error", "2 errors", "0 notes". */
export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** Where a finding sits, as shown under it: "table row 2, column 3 · draft,
 *  character 1". Rows and columns count from one, as do characters. */
export function describeLocation(location: QaLocation): string {
  const { cell, side, start } = location
  const parts: string[] = []
  if (cell) parts.push(`table row ${cell.row + 1}, column ${cell.col + 1}`)
  parts.push(`${side === 'source' ? 'source' : 'draft'}, character ${start + 1}`)
  return parts.join(' · ')
}

export function countBySeverity(findings: readonly QaFinding[]): Record<QaSeverity, number> {
  const counts: Record<QaSeverity, number> = { error: 0, warning: 0, info: 0 }
  for (const f of findings) counts[f.severity]++
  return counts
}

// ---------------------------------------------------------------------------
// Settings text → glossary / patterns
// ---------------------------------------------------------------------------

export interface ParseError {
  line: number
  message: string
}

/**
 * Glossary text, one entry per line:
 *   source = target
 *   source => target   (also →, or a tab)
 *   source = target | avoid: wrong one, wrong two
 *   source = | avoid: wrong one          (forbid only)
 * Blank lines and lines starting with # are ignored.
 */
export function parseGlossary(text: string): { terms: LockedTerm[]; errors: ParseError[] } {
  const terms: LockedTerm[] = []
  const errors: ParseError[] = []
  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const [main, avoidPart] = line.split(/\s*\|\s*avoid\s*:\s*/i)
    const sep = /\s*(?:=>|→|=|\t)\s*/u.exec(main)
    if (!sep) {
      errors.push({ line: idx + 1, message: 'Expected "source = target"' })
      return
    }
    const source = main.slice(0, sep.index).trim()
    const target = main.slice(sep.index + sep[0].length).trim()
    const avoid = (avoidPart ?? '').split(',').map((a) => a.trim()).filter(Boolean)
    if (!source || (!target && avoid.length === 0)) {
      errors.push({ line: idx + 1, message: 'Needs a source term and a target term or an avoid list' })
      return
    }
    terms.push(avoid.length ? { source, target, avoid } : { source, target })
  })
  return { terms, errors }
}

/**
 * Pattern text, one regular expression per line, either bare (`[A-Z]{2}-\d+`)
 * or slash-delimited with flags (`/ref-\d+/i`). Blank lines and lines starting
 * with # are ignored.
 */
export const PATTERN_TIMEOUT_MESSAGE = 'Took too long to run and was turned off. Simplify the pattern to check it again'
export const PATTERN_UNAVAILABLE_MESSAGE = 'Patterns cannot run here: this browser blocked the background worker they need'

export const NESTED_REPEAT_MESSAGE =
  'A repeat inside a repeat, like (a+)+, can take forever on some text. Rewrite it without the inner or outer repeat'

/** Patterns from the settings box, one per line, with the 1-based line each
 *  came from (`lines[i]` belongs to `patterns[i]`). */
export function parsePatterns(text: string): { patterns: RegExp[]; lines: number[]; errors: ParseError[] } {
  const patterns: RegExp[] = []
  const lines: number[] = []
  const errors: ParseError[] = []
  text.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const slashed = /^\/(.+)\/([a-z]*)$/s.exec(line)
    try {
      const re = slashed ? new RegExp(slashed[1], slashed[2].replace(/[gy]/g, '')) : new RegExp(line, 'u')
      if (hasNestedRepeat(re.source)) {
        errors.push({ line: idx + 1, message: NESTED_REPEAT_MESSAGE })
        return
      }
      if (re.test('')) {
        errors.push({ line: idx + 1, message: 'Pattern matches empty text' })
        return
      }
      patterns.push(re)
      lines.push(idx + 1)
    } catch (e) {
      errors.push({ line: idx + 1, message: e instanceof Error ? e.message : 'Invalid pattern' })
    }
  })
  return { patterns, lines, errors }
}

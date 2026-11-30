import type { MtLang } from './mt-rules'

/** Cosmetic placeholder changes are safe only when the source has no competing numeric brackets. */
export function normalizeProtectedPlaceholders(output: string, source: string): string {
  if (!/⟦\d+⟧/.test(source) || /\[\s*\d+\s*\]/.test(source)) return output
  const ids = new Set([...source.matchAll(/⟦(\d+)⟧/g)].map(match => match[1]))
  return output.replace(/(?:⟦|\[)\s*([0-9０-９]+)\s*(?:⟧|\])/g, (whole, digits: string) => {
    const id = digits.normalize('NFKC')
    return ids.has(id) ? `⟦${id}⟧` : whole
  })
}

const SMALL_NUMBERS = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen']
const TENS = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety']
const ORDINALS = ['zeroth','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth','eleventh','twelfth']
const TENS_ORDINALS = ['','','twentieth','thirtieth','fortieth','fiftieth','sixtieth','seventieth','eightieth','ninetieth']
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
export function normalizeNumberGrouping(text: string): string {
  return text.normalize('NFKC')
    .replace(/\d{1,3}(?:,\d{3})+/g, value => value.replace(/,/g, ''))
    .replace(/((?:\b(?:USD|KRW|JPY|RUB|EUR|GBP)|[$€£¥₩₽])\s*)(\d{1,3}(?: \d{3})+)/gi,
      (_, currency: string, value: string) => currency + value.replace(/ /g, ''))
    .replace(/\d{1,3}(?:[ \u00a0]\d{3})+(?=\s*(?:\([^()]{1,100}\)\s*)?(?:원|달러|엔|円|руб|вон|иен|доллар|грн|rou?bles?|dollars?|won|yen))/gi, value => value.replace(/[ \u00a0]/g, ''))
}
const asciiNumbers = (text: string) => normalizeNumberGrouping(text)
  .replace(/(\d+(?:[.,]\d+)?)\s*(млн|миллион[а-я]*|тыс\.?)(?![а-я])/gi,
    (_, amount: string, unit: string) => String(Number(amount.replace(',', '.')) * (/^тыс/i.test(unit) ? 1000 : 1_000_000)))
  .replace(/(\d+(?:\.\d+)?)\s*([만億억万])(?:\s*(\d{1,4})(?!\d))?/g,
    (_, amount: string, unit: string, tail: string) => String(Number(amount) * (/[억億]/.test(unit) ? 100_000_000 : 10_000) + Number(tail ?? 0)))
const occurrences = (text: string, expression: RegExp) => [...text.matchAll(expression)].length

function preservesNumber(value: string, source: string, output: string, target: MtLang): boolean {
  const numbers = asciiNumbers(output).match(/\d+(?:\.\d+)?/g) ?? []
  if (numbers.some(number => number === value || (!/^0\d/.test(value) && Number(number) === Number(value)))) return true
  if (target !== 'en') return false
  const n = Number(value)
  if (!Number.isInteger(n) || n < 0 || n > 99) return false
  const word = n < 20 ? SMALL_NUMBERS[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? `[ -]${SMALL_NUMBERS[n % 10]}` : ''}`
  const ordinal = n < 20 ? (ORDINALS[n] ?? `${word}th`) : n % 10 ? `${TENS[Math.floor(n / 10)]}[ -]${ORDINALS[n % 10]}` : TENS_ORDINALS[Math.floor(n / 10)]
  if (new RegExp(`\\b(?:${word}|${ordinal})\\b`, 'i').test(output)) return true
  // "1일당 0.1%" is "0.1% per day": the 1 of a per-unit rate has no English digit.
  if (n === 1 && /(?<![\d.])1\s*(?:일|개월|달|년|주|회|시간|인|명|건)\s*당/.test(source)
    && /\b(?:per|each|every|a|an)\s+(?:(?:calendar|business)\s+)?(?:day|month|year|week|time|occasion|hour|person|case)\b|\b(?:daily|monthly|annually|yearly|weekly|hourly)\b|\bper\s+(?:diem|annum|capita)\b/i.test(output)) return true
  return n >= 1 && n <= 12 && new RegExp(`(?<!\\d)${value}\\s*월`).test(source)
    && new RegExp(`\\b${MONTHS[n - 1]}\\b`, 'i').test(output)
}

/** High-confidence losses only. These checks do not certify semantic equivalence. */
export function translationFidelityFailures(source: string, output: string, from: MtLang, to: MtLang): string[] {
  const failures: string[] = []
  const normalized = normalizeProtectedPlaceholders(output, source)
  const placeholders = (text: string) => (text.match(/⟦\d+⟧/g) ?? []).sort().join('|')
  if (placeholders(source) !== placeholders(normalized)) failures.push('protected identifiers changed')
  if (occurrences(source, /\.{3,}|…/g) !== occurrences(output, /\.{3,}|…/g)) failures.push('literal ellipsis changed')
  const numericSource = asciiNumbers(source.replace(/⟦\d+⟧/g, ''))
  // Short spelled-out numerals are parsed only for the evaluated Korean/English routes.
  const koreanEnglish = (from === 'en' && to === 'kr') || (from === 'kr' && to === 'en')
  if ((numericSource.match(/\d+(?:\.\d+)?/g) ?? []).some(value => (koreanEnglish || Number(value) >= 1000) && !preservesNumber(value, source, normalized.replace(/⟦\d+⟧/g, ''), to))) failures.push('number or reference missing')
  const contacts = source.match(/[A-Z0-9_.+-]+@[A-Z0-9.-]+\.[A-Z]+|\b\d{3}-\d{3}-\d{4}\b/gi) ?? []
  if (contacts.some(value => !output.includes(value))) failures.push('contact detail missing')
  if (from === 'en' && to === 'kr') {
    for (const match of source.matchAll(/more\s+than\s+(?:[a-z-]+\s+){0,5}(?:\((\d+)\)|(?<!\d)(\d+))(?:\s*\(\d+\))?\s+(?:calendar\s+)?days\b/gi)) {
      const days = match[1] ?? match[2]
      const inclusiveSource = new RegExp(`(?:at least|no fewer than)\\s+(?:[a-z-]+\\s+){0,5}\\(?${days}\\)?(?!\\d)|\\b${days}\\s+days?\\s+or more`, 'i').test(source)
      const strictTarget = new RegExp(`(?<!\\d)${days}\\s*일(?:을)?\\s*초과`).test(output)
      if (!inclusiveSource && !strictTarget && new RegExp(`(?<!\\d)${days}\\s*일\\s*(?:이상|이내|이하|미만)`).test(output)) failures.push('strict threshold changed')
    }
    if (/\buntil resolution\b/i.test(source) && !/해결|해소|종결|분쟁.{0,10}(?:끝|중|진행|동안)/.test(output)) failures.push('resolution endpoint missing')
    if (/%/.test(source) && /\binterest\b/i.test(source) && /\b(?:annual|annually|per year|per annum|yearly)\b/i.test(source) && !/연\s*(?:\d|이자|이율|금리)|연간|매년|매해|1년|연율|연이율|연리/.test(output)) failures.push('annual interest qualifier missing')
    if (/\bbefore renewal\b/i.test(source) && !/갱신|연장|재계약|새\s*계약/.test(output)) failures.push('renewal timing anchor missing')
    if (/\bprior\s+written\s+(?:consent|approval)\b/i.test(source) && !/사전|미리/.test(output)) failures.push('prior consent changed')
    if (/\bundisputed\b/i.test(source) && !/(?:다툼|분쟁|이의|이견|논란|논쟁|쟁점).{0,14}(?:없|않|아니)|미분쟁|비분쟁/.test(output)) failures.push('undisputed condition missing')
    if (/\binvoices?\b/i.test(source) && !/청구서|송장|인보이스/.test(output)) failures.push('invoice changed')
    if (occurrences(source, /\bbusiness\s+days?\b/gi) > occurrences(output, /영업일/g) && !/(?:모두|둘 다|각각|전부).{0,18}영업일\s*(?:기준|단위)/.test(output)) failures.push('business day qualifier missing')
    if (occurrences(source, /\bcalendar\s+days?\b/gi) > occurrences(output, /역일|달력\s*(?:일|날짜)|캘린더\s*데이/g) && !/(?:모두|둘 다|각각|전부).{0,18}(?:역일|달력일)\s*(?:기준|단위)/.test(output)) failures.push('calendar day qualifier missing')
    if (/\bwhichever\s+is\s+later\b/i.test(source) && (!/늦|나중/.test(output) || (/\bdue\b/i.test(source) && !/기한|제출|지급|납부/.test(output)))) failures.push('later deadline missing')
    if (/[가-힣]{2,}항공(?:은|는|이|가|의|에)|항공사/.test(output) && !/\bair(?:lines?|ways?|craft|ports?)?\b|aeronaut|aerospace|aviation|flight|carrier/i.test(source)) failures.push('airline identity invented')
  }
  if (from === 'kr' && to === 'en') {
    for (const match of source.matchAll(/(\d+)\s*일(?:을)?\s*초과/g)) {
      if (!new RegExp(`(?:최소\\s*${match[1]}\\s*일|(?<!\\d)${match[1]}\\s*일\\s*이상)`).test(source) && new RegExp(`\\b(?:at least|no fewer than)\\s+${match[1]}\\s+days?\\b|\\b${match[1]}\\s+days?\\s+or more\\b`, 'i').test(output)) failures.push('strict threshold changed')
    }
    if (occurrences(source, /영업일/g) > occurrences(output, /\bbusiness\s+days?\b/gi) && !/\b(?:both|all)\b.{0,35}\b(?:in|as) business days\b/i.test(output)) failures.push('business day qualifier missing')
    if (occurrences(source, /역일/g) > occurrences(output, /\bcalendar\s+days?\b/gi) && !/\b(?:both|all)\b.{0,35}\b(?:in|as) calendar days\b/i.test(output)) failures.push('calendar day changed')
    if (/(?:지급|지불|대금).{0,80}보류할\s*수\s*있/.test(source) && !/\b(?:may|can|permitted|entitled|allowed|right)\b.{0,90}\b(?:withhold|defer|delay|suspend|retain|postpone|put on hold)|\b(?:withheld|deferred|delayed|suspended|postponed|put on hold)\b|\bneed not pay\b/i.test(output)) failures.push('withholding permission missing')
    if (/연체료|지체료|지연료/.test(source) && !/청구서|송장|인보이스|전표|invoice/i.test(source) && /\b(?:shall|must)\b.{0,35}\bpay(?:ment)?\b.{0,80}\binvoice\b|\bpayment shall be made\b.{0,100}\binvoice\b/i.test(output)) failures.push('invoice payment obligation invented')
    if (/이자/.test(source) && /\blate(?:\s+payment)?\s+(?:fees?|charges?)\b/i.test(output) && !/\binterest\b/i.test(output)) failures.push('interest charge changed')
    if (/연체료|지체료|지연료/.test(source) && !/\blate(?:\s+payment)?\s+(?:fees?|charges?|penalt(?:y|ies))\b|\bpenalt(?:y|ies)\b/i.test(output)) failures.push('late fee consequence missing')
  }
  return failures
}

export function accuracyInstructions(source: MtLang, target: MtLang, text: string): string[] {
  const rules = ['- Copy protected identifiers such as ⟦0⟧ exactly once per source occurrence. Never rename, expand, omit or reorder who sends to whom.', '- Retain literal ellipses, every reference number and the final clause. Do not append a separate amount merely to repeat a number.']
  if (source === 'en' && target === 'kr') {
    if (/more than|at least|no more than/i.test(text)) rules.push('- Keep strict and inclusive boundaries distinct: more than N = N 초과, never N 이내; at least N = N 이상; no more than N = N 이하. Preserve exceptions at the exact boundary.')
    if (/undisputed|invoices?/i.test(text)) rules.push('- invoice = 청구서/송장, never 영수증; undisputed = 다툼이 없는, never 불합리한 or 불복종한. Preserve permission to withhold only the disputed portion.')
    if (/prior\s+written/i.test(text)) rules.push('- prior written consent/approval = 사전 서면 동의/승인; retain 사전 explicitly.')
    if (/business\s+day|calendar\s+day/i.test(text)) rules.push('- Business Day = 영업일; Calendar Day = 역일. Repeat the correct defined day type at every operative deadline.')
    if (/extent|whichever|negligence/i.test(text)) rules.push('- Preserve proportional scope (과실로 발생한 범위에서만), causation, and the later-of deadline (더 늦은 날까지 제출/지급). Do not weaken a due date into a description.')
    rules.push('- Transliterate fictional party names faithfully; do not invent an airline, industry or company identity. Preserve the explicit recipient with 에게/에.')
  }
  if (source === 'kr' && target === 'en') rules.push('- 영업일 = Business Day; 역일 = Calendar Day, never non-business day. 연체료 = late fee, not default status; 이자 = interest, not a late fee. 보류할 수 있다 = may withhold/defer: keep this permission and its entire sentence. Preserve every occurrence and its operative deadline.')
  return rules
}

/** Only normalize the recipient label when the source cannot mean licensor. */
export function repairDeepLTerms(text: string, source: string, from: MtLang, to: MtLang): string {
  if (from !== 'en' || to !== 'kr' || !/\blicensee\b/i.test(source) || /\b(?:licensors?|grantors?|licens(?:e|ing)[ -]+(?:givers?|issuers?|owners?))\b/i.test(source)) return text
  return text.replace(/라이[선센]스\s*(?:수여자|공여자|제공자|보유자|소지자|소유자|수취인|취득자)|라이센서|피면허인|면허\s*(?:소지자|보유자|취득자|수여자|수취인|권자)|허가권자/g, '라이선스 취득자')
    .replace(/라이선스 취득자(은|을|과|으로|이)(?=\s|$|[.,;:!?()])/g, (_, particle: string) => {
      const particles: Record<string, string> = { 은: '는', 을: '를', 과: '와', 으로: '로', 이: '가' }
      return '라이선스 취득자' + particles[particle]
    })
}

function koreanNumber(word: string): number | null {
  const native: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 }
  if (word in native) return native[word]!
  const digits: Record<string, number> = { 영: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 }
  const units: Record<string, number> = { 십: 10, 백: 100, 천: 1000, 만: 10000, 억: 100000000 }
  let total = 0, section = 0, digit: number | null = null
  for (const char of word) {
    if (char in digits) {
      if (digit !== null) return null
      digit = digits[char]!
    } else if (char in units) {
      const unit = units[char]!
      if (unit < 10000) section += (digit ?? 1) * unit
      else { total += (section + (digit ?? 0) || 1) * unit; section = 0 }
      digit = null
    } else return null
  }
  return total + section + (digit ?? 0)
}

/** Review hints, never permission to rewrite a contractual obligation. */
export function translationReviewWarnings(source: string, target: string, from: MtLang, to: MtLang): string[] {
  const warnings: string[] = []
  const contacts = source.match(/[A-Z0-9_.+-]+@[A-Z0-9.-]+\.[A-Z]+|\b\d{3}-\d{3}-\d{4}\b/gi) ?? []
  if (contacts.some(value => !target.includes(value))) warnings.push('Check missing contact details')
  if (from !== 'en' || to !== 'kr') return warnings

  if (/\bowned\s+and\s+(?:\w+-)?maintained\b/i.test(source) && /소유(?:하)?거나|소유\s*또는/.test(target)) {
    warnings.push('Check the change from AND to OR')
  }
  for (const match of source.matchAll(/more\s+than\s+(?:[a-z-]+\s+){0,5}(?:\((\d+)\)|(\d+))(?:\s*\(\d+\))?\s+(?:calendar\s+)?days\b/gi)) {
    const days = match[1] ?? match[2]
    if (new RegExp(`(?<!\\d)${days}\\s*(?:\\([^)]*\\))?\\s*일\\s*이상`).test(target)) {
      warnings.push(`Check the strict deadline of more than ${days} days`)
    }
  }
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  months.forEach((month, index) => {
    if (new RegExp(`following\\s+${month}\\b`, 'i').test(source) && new RegExp(`(?:다음\\s*해|익년|이듬해)\\s*${index + 1}\\s*월`).test(target)) {
      warnings.push('Check whether the following month was moved to next year')
    }
  })
  if (/for\s+a\s+total|combined\s+total|in\s+total/i.test(source) && /각각\s*(?:총|합계)/.test(target)) {
    warnings.push('Check the combined total versus each individual payment')
  }
  if (/including[\s,]+but[\s,]+not[\s,]+limited[\s,]+to/i.test(source) && !/(?:한정|국한|제한)(?:되지|하지|받지)?\s*않|제한\s*없이/.test(target)) {
    warnings.push('Check the missing non-exhaustive conditions')
  }
  for (const match of target.matchAll(/([가-힣]+)\s*달러(?:\s*([가-힣]+)\s*센트)?\s*[（(]\s*\$([\d,.]+)\s*[)）]/g)) {
    const dollars = koreanNumber(match[1]!)
    const cents = match[2] ? koreanNumber(match[2]) : 0
    const figure = Number(match[3]!.replace(/,/g, ''))
    if (dollars === null || cents === null || Math.abs(dollars + cents / 100 - figure) > 0.005) {
      warnings.push('Check contradictory written and numeric amounts')
      break
    }
  }
  return [...new Set(warnings)]
}

/** Letters of each supported language's script. Every DualDraft pair is
 * cross-script, so "is the output actually in the target language" reduces to
 * a script-share test — no language detector needed. */
export const SCRIPT_RE: Record<MtLang, RegExp> = {
  kr: /\p{Script=Hangul}/gu,
  en: /\p{Script=Latin}/gu,
  ru: /\p{Script=Cyrillic}/gu,
  jp: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/gu,
}

/** Share of a text's letters in `lang`'s script. Texts too short for a
 * script signal (bare numbers, citations) count as in-language. */
export function scriptShare(text: string, lang: MtLang, minimumLetters = 10): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if (letters < minimumLetters) return 1
  return (text.match(SCRIPT_RE[lang])?.length ?? 0) / letters
}

/** An output not predominantly in the target script is a source echo or a
 * wrong-language answer — but only when the source really was in the declared
 * source language. A fragment that was already foreign in the source (an
 * English citation inside a Korean document) legitimately passes through
 * unchanged, per the system prompt. */
export function looksLikeWrongLanguage(out: string, src: string, source: MtLang, target: MtLang): boolean {
  return scriptShare(out, target) < 0.5 && scriptShare(src, source) >= 0.5
}


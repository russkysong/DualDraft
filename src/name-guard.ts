/**
 * "Keep names as written": find personal and company names in a document and
 * keep them out of the text sent for translation, so the engine can't
 * transliterate "Alex Sampleton" into Hangul or "홍길동" into Latin letters.
 *
 * Same contract as outline markers and Black-Bar labels: the engine swaps each
 * name for a `⟦n⟧` placeholder before sending and puts the original back
 * afterwards. Detection is deliberately narrow — contract signals only
 * (company forms, titles, party definitions, labelled fields, names written in
 * another script) — because a false hit leaves a word untranslated.
 *
 * Detection runs over the whole document first, so a name found in the party
 * clause is also kept in every later paragraph that repeats it.
 *
 * The proxy's prompt still asks the engine to transliterate names, and its
 * residual-script guards reject source-script letters in the output. Both
 * only ever see the placeholders: names are restored in the browser after
 * those checks pass. Names this module misses fall back to transliteration,
 * which keeps the guards satisfied.
 */
import type { Lang } from './langs'

/** One capitalised Latin word (Alex, O'Neil, Smith-Jones, ACME). */
const LAT_WORD = String.raw`(?:(?=\p{Lu})\p{sc=Latin}(?:[\p{sc=Latin}'’\-]*\p{sc=Latin})?)`
const LAT_PARTICLE = String.raw`(?:de|da|van|von|der|den|del|di|du|la|le|bin|al)`
/** 1–5 capitalised Latin words, with name particles and "&" between them. */
const LAT_SEQ = String.raw`${LAT_WORD}(?:\s+(?:${LAT_PARTICLE}\s+|&\s+)?${LAT_WORD}){0,4}`
const CYR_WORD = String.raw`(?:[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?)`

const LATIN_COMPANY_SUFFIX = String.raw`(?:Inc\.?|Incorporated|Ltd\.?|Limited|LLC|L\.L\.C\.|LLP|L\.P\.|LP|PLC|plc|Corp\.?|Corporation|Co\.,?\s?Ltd\.?|GmbH|AG|S\.A\.|S\.A\.S\.|B\.V\.|N\.V\.|Pte\.?\s?Ltd\.?|Pty\.?\s?Ltd\.?|K\.K\.|SARL|S\.r\.l\.|Oy|AB)`

/** Capitalised words that start sentences or name contract concepts, not people. */
const LATIN_STOP = new Set(
  (
    'This The These That Those Each Such Both All Any Either Neither No Neither In Of And Or By For To With On At From Under Upon If When Where ' +
    'Agreement Contract Addendum Amendment Annex Appendix Article Attachment Clause Exhibit Schedule Section Chapter Part Recital Recitals ' +
    'Party Parties Effective Date Term Terms Conditions Services Service Product Products Goods Work Works Project Order Purchase Statement Master ' +
    'Confidential Information Disclosing Receiving Client Customer Supplier Vendor Contractor Subcontractor Consultant Seller Buyer Licensor Licensee ' +
    'Lessor Lessee Landlord Tenant Employer Employee Company Owner Principal Agent Lender Borrower Guarantor Buyer Purchaser Distributor ' +
    'Non Disclosure Memorandum Understanding Letter Intent Fee Fees Price Payment Invoice Notice Notices Law Laws Court Courts Republic Korea Japan Russia Russian Federation ' +
    'Software License Licence Development Supply Sale Lease Employment Consulting Framework General Standard Data Processing Protection Privacy Policy Intellectual Property Rights ' +
    'Witness Whereas Now Therefore Signature Signed Name Title Address Email Phone Tel Fax Bank Account Number Seal Stamp Date Place'
  ).split(' '),
)

const KO_COMPANY_FORM = String.raw`(?:주식회사|유한회사|유한책임회사|합자회사|합명회사|사단법인|재단법인|㈜|\(주\)|（주）)`
const KO_PARTICLE = /(?:은|는|이|가|을|를|와|과|의|에게|에서|에|로|으로|도|만|께서|님)$/
/** Endings of common contract nouns; a 2–4 syllable word ending this way is not a person. */
const KO_NOUN_END = /(?:계약|약정|협약|자료|정보|대금|용역|서비스|업무|사업|물품|제품|조건|규정|법|권|금|료|비|품|물|서류|증서|사항|기간|일자|당사자|회사|기관|고객|회원|귀하|본인|상대방|갑|을|병)$/

const JA_COMPANY_FORM = String.raw`(?:株式会社|合同会社|有限会社|合資会社|合名会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人)`
const JA_NAME_CHARS = String.raw`[\p{sc=Han}\p{sc=Katakana}ー々A-Za-z0-9＆&・]`

const RU_COMPANY_FORM = String.raw`(?:ООО|АО|ПАО|ЗАО|ОАО|НАО|АНО|НКО|ГУП|МУП|ФГУП|Общество\s+с\s+ограниченной\s+ответственностью|Публичное\s+акционерное\s+общество|Акционерное\s+общество)`
const RU_PATRONYMIC = /(?:ович|евич|ьич|овна|евна|ична|инична)$/
const RU_STOP = new Set(
  'Договор Соглашение Стороны Сторона Заказчик Исполнитель Поставщик Покупатель Продавец Арендатор Арендодатель Работодатель Работник Подрядчик Лицензиар Лицензиат Российской Федерации Республики Корея Япония Настоящий Настоящее Статья Раздел Приложение'.split(
    ' ',
  ),
)

/** Drop sentence-start words ("The", "This"); with `strict`, refuse any
 * sequence that still holds a contract word ("Software License Agreement"). */
function latinOk(seq: string, minWords: number, strict = true): string | null {
  const words = seq.split(/\s+/)
  while (words.length && LATIN_STOP.has(words[0]!)) words.shift()
  const real = words.filter((w) => /^\p{Lu}/u.test(w))
  if (real.length < minWords) return null
  if (strict && real.some((w) => LATIN_STOP.has(w))) return null
  return words.join(' ')
}

function koOk(word: string): string | null {
  let w = word.trim()
  if (KO_PARTICLE.test(w) && w.length > 2) w = w.replace(KO_PARTICLE, '')
  if (!/^[가-힣]{2,4}$/.test(w) || KO_NOUN_END.test(w)) return null
  return w
}

function cyrOk(seq: string, minWords: number): string | null {
  const words = seq.split(/\s+/)
  if (words.length < minWords || words.some((w) => RU_STOP.has(w))) return null
  return seq
}

type Finder = (text: string) => Iterable<string | null>

function* all(re: RegExp, text: string, pick: (m: RegExpExecArray) => string | null): Iterable<string | null> {
  for (const m of text.matchAll(re)) yield pick(m)
}

/** Rules that hold whatever the source language: company forms and titles. */
const COMMON: Finder[] = [
  // Acme Widgets Ltd. / Smith & Jones LLP / Testco Co., Ltd.
  (t) => all(new RegExp(String.raw`(${LAT_SEQ}),?\s+${LATIN_COMPANY_SUFFIX}(?![\p{L}])`, 'gu'), t, (m) => {
    const name = latinOk(m[1]!, 1, false)
    if (!name) return null
    const at = m[0].indexOf(name)
    return at >= 0 ? m[0].slice(at) : m[0]
  }),
  // Mr. Sampleton / Dr Alex Sampleton
  (t) => all(new RegExp(String.raw`\b(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof)\.?\s+(${LAT_SEQ})`, 'gu'), t, (m) => latinOk(m[1]!, 1)),
  // 주식회사 에이비씨 / 에이비씨 주식회사 / ㈜에이비씨
  (t) => all(new RegExp(String.raw`${KO_COMPANY_FORM}\s?[가-힣A-Za-z0-9&]{2,20}|[가-힣A-Za-z0-9&]{2,20}\s?${KO_COMPANY_FORM}`, 'gu'), t, (m) => {
    let s = m[0]
    if (!/(?:주식회사|유한회사|유한책임회사|합자회사|합명회사|법인|㈜|\(주\)|（주）)$/.test(s)) s = s.replace(KO_PARTICLE, '')
    return s
  }),
  // 株式会社テスト商事 / テスト商事株式会社
  (t) => all(new RegExp(String.raw`${JA_COMPANY_FORM}${JA_NAME_CHARS}{1,20}|${JA_NAME_CHARS}{1,12}${JA_COMPANY_FORM}`, 'gu'), t, (m) => m[0]),
  // ジェーン・テストパーソン (katakana name with a middle dot)
  (t) => all(/[\p{sc=Katakana}ー]+(?:[・＝][\p{sc=Katakana}ー]+)+/gu, t, (m) => m[0]),
  // ООО «Ромашка» / АО "Тест"
  (t) => all(new RegExp(String.raw`${RU_COMPANY_FORM}\s*[«"“„][^»"”“]{1,60}[»"”“]`, 'gu'), t, (m) => m[0]),
  // Иванов Иван Иванович / Иван Иванович Иванов
  (t) => all(new RegExp(String.raw`${CYR_WORD}\s+${CYR_WORD}\s+${CYR_WORD}`, 'gu'), t, (m) =>
    m[0].split(/\s+/).some((w) => RU_PATRONYMIC.test(w)) ? m[0] : null,
  ),
  // Иванов И.И. / И. И. Иванов
  (t) => all(new RegExp(String.raw`${CYR_WORD}\s+[А-ЯЁ]\.\s?[А-ЯЁ]\.|[А-ЯЁ]\.\s?[А-ЯЁ]\.\s?${CYR_WORD}`, 'gu'), t, (m) => cyrOk(m[0], 1)),
]

const BY_SOURCE: Record<Lang, Finder[]> = {
  en: [
    // Alex Sampleton ("Client") / Alex Sampleton (hereinafter "Client")
    (t) => all(new RegExp(String.raw`(${LAT_SEQ})\s*,?\s*\(\s*(?:the\s+|hereinafter\s+(?:referred\s+to\s+as\s+|called\s+)?)?["“'‘]`, 'gu'), t, (m) => latinOk(m[1]!, 2)),
    // between Alex Sampleton, residing at … / Alex Sampleton, an individual
    (t) => all(new RegExp(String.raw`(${LAT_SEQ}),\s+(?:residing|resident|living|born|domiciled|an\s+individual|a\s+citizen|holder\s+of|passport|date\s+of\s+birth)`, 'gu'), t, (m) => latinOk(m[1]!, 2)),
    (t) => all(new RegExp(String.raw`\bbetween\s+(${LAT_SEQ})`, 'gu'), t, (m) => latinOk(m[1]!, 2)),
    // Name: Alex Sampleton / Signed by: …
    (t) => all(new RegExp(String.raw`(?:^|\n|\s)(?:Full\s+name|Printed\s+name|Print\s+name|Name|Signed\s+by|Company\s+name|Company)\s*[:：]\s*(${LAT_SEQ})`, 'giu'), t, (m) => latinOk(m[1]!, 2)),
    // Names written in another script inside an English text.
    (t) => all(/[가-힣]{2,4}(?=\s?(?:씨|님)?(?:[\s,.;:)(]|$))/gu, t, (m) => koOk(m[0])),
    (t) => all(new RegExp(String.raw`${CYR_WORD}(?:\s+${CYR_WORD}){1,2}`, 'gu'), t, (m) => cyrOk(m[0], 2)),
  ],
  kr: [
    // 홍길동(이하 "갑") — a person-like word right before a party definition.
    (t) => all(/([가-힣]{2,5})\s*[（(]\s*이하/gu, t, (m) => koOk(m[1]!)),
    // 성명: 홍길동 / 대표이사 홍길동
    (t) => all(/(?:성명|이름|대표이사|대표자|대표|담당자)\s*[:：]?\s*([가-힣]{2,5})(?![가-힣])/gu, t, (m) => koOk(m[1]!)),
    // 홍길동 씨
    (t) => all(/([가-힣]{2,4})\s?씨(?![가-힣])/gu, t, (m) => koOk(m[1]!)),
    // Latin names inside Korean text (Alex Sampleton, Acme Widgets).
    (t) => all(new RegExp(LAT_SEQ, 'gu'), t, (m) => latinOk(m[0], 1)),
  ],
  jp: [
    // 氏名：山田太郎 / 代表取締役 山田 太郎
    (t) => all(/(?:氏名|名称|商号|代表取締役|代表者)\s*[:：]?\s*([\p{sc=Han}々]{2,4}(?:[ 　][\p{sc=Han}々]{1,4})?)/gu, t, (m) => m[1]!),
    // 山田太郎様 / 山田 太郎 殿
    (t) => all(/([\p{sc=Han}々]{2,4}(?:[ 　][\p{sc=Han}々]{1,4})?)\s?(?:様|殿)/gu, t, (m) =>
      /^(?:貴社|御社|弊社|各位|皆|お客)/u.test(m[1]!) ? null : m[1]!,
    ),
    (t) => all(new RegExp(LAT_SEQ, 'gu'), t, (m) => latinOk(m[0], 1)),
  ],
  ru: [
    // Иванов Иван, именуемый в дальнейшем … / Иван Иванов (далее — «Заказчик»)
    (t) => all(new RegExp(String.raw`(${CYR_WORD}(?:\s+${CYR_WORD}){1,2}),?\s*(?:именуем|\(\s*далее|далее\s*[—–-])`, 'gu'), t, (m) => cyrOk(m[1]!, 2)),
    // ФИО: Иванов Иван Иванович / в лице …
    (t) => all(new RegExp(String.raw`(?:ФИО|Ф\.И\.О\.|Наименование|г-н|г-жа|гражданин|гражданка)\s*[:：]?\s*(${CYR_WORD}(?:\s+${CYR_WORD}){0,2})`, 'gu'), t, (m) => cyrOk(m[1]!, 1)),
    (t) => all(new RegExp(LAT_SEQ, 'gu'), t, (m) => latinOk(m[0], 1)),
  ],
}

/** Redaction labels are handled separately; don't read "[Person 1]" as a name. */
const REDACTION_LIKE = /\[[^\]\n]{1,40}\]/g

/**
 * Every name the rules find in the document, longest first (so "Alex
 * Sampleton" is replaced before a bare "Sampleton").
 */
export function findNames(paragraphs: readonly string[], source: Lang): string[] {
  const found = new Set<string>()
  const finders = [...COMMON, ...BY_SOURCE[source]]
  for (const p of paragraphs) {
    const text = p.replace(REDACTION_LIKE, ' ')
    if (!text.trim()) continue
    for (const find of finders) {
      for (const hit of find(text)) {
        const name = hit?.trim()
        if (name && name.length >= 2 && !/^\p{N}+$/u.test(name)) found.add(name)
      }
    }
  }
  return [...found].sort((a, b) => b.length - a.length || a.localeCompare(b))
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Latin/Cyrillic names need a word boundary; Hangul/kana names take particles directly. */
function nameRe(name: string): RegExp {
  const body = escapeRe(name).replace(/\s+/g, '\\s+')
  // Only letters of the same script break a name: "Alex Sampleton에게" still matches.
  const script = (ch: string) => (/\p{sc=Latin}/u.test(ch) ? 'Latin' : /\p{sc=Cyrillic}/u.test(ch) ? 'Cyrillic' : '')
  const first = script(name[0]!)
  const last = script(name[name.length - 1]!)
  const before = first ? String.raw`(?<![\p{sc=${first}}\p{N}])` : ''
  const after = last ? String.raw`(?![\p{sc=${last}}\p{N}])` : ''
  return new RegExp(`${before}${body}${after}`, 'gu')
}

/**
 * Swap each listed name in `body` for a `⟦n⟧` placeholder, numbering from
 * `first` so the ids follow any placeholders already in the text.
 */
export function protectNames(
  body: string,
  names: readonly string[],
  first = 0,
): { body: string; kept: string[] } {
  const kept: string[] = []
  let out = body
  for (const name of names) {
    out = out.replace(nameRe(name), (m) => {
      kept.push(m)
      return `⟦${first + kept.length - 1}⟧`
    })
  }
  return { body: out, kept }
}

import assert from 'node:assert/strict'
import test from 'node:test'
import type { SourceBlock } from '../src/document-extract.ts'
import type { LangPair } from '../src/langs.ts'
import {
  checkSegment,
  countBySeverity,
  numberValue,
  parseGlossary,
  parsePatterns,
  qaFindings,
  type QaOptions,
} from '../src/qa-checks.ts'

const opts = (source: LangPair['source'], target: LangPair['target'], extra: Partial<QaOptions> = {}): QaOptions => ({
  pair: { source, target },
  ...extra,
})
const kinds = (src: string, tgt: string, o: QaOptions) => checkSegment(src, tgt, o).map((f) => `${f.severity}:${f.kind}`)

// --- glossary -------------------------------------------------------------

test('glossary: missing required term is an error located in the source', () => {
  const { terms } = parseGlossary('force majeure = 불가항력')
  const [f] = checkSegment('In case of Force Majeure, notify.', '천재지변의 경우 통지한다.', opts('en', 'kr', { glossary: terms }))
  assert.equal(f.kind, 'glossary')
  assert.equal(f.severity, 'error')
  assert.equal(f.side, 'source')
  assert.deepEqual([f.start, f.end], [11, 24])
  assert.match(f.message, /"force majeure" should be translated as "불가항력"/)
})

test('glossary: forbidden rendering is an error located in the target', () => {
  const { terms } = parseGlossary('good faith = 신의성실 | avoid: 선의')
  const out = checkSegment('in good faith', '선의로 행위한다', opts('en', 'kr', { glossary: terms }))
  assert.deepEqual(out.map((f) => [f.side, f.start, f.end]), [['source', 3, 13], ['target', 0, 2]])
  assert.match(out[1].message, /"선의" is a forbidden rendering of "good faith"/)
})

test('glossary: satisfied term yields nothing', () => {
  const { terms } = parseGlossary('договор => contract\nсторона → party')
  assert.deepEqual(kinds('Стороны подписали договор.', 'The parties signed the contract.', opts('ru', 'en', { glossary: terms })), [
    'error:glossary',
  ])
  assert.deepEqual(kinds('Стороны подписали договор.', 'The party signed the contract.', opts('ru', 'en', { glossary: terms })), [])
})

test('parseGlossary accepts =, =>, →, tab and avoid-only; reports bad lines', () => {
  const r = parseGlossary('# comment\na = b\nc => d\ne → f\ng\th\ni = | avoid: x, y\nnonsense\n = z')
  assert.deepEqual(r.terms, [
    { source: 'a', target: 'b' },
    { source: 'c', target: 'd' },
    { source: 'e', target: 'f' },
    { source: 'g', target: 'h' },
    { source: 'i', target: '', avoid: ['x', 'y'] },
  ])
  assert.deepEqual(r.errors.map((e) => e.line), [7, 8])
})

// --- numbers, dates, times ---------------------------------------------------

test('numbers: changed value is an error at the target position', () => {
  const [f] = checkSegment('Payment is due within 30 days.', '대금은 31일 이내에 지급한다.', opts('en', 'kr'))
  assert.equal(f.kind, 'number')
  assert.equal(f.severity, 'error')
  assert.deepEqual([f.side, f.start, f.end], ['target', 4, 6])
  assert.equal(f.message, 'Number changed: "30" became "31"')
})

test('numbers: missing value is an error at the source position', () => {
  const [f] = checkSegment('Pay 500 within 30 days.', '30일 이내에 지급한다.', opts('en', 'kr'))
  assert.deepEqual([f.severity, f.kind, f.side, f.start, f.end], ['error', 'number', 'source', 4, 7])
  assert.equal(f.message, 'Number missing: "500"')
})

test('numbers: extra value is a warning', () => {
  assert.deepEqual(kinds('Pay within days.', '7일 이내에 지급한다.', opts('en', 'kr')), ['warning:number'])
})

test('numbers: separators, decimal comma, CJK units and spelled numbers are equivalent', () => {
  assert.deepEqual(kinds('Сумма 1 000,5 руб.', 'Amount 1,000.5 RUB.', opts('ru', 'en')), [])
  assert.deepEqual(kinds('제3조 계약금은 1억 2천만 원으로 한다.', 'Article 3: the deposit is KRW 120,000,000.', opts('kr', 'en')), [])
  assert.deepEqual(kinds('3万5000円を支払う', 'Pay 35,000 yen', opts('jp', 'en')), [])
  assert.deepEqual(kinds('Revenue of 1.5 million', '매출 150만', opts('en', 'kr')), [])
  assert.deepEqual(kinds('Within 3 days', '三日以内', opts('en', 'jp')), [])
  assert.deepEqual(kinds('３０日以内', 'within 30 days', opts('jp', 'en')), [])
  assert.deepEqual(kinds('3시간 동안', 'for 3 hours', opts('kr', 'en')), [])
})

test('numberValue normalizes per language and keeps section refs literal', () => {
  assert.equal(numberValue('1,250.50', 'en'), '1250.5')
  assert.equal(numberValue('1.250,50', 'en'), '1250.5')
  assert.equal(numberValue('2,5', 'ru'), '2.5')
  assert.equal(numberValue('1,500', 'ru'), '1.5')
  assert.equal(numberValue('1,500', 'en'), '1500')
  assert.equal(numberValue('1 000', 'ru'), '1000')
  assert.equal(numberValue('3.2.1', 'en'), '3.2.1')
})

test('dates: formats compare by value across languages', () => {
  assert.deepEqual(kinds('Effective 2026-10-26.', '2026년 10월 26일부터 시행한다.', opts('en', 'kr')), [])
  assert.deepEqual(kinds('Effective October 26, 2026.', '2026年10月26日発効', opts('en', 'jp')), [])
  assert.deepEqual(kinds('Срок 26.10.2026', 'Deadline 10/26/2026', opts('ru', 'en')), [])
  assert.deepEqual(kinds('до 26 октября 2026 г.', 'by 26 October 2026', opts('ru', 'en')), [])
})

test('dates: a changed date is an error', () => {
  const [f] = checkSegment('Effective 2026-10-26.', '2026년 10월 27일부터 시행한다.', opts('en', 'kr'))
  assert.deepEqual([f.severity, f.kind, f.side], ['error', 'date', 'target'])
  assert.equal(f.message, 'Date changed: "2026-10-26" became "2026년 10월 27일"')
})

test('clock times: 5 p.m. equals 오후 5시 and 17:00; 6 p.m. does not', () => {
  assert.deepEqual(kinds('Meet at 5 p.m.', '오후 5시에 만난다.', opts('en', 'kr')), [])
  assert.deepEqual(kinds('Meet at 5 p.m.', 'Встреча в 17:00.', opts('en', 'ru')), [])
  assert.deepEqual(kinds('Meet at 5 p.m.', '午後6時に会う', opts('en', 'jp')), ['error:number'])
})

// --- URLs, emails, patterns -------------------------------------------------

test('URLs and emails: missing or changed is an error', () => {
  const out = checkSegment('See https://example.com/terms. or mail legal@example.com', '자세한 내용은 https://example.com/term 참조', opts('en', 'kr'))
  assert.deepEqual(out.map((f) => `${f.severity}:${f.kind}:${f.side}:${f.start}-${f.end}`), [
    'error:url:target:8-32',
    'error:email:source:39-56',
  ])
  assert.deepEqual(kinds('See www.example.com/a.', '참조: https://example.com/a/', opts('en', 'kr')), [])
})

test('user patterns: source matches must reappear in the target', () => {
  const { patterns, errors } = parsePatterns('[A-Z]{2}-\\d{4}\n/ref\\.\\s*\\d+/i\n(unclosed\n.*')
  assert.equal(patterns.length, 2)
  assert.deepEqual(errors.map((e) => e.line), [3, 4])
  const out = checkSegment('Ticket AB-1234, Ref. 9', '티켓 AB-1243, Ref. 9', opts('en', 'kr', { patterns }))
  // The pattern finding is what we assert here.
  const pat = out.filter((f) => f.kind === 'pattern')
  assert.equal(pat.length, 1)
  assert.equal(pat[0].severity, 'error')
  assert.equal(pat[0].message, 'Pattern /[A-Z]{2}-\\d{4}/ changed: "AB-1234" became "AB-1243"')
  assert.deepEqual([pat[0].side, pat[0].start, pat[0].end], ['target', 3, 10])
})

// --- brackets and quotes ------------------------------------------------------

test('brackets and quotes: unbalanced target is a warning at the stray mark', () => {
  const out = checkSegment('The (Seller) shall deliver “goods”.', '“매도인(Seller 는 인도한다.', opts('en', 'kr'))
  assert.deepEqual(out.map((f) => `${f.severity}:${f.kind}:${f.start}`), ['warning:bracket:4', 'warning:quote:0'])
  assert.deepEqual(kinds('The "Seller" shall', 'Le "Vendeur shall', opts('en', 'en')), ['warning:quote'])
})

test('brackets and quotes: full-width and CJK forms balance against Latin ones', () => {
  assert.deepEqual(kinds('The “Seller” (Party A)', '「売主」（甲）', opts('en', 'jp')), [])
  assert.deepEqual(kinds('a) first item', 'a）最初の項目', opts('en', 'jp')), [])
  assert.deepEqual(kinds('Термин «Продавец»', 'The term “Seller”', opts('ru', 'en')), [])
})

test('brackets: source imbalance carried over is not flagged', () => {
  assert.deepEqual(kinds('continued from above)', '위에서 계속)', opts('en', 'kr')), [])
})

// --- whitespace and doubled words ---------------------------------------------

test('whitespace: leading/trailing differences and double spaces are info', () => {
  const out = checkSegment('The seller shall deliver.', '  The seller  shall deliver. ', opts('en', 'en'))
  assert.deepEqual(out.map((f) => `${f.severity}:${f.kind}:${f.start}-${f.end}`), [
    'info:whitespace:0-2',
    'info:whitespace:28-29',
    'info:double-space:12-14',
  ])
  assert.deepEqual(kinds('  indented', 'indented', opts('en', 'en')), ['info:whitespace'])
  assert.deepEqual(kinds('Two  spaces', 'Два  пробела', opts('en', 'ru')), [])
})

test('doubled words: flagged in the target, allowed doubles and source doubles skipped', () => {
  const out = checkSegment('The seller shall deliver.', 'The the seller shall deliver.', opts('en', 'en'))
  assert.deepEqual(out.map((f) => `${f.severity}:${f.kind}:${f.start}-${f.end}`), ['warning:doubled-word:0-7'])
  assert.equal(out[0].message, 'Doubled word "The"')
  assert.deepEqual(kinds('그는 말했다', 'He said that that was fine.', opts('kr', 'en')), [])
  assert.deepEqual(kinds('Продавец обязан', 'Продавец обязан обязан поставить', opts('ru', 'ru')), ['warning:doubled-word'])
  assert.deepEqual(kinds('Bora Bora is far.', 'Bora Bora는 멀다.', opts('en', 'kr')), [])
})

// --- document level ---------------------------------------------------------

test('qaFindings locates paragraphs and table cells and skips empty rows', () => {
  const source: SourceBlock[] = [
    { kind: 'paragraph', text: 'Pay 30 days.' },
    { kind: 'paragraph', text: 'Untranslated' },
    { kind: 'table', rows: [['Item', 'Price'], ['Pen', '$5']] },
  ]
  const draft: SourceBlock[] = [
    { kind: 'paragraph', text: '31일 지급.' },
    { kind: 'paragraph', text: '' },
    { kind: 'table', rows: [['품목', '가격'], ['펜', '$6']] },
  ]
  const out = qaFindings(source, draft, opts('en', 'kr'))
  assert.deepEqual(out.map((f) => f.location), [
    { blockIndex: 0, side: 'target', start: 0, end: 2 },
    { blockIndex: 2, cell: { row: 1, col: 1 }, side: 'target', start: 1, end: 2 },
  ])
  assert.deepEqual(countBySeverity(out), { error: 2, warning: 0, info: 0 })
})

test('qaFindings with a cache returns the same findings and reuses unchanged rows', () => {
  const source: SourceBlock[] = [{ kind: 'paragraph', text: 'Pay 30 days.' }, { kind: 'paragraph', text: 'Pay 40 days.' }]
  const draft: SourceBlock[] = [{ kind: 'paragraph', text: '31일 지급.' }, { kind: 'paragraph', text: '40일 지급.' }]
  const o = opts('en', 'kr')
  const cache = new Map()
  assert.deepEqual(qaFindings(source, draft, o, cache), qaFindings(source, draft, o))
  assert.equal(cache.size, 2)
  const edited: SourceBlock[] = [{ kind: 'paragraph', text: '30일 지급.' }, draft[1]]
  assert.deepEqual(qaFindings(source, edited, o, cache), [])
  assert.equal(cache.size, 3)
})

// --- QA r2 regressions ---------------------------------------------------------

test('numbers: identical text is never flagged, whatever the target convention', () => {
  // Root cause: Russian reads "1,000" as a decimal (1.0) while English reads 1000,
  // so an untouched cell compared unequal and was reported as changed to itself.
  assert.deepEqual(kinds('1,000', '1,000', opts('en', 'ru')), [])
  assert.deepEqual(kinds('Price 1,000', 'Цена 1,000', opts('en', 'ru')), [])
  assert.deepEqual(kinds('1.000', '1.000', opts('en', 'ru')), [])
  assert.deepEqual(kinds('Price 1,000', 'Цена 1.000', opts('en', 'ru')), [])
  assert.deepEqual(kinds('Цена 1,000', 'Price 1,000', opts('ru', 'en')), [])
  for (const lang of ['en', 'ru', 'kr', 'jp'] as const) {
    for (const s of ['1,000', '1.000', '12,345.67', '1 000,50', '3.2.1', '2,5']) {
      assert.deepEqual(kinds(s, s, opts('en', lang)), [], `${s} → ${lang}`)
    }
  }
  // A real change is still caught.
  assert.deepEqual(kinds('Price 1,000', 'Цена 1,500', opts('en', 'ru')), ['error:number'])
})

test('patterns: a number inside a kept pattern is reported once, by the pattern check', () => {
  const { patterns } = parsePatterns('[A-Z]{2}-\\d{4}')
  const k = (s: string, t: string) => checkSegment(s, t, opts('en', 'kr', { patterns })).map((f) => `${f.severity}:${f.kind} ${f.message}`)
  assert.deepEqual(k('Ticket AB-1234', '티켓 AB-1243'), ['error:pattern Pattern /[A-Z]{2}-\\d{4}/ changed: "AB-1234" became "AB-1243"'])
  assert.deepEqual(k('Ticket AB-1234', '티켓 AB 1234'), ['error:pattern Pattern /[A-Z]{2}-\\d{4}/ missing: "AB-1234"'])
  assert.deepEqual(k('Ticket AB 1234', '티켓 AB-1234'), ['warning:pattern Pattern /[A-Z]{2}-\\d{4}/ not in source: "AB-1234"'])
  assert.deepEqual(k('Ticket AB-1234 in 30 days', '30일 내 티켓 AB-1234'), [])
  // Numbers outside the pattern are still checked.
  assert.deepEqual(k('Ticket AB-1234 in 30 days', '31일 내 티켓 AB-1234'), ['error:number Number changed: "30" became "31"'])
})

test('doubled words: Korean reduplication and Russian "что что-то" are not flagged', () => {
  for (const t of ['하나 하나 확인한다', '가끔 가끔 들른다', '조금 조금 나아졌다', '천천히 천천히 읽는다']) {
    assert.deepEqual(kinds('Check each one.', t, opts('en', 'kr')), [], t)
  }
  assert.deepEqual(kinds('He said something.', 'Он сказал, что что-то случилось.', opts('en', 'ru')), [])
  assert.deepEqual(kinds('It is fine.', "It it's fine.", opts('en', 'en')), [])
  // Real slips are still caught.
  assert.deepEqual(kinds('Request or demand', '요청하거나 요청하거나 요구', opts('en', 'kr')), ['warning:doubled-word'])
  assert.deepEqual(kinds('He said that.', 'Он сказал, что что случилось.', opts('en', 'ru')), ['warning:doubled-word'])
})

// --- QA r2 regressions --------------------------------------------------------

const has = (src: string, tgt: string, o: QaOptions, kind: string) => kinds(src, tgt, o).includes(kind)
const gloss = (text: string) => parseGlossary(text).terms

test('numbers: each side is read in its own locale, so a 1000x change is caught', () => {
  const cases: [string, string, LangPair['source'], LangPair['target']][] = [
    ['1,000 shares', '1주', 'en', 'kr'],
    ['$2,500', '2.5달러', 'en', 'kr'],
    ['2.500', '2,500', 'en', 'kr'],
    ['1,000', '1 акция', 'en', 'ru'],
    ['1,500', '1,5', 'en', 'ru'],
    ['2,5%', '2,500%', 'ru', 'en'],
  ]
  for (const [src, tgt, s, t] of cases) assert.ok(has(src, tgt, opts(s, t), 'error:number'), `${src} -> ${tgt}`)
  // Unchanged text stays clean.
  assert.deepEqual(kinds('Цена 1,000 руб.', 'Цена 1,000 руб.', opts('ru', 'ru')), [])
  assert.deepEqual(kinds('1,000 shares', '1,000주', opts('en', 'kr')), [])
  assert.deepEqual(kinds('1,500', '1 500', opts('en', 'ru')), [])
})

test('numbers: article, paragraph and item references match across KO and EN forms', () => {
  for (const src of ['Article 8(3)', 'Article 8, paragraph 3', 'paragraph 3 of Article 8']) {
    for (const tgt of ['제8조 3항', '제8조 제3항']) assert.deepEqual(kinds(`See ${src}.`, `${tgt} 참조.`, opts('en', 'kr')), [], `${src} -> ${tgt}`)
  }
  assert.deepEqual(kinds('See Article 8(3)(ii).', '제8조 3항 2호 참조.', opts('en', 'kr')), [])
  assert.deepEqual(kinds('See Article 8, paragraph 3, item 2.', '제8조 제3항 제2호 참조.', opts('en', 'kr')), [])
  assert.deepEqual(kinds('제8조 제3항 제2호 참조.', 'See Article 8(3)(2).', opts('kr', 'en')), [])
  assert.deepEqual(
    kinds('1.6. 비밀 정보란 제8조 3항에서 정의하는 바에 따릅니다.', '1.6. The term "Confidential Information" is defined in Article 8, paragraph 3.', opts('kr', 'en')),
    [],
  )
  // A changed reference is still an error.
  assert.ok(has('See Article 8(3).', '제8조 4항 참조.', opts('en', 'kr'), 'error:number'))
  assert.ok(has('See Section 8.30.', '제8.3조 참조.', opts('en', 'kr'), 'error:number'))
  assert.deepEqual(kinds('See Article iv.', '제4조 참조.', opts('en', 'kr')), [])
})

test('glossary: Russian -ия/-ие nouns accept the exact term and its case forms', () => {
  const terms = gloss('confidential information = конфиденциальная информация\ncompany = компания\nterritory = территория\nterms = условие')
  const o = opts('en', 'ru', { glossary: terms })
  for (const t of ['конфиденциальная информация', 'конфиденциальной информации', 'конфиденциальную информацию', 'конфиденциальной информацией']) {
    assert.deepEqual(kinds('The confidential information.', `${t}.`, o), [], t)
  }
  for (const t of ['компания', 'компании', 'компанию', 'компанией', 'компаниям']) assert.deepEqual(kinds('The company.', `${t}.`, o), [], t)
  for (const t of ['территория', 'территории', 'территорию', 'территорией']) assert.deepEqual(kinds('The territory.', `${t}.`, o), [], t)
  for (const t of ['условие', 'условия', 'условию', 'условием']) assert.deepEqual(kinds('The terms.', `${t}.`, o), [], t)
  assert.ok(has('The company.', 'фирма.', o, 'error:glossary'))
})

test('glossary: hyphen variants, a closed-up spelling, the adjective of a hyphenated term, crossing terms', () => {
  const fm = opts('en', 'ru', { glossary: gloss('force majeure = форс-мажор') })
  assert.ok(has('In case of force–majeure.', 'В случае непреодолимой силы.', fm, 'error:glossary'))
  for (const t of ['форс–мажор', 'форс-мажорных обстоятельств', 'форс-мажорные обстоятельства']) {
    assert.deepEqual(kinds('In case of force majeure.', `В случае: ${t}.`, fm), [], t)
  }
  const em = opts('en', 'kr', { glossary: gloss('e-mail = 이메일') })
  assert.ok(has('Send an email.', '메일을 보낸다.', em, 'error:glossary'))
  assert.deepEqual(kinds('Send an email.', '이메일을 보낸다.', em), [])
  const crossing = opts('en', 'kr', { glossary: gloss('service level = 서비스 수준\nlevel agreement = 수준 합의') })
  assert.deepEqual(kinds('The service level agreement.', '서비스 수준 계약.', crossing), [])
})

test('doubled words: Korean doubles with a particle and a repeated particle are caught; mimetic words are not', () => {
  for (const t of ['계약 계약을 해지한다', '계약의 의 조항', '계약을 을 해지한다', '계약의\n의 조항', '곳곳 곳곳에 있다']) {
    assert.ok(has('Terminate the contract.', t, opts('en', 'kr'), 'warning:doubled-word'), t)
  }
  for (const t of ['차곡 차곡 쌓는다', '집집 집집마다', '두고 두고 본다']) assert.deepEqual(kinds('Stack them.', t, opts('en', 'kr')), [], t)
})

test('numbers: a third party is not a stray 3, but a dropped 3 next to it is caught', () => {
  assert.ok(has('Notify the third party within 3 days.', '제3자에게 통지한다.', opts('en', 'kr'), 'error:number'))
  assert.deepEqual(kinds('Notify the 3rd party.', '제3자에게 통지한다.', opts('en', 'kr')), [])
  assert.deepEqual(kinds('Notify the third party.', '제3자에게 통지한다.', opts('en', 'kr')), [])
})

test('numbers: spelled compounds, month-year dates, Russian multipliers, English digit runs', () => {
  assert.deepEqual(kinds('the twenty-first day', '제21일', opts('en', 'kr')), [])
  assert.deepEqual(kinds('2019년 12월부터', 'from December 2019', opts('kr', 'en')), [])
  assert.ok(has('2019년 12월부터', 'from November 2019', opts('kr', 'en'), 'error:date'))
  assert.deepEqual(kinds('$1.5 million', '1,5 миллиона долларов', opts('en', 'ru')), [])
  assert.ok(has('$1.5 million', '2,5 миллиона долларов', opts('en', 'ru'), 'error:number'))
  assert.deepEqual(kinds('within 3 100-day periods', '100일 기간 3회 이내', opts('en', 'kr')), [])
  // A dropped digit is reported even when a spelled "one" elsewhere is kept.
  assert.ok(has('pay 1 dollar to one of the parties', '당사자 중 하나에게 달러를 지급', opts('en', 'kr'), 'error:number'))
})

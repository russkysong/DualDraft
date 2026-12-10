import assert from 'node:assert/strict'
import test from 'node:test'
import { findNames, protectNames } from '../../src/name-guard.ts'
import { restoreRedactionLabels, translateParagraphs } from '../../src/engine.ts'

const has = (names: string[], ...want: string[]) => {
  for (const w of want) assert.ok(names.includes(w), `expected "${w}" in ${JSON.stringify(names)}`)
}
const lacks = (names: string[], ...bad: string[]) => {
  for (const b of bad) assert.ok(!names.some((n) => n.includes(b)), `did not expect "${b}" in ${JSON.stringify(names)}`)
}

test('English: party definitions, company forms, titles and labels', () => {
  const names = findNames(
    [
      'This Service Agreement ("Agreement") is made between Alex Sampleton, residing at 1 Example Road, and Acme Widgets Ltd. ("Company").',
      'Smith & Jones LLP acts for Mr. Doe.',
      'Name: John Q Sample',
      'The Confidential Information ("Information") remains with the Disclosing Party.',
      'Software License Agreement ("Agreement")',
    ],
    'en',
  )
  has(names, 'Alex Sampleton', 'Acme Widgets Ltd.', 'Smith & Jones LLP', 'Doe', 'John Q Sample')
  lacks(names, 'Agreement', 'Confidential', 'Disclosing', 'Software', 'Service')
})

test('Korean: company forms, party definitions, titles, Latin names', () => {
  const names = findNames(
    [
      '주식회사 에이비씨(이하 "갑"이라 한다)와 홍길동(이하 "을"이라 한다)은 다음과 같이 계약을 체결한다.',
      '본 계약(이하 "계약"이라 한다)의 목적은 다음과 같다.',
      '대표이사 김철수',
      '갑은 Alex Sampleton에게 대금을 지급한다.',
    ],
    'kr',
  )
  has(names, '주식회사 에이비씨', '홍길동', '김철수', 'Alex Sampleton')
  lacks(names, '계약', '대금')
})

test('Japanese: company forms, katakana names, titles', () => {
  const names = findNames(
    [
      'テスト商事株式会社（以下「甲」という）とジェーン・テストパーソン（以下「乙」という）は、次のとおり契約を締結する。',
      '代表取締役 山田太郎',
      '鈴木一郎様',
      '貴社様',
    ],
    'jp',
  )
  has(names, 'テスト商事株式会社', 'ジェーン・テストパーソン', '山田太郎', '鈴木一郎')
  lacks(names, '貴社')
})

test('Russian: company forms, full names, initials, party definitions', () => {
  const names = findNames(
    [
      'ООО «Ромашка», именуемое в дальнейшем «Исполнитель», и Иванов Иван Иванович, именуемый в дальнейшем «Заказчик», заключили настоящий Договор.',
      'Подпись: Петров П.П.',
      'Джейн Тестперсон (далее — «Клиент»)',
    ],
    'ru',
  )
  has(names, 'ООО «Ромашка»', 'Иванов Иван Иванович', 'Петров П.П.', 'Джейн Тестперсон')
  lacks(names, 'Договор', 'Исполнитель')
})

test('names repeated later in the document are kept too', () => {
  const doc = ['Alex Sampleton ("Client") hires the Contractor.', 'Payment is made to Alex Sampleton monthly.']
  const names = findNames(doc, 'en')
  const { body, kept } = protectNames(doc[1]!, names)
  assert.equal(body, 'Payment is made to ⟦0⟧ monthly.')
  assert.deepEqual(kept, ['Alex Sampleton'])
})

test('protect and restore round trip, numbering after existing placeholders', () => {
  const { body, kept } = protectNames('⟦0⟧ pays Alex Sampleton and Acme Widgets Ltd.', ['Acme Widgets Ltd.', 'Alex Sampleton'], 1)
  assert.equal(body, '⟦0⟧ pays ⟦2⟧ and ⟦1⟧')
  const restored = restoreRedactionLabels('⟦0⟧은 ⟦2⟧ 및 ⟦1⟧에게 지급한다', ['[Amount 1]', ...kept])
  assert.equal(restored, '[Amount 1]은 Alex Sampleton 및 Acme Widgets Ltd.에게 지급한다')
})

test('Latin names need word boundaries; Hangul names take particles', () => {
  assert.equal(protectNames('Alexa Sampletonian', ['Alex Sampleton']).body, 'Alexa Sampletonian')
  assert.equal(protectNames('홍길동은 지급한다', ['홍길동']).body, '⟦0⟧은 지급한다')
})

function mockProxy(seen: string[][], translate: (t: string) => string) {
  const prev = globalThis.fetch
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { texts: string[] }
    seen.push(body.texts)
    return new Response(JSON.stringify({ translations: body.texts.map(translate), engine: 'workers-ai' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  return () => {
    globalThis.fetch = prev
  }
}

test('translateParagraphs with keepNames: the name never reaches the proxy and comes back as written', async () => {
  const seen: string[][] = []
  const restore = mockProxy(seen, (t) =>
    t.replace('This Agreement is made between', '본 계약은').replace('and the Company.', '및 회사 사이에 체결된다.'),
  )
  try {
    const src = ['This Agreement is made between Alex Sampleton ("Client") and the Company.', 'Alex Sampleton']
    const out = await translateParagraphs(src, { pair: { source: 'en', target: 'kr' }, keepNames: true })
    const sent = seen.flat().join('\n')
    assert.ok(!sent.includes('Alex'), `name reached the proxy: ${sent}`)
    assert.ok(sent.includes('⟦0⟧'))
    assert.ok(out[0]!.includes('Alex Sampleton'), out[0])
    // A row that is only a name needs no engine call and stays as written.
    assert.equal(out[1], 'Alex Sampleton')
    assert.equal(seen.flat().length, 1)
  } finally {
    restore()
  }
})

test('translateParagraphs without keepNames sends the name as before', async () => {
  const seen: string[][] = []
  const restore = mockProxy(seen, (t) => t)
  try {
    await translateParagraphs(['Alex Sampleton ("Client") signs.'], { pair: { source: 'en', target: 'kr' } })
    assert.ok(seen.flat()[0]!.includes('Alex Sampleton'))
  } finally {
    restore()
  }
})

test('a Latin name followed directly by a Korean particle is still kept', () => {
  assert.equal(protectNames('Alex Sampleton에게 지급한다', ['Alex Sampleton']).body, '⟦0⟧에게 지급한다')
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { detectLang } from '../../src/langs.ts'

test('short Korean and English samples still detect', () => {
  assert.equal(detectLang('김민석 국무총리는 광주 양림교회에서 부활절 예배에 참석했다.'), 'kr')
  assert.equal(detectLang('The parties agree that Confidential Information shall not be disclosed.'), 'en')
})

test('Korean paper with an English title and abstract still detects as Korean', () => {
  const abstract = 'Literary Text Mining with Transformer Models. '.repeat(40)
  const body = '본 연구는 문학 텍스트를 활용한 기계학습 방법론을 제안한다. '.repeat(150)
  const sample = `${abstract}\n\n${body}`
  assert.ok(sample.length > 2048, 'fixture must exceed the old 2k window')
  assert.equal(detectLang(sample), 'kr')
})

test('English contract with scattered Korean names stays English', () => {
  const body = 'The Employee shall perform the duties of Interpreter. '.repeat(80)
  const sample = `김민석 ${body}`
  assert.equal(detectLang(sample), 'en')
})

test('digits and punctuation alone are not a language', () => {
  assert.equal(detectLang('12345 67890 — 2026.09.09'), null)
})

test('Korean clause with English defined terms still detects as Korean', () => {
  const sample =
    '본 비밀유지계약은 Disclosing Party인 Aurora Holdings와 Receiving Party인 Northbridge 간에 체결된다. 수신 당사자는 Confidential Information을 제3자에게 공개하여서는 아니 된다.'
  const hangul = (sample.match(/[가-힣]/g) ?? []).length
  const latin = (sample.match(/[A-Za-z]/g) ?? []).length
  assert.ok(latin > hangul, 'fixture must be the letter-count trap')
  assert.equal(detectLang(sample), 'kr')
})

test('Latin-majority bilingual flyer stays English', () => {
  const sample = `${'Fried chicken crispy style with cheese and cola. '.repeat(15)}후라이드치킨 콜라 세트`
  assert.equal(detectLang(sample), 'en')
})

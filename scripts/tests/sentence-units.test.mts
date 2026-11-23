import assert from 'node:assert/strict'
import test from 'node:test'
import { splitSentenceUnits } from '../../functions/api/translate.ts'

test('legal English keeps abbreviations, decimals and clause numbers whole', () => {
  assert.deepEqual(
    splitSentenceUnits('Fees rise 2.5% per year, e.g., for U.S. sales. 2.2.1 The Company pays KI, Inc. monthly. See No. 272150.'),
    ['Fees rise 2.5% per year, e.g., for U.S. sales.', '2.2.1 The Company pays KI, Inc. monthly.', 'See No. 272150.'],
  )
  assert.deepEqual(splitSentenceUnits('14. FORCE MAJEURE Neither party is liable. Notices go by 5:00 p.m. on Friday.'), [
    '14. FORCE MAJEURE Neither party is liable.',
    'Notices go by 5:00 p.m. on Friday.',
  ])
})

test('Russian keeps reference abbreviations with what follows', () => {
  assert.deepEqual(splitSentenceUnits('Статья 5. Стороны согласились. См. ст. 7 Закона. Применяется п. 3 договора.'), [
    'Статья 5.',
    'Стороны согласились.',
    'См. ст. 7 Закона.',
    'Применяется п. 3 договора.',
  ])
})

test('CJK stops split without a following space', () => {
  assert.deepEqual(splitSentenceUnits('本契約は有効である。当事者は合意した。'), ['本契約は有効である。', '当事者は合意した。'])
  assert.deepEqual(splitSentenceUnits('제1조 목적은 다음과 같다. 제2조 이 법은 2.5%를 적용한다.'), [
    '제1조 목적은 다음과 같다.',
    '제2조 이 법은 2.5%를 적용한다.',
  ])
})

test('a single sentence gives no units', () => {
  assert.deepEqual(splitSentenceUnits('One sentence only.'), [])
})

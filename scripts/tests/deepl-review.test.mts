import assert from 'node:assert/strict'
import test from 'node:test'
import { repairDeepLTerms } from '../../functions/lib/translation-review.ts'
import { reviewIssues } from '../../src/review-checks.ts'

const pair = { source: 'en', target: 'kr' } as const
function warnings(source: string, target: string) {
  return reviewIssues([{ kind: 'paragraph', text: source }], [{ kind: 'paragraph', text: target }], pair)
}

const cases = [
  ['logical condition', 'Use costs for County-owned and County-maintained facilities.', '카운티가 소유하거나 관리하는 시설의 비용을 사용한다.', '카운티가 소유하고 관리하는 시설의 비용을 사용한다.'],
  ['deadline', 'Payment continues for more than twenty (20) days.', '20일 이상 지속됩니다.', '20일을 초과하여 지속됩니다.'],
  ['following month', 'The January decision takes effect on the following July 1.', '다음 해 7월 1일부터 적용됩니다.', '이어서 오는 7월 1일부터 적용됩니다.'],
  ['total', 'The two fees are $10 and $20, for a total of $30.', '수수료는 $10 및 $20이며 각각 총 $30입니다.', '수수료는 $10 및 $20이며 합계는 $30입니다.'],
  ['conditions', 'The County may impose any reasonable conditions, including, but not limited to, approval of plans.', '카운티는 승인을 조건으로 도면 승인을 요구합니다.', '카운티는 도면 승인을 포함하되 이에 한정되지 않는 합리적인 조건을 부과할 수 있습니다.'],
  ['contacts', 'Contact office@example.test or 240-777-0311.', '사무실에 연락하세요.', 'office@example.test 또는 240-777-0311로 연락하세요.'],
] as const

for (const [name, source, bad, good] of cases) {
  test(`review flags ${name} risk and clears after correction`, () => {
    assert.ok(warnings(source, bad).some(w => w.kind === 'meaning'), name)
    assert.equal(warnings(source, good).filter(w => w.kind === 'meaning').length, 0)
  })
}

test('ordinary Korean disjunction does not flag an unrelated English and', () => {
  assert.equal(warnings('A buyer and seller may agree.', '매수인과 매도인은 합의하거나 협의할 수 있습니다.').filter(w => w.kind === 'meaning').length, 0)
})

test('matching deadline and a distinct inclusive deadline are not conflated', () => {
  assert.equal(warnings('More than 20 days for payment, at least 30 days for notice.', '지급은 20일 초과, 통지는 30일 이상입니다.').filter(w => w.kind === 'meaning').length, 0)
})

test('party repair does not collapse an explicit licensor and licensee', () => {
  const text = '라이선스 수여자는 라이선스 소지자에게 통지한다.'
  assert.equal(repairDeepLTerms(text, 'The Licensor notifies the Licensee.', 'en', 'kr'), text)
})
test('written and numeric money disagreements are flagged', () => {
  assert.ok(warnings('Pay one dollar and seventy-nine cents ($1.79).', '일백칠십구 달러 ($1.79)를 납부한다.').length)
  assert.equal(warnings('Pay one dollar and seventy-nine cents ($1.79).', '일 달러 칠십구 센트 ($1.79)를 납부한다.').length, 0)
})

test('party repair respects plural licensors and explicit license grantors', () => {
 const target = '라이선스 소지자는 라이선스 수여자에게 통지한다.'
 for (const source of ['The Licensee shall notify all Licensors.', 'The Licensee shall notify the license grantor.']) assert.equal(repairDeepLTerms(target, source, 'en', 'kr'), target)
})

test('recipient term normalization keeps Korean particles grammatical', () => {
  assert.equal(repairDeepLTerms('피면허인은 통지하고 피면허인을 보호한다. 피면허인으로 임명한다.', 'The Licensee shall notify the County.', 'en', 'kr'), '라이선스 취득자는 통지하고 라이선스 취득자를 보호한다. 라이선스 취득자로 임명한다.')
})

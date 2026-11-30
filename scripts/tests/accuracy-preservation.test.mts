import assert from 'node:assert/strict'
import test from 'node:test'
import { looksLikeCriticalFailure, looksLikeFloorFailure } from '../../functions/lib/mt-rules.ts'
import { translateParagraphs, setMtEngineRoute } from '../../src/engine.ts'
import { normalizeProtectedPlaceholders, translationFidelityFailures } from '../../functions/lib/translation-review.ts'
import { needsRules } from '../fixtures/private-parts.mts'

const cases = [
  ['final reference', 'The final reference is 904217.', '최종 참조가 있다.', '최종 참조는 904217이다.', 'en', 'kr'],
  ['reference digit boundary', 'The reference is 904217.', '참조는 1904217이다.', '참조는 904217이다.', 'en', 'kr'],
  ['literal ellipsis', 'Delivery ... subject to inspection.', '검사 조건부 인도.', '인도 ... 검사 조건부.', 'en', 'kr'],
  ['placeholder count', '⟦0⟧ sends a copy to ⟦1⟧.', '⟦0⟧은 사본을 보낸다.', '⟦0⟧은 ⟦1⟧에게 사본을 보낸다.', 'en', 'kr'],
  ['duplicated placeholder', '⟦0⟧ sends a copy.', '⟦0⟧은 ⟦0⟧에게 사본을 보낸다.', '⟦0⟧은 사본을 보낸다.', 'en', 'kr'],
  ['strict threshold', 'A fee applies after more than 18 days.', '18일 이상이면 수수료가 적용된다.', '18일을 초과하면 수수료가 적용된다.', 'en', 'kr'],
  ['reverse strict threshold', '23일을 초과하면 수수료가 적용된다.', 'A fee applies after at least 23 days.', 'A fee applies after more than 23 days.', 'kr', 'en'],
  ['deadline hidden by placeholder id', '⟦0⟧ must pay ⟦1⟧ within 1 day.', '⟦0⟧은 ⟦1⟧에게 지급해야 한다.', '⟦0⟧은 ⟦1⟧에게 1일 이내에 지급해야 한다.', 'en', 'kr'],
  ['strict within flip alongside another inclusive boundary', 'A late fee applies only after more than 23 days of delay. Exactly 23 days is excluded. Notice must be sent at least 17 days before renewal.', '연체료는 지연 후 23일 이내에만 적용된다. 정확히 23일은 제외된다. 갱신 최소 17일 전에 통지해야 한다.', '연체료는 지연 23일 초과 시에만 적용된다. 정확히 23일은 제외된다. 갱신 최소 17일 전에 통지해야 한다.', 'en', 'kr'],
  ['permission sentence omission', '다툼이 있는 부분의 지급은 해결될 때까지 보류할 수 있다.', 'The disputed amount must be paid.', 'Payment of the disputed portion may be withheld until resolution.', 'kr', 'en'],
  ['per-unit rate still needs its unit', '지체 시 1일당 계약금액의 0.1%를 지급한다.', 'Upon delay, 0.1% of the contract amount shall be paid.', 'Upon delay, 0.1% of the contract amount shall be paid per day.', 'kr', 'en'],
  ['interest charge type', '연체 금액에는 연 7.5%의 이자가 발생한다.', 'A late fee of 7.5% per annum applies to overdue amounts.', 'Overdue amounts bear interest at 7.5% per annum.', 'kr', 'en'],
  ['invented invoice payment duty', '지급이 18일을 초과하여 지연된 경우에만 연체료가 부과되며 정확히 18일은 제외된다.', 'Payment shall be made within 18 days from receipt of the invoice. A late fee applies only after more than 18 days of delay; exactly 18 days is excluded.', 'A late fee applies only after more than 18 days of delay; exactly 18 days is excluded.', 'kr', 'en'],
  ['renewal anchor omission', 'Send notice at least 17 days before renewal.', '최소 17일 전에 통지한다.', '갱신 최소 17일 전에 통지한다.', 'en', 'kr'],
  ['resolution endpoint omission', 'The buyer may withhold disputed payment until resolution.', '구매자는 다툼이 있는 금액의 지급을 보류할 수 있다.', '구매자는 분쟁이 해결될 때까지 다툼이 있는 금액의 지급을 보류할 수 있다.', 'en', 'kr'],
  ['annual interest qualifier omission', 'The balance bears interest at 4.5% per year.', '잔액에는 4.5%의 이자가 발생한다.', '잔액에는 연 4.5%의 이자가 발생한다.', 'en', 'kr'],
  ['prior consent', 'Do not disclose without prior written consent.', '서면 동의 없이 공개하지 마십시오.', '사전 서면 동의 없이 공개하지 마십시오.', 'en', 'kr'],
  ['undisputed terminology', 'Pay all undisputed invoices.', '모든 불합리한 청구서를 지급한다.', '다툼이 없는 모든 청구서의 대금을 지급한다.', 'en', 'kr'],
  ['invoice trigger', 'Pay after receiving the invoice.', '영수증을 수령한 후 지급한다.', '청구서를 수령한 후 지급한다.', 'en', 'kr'],
  ['business day at operative deadline', 'Business Days exclude Sundays. Notify within 3 Business Days.', '영업일은 일요일을 제외한다. 3일 이내에 통지한다.', '영업일은 일요일을 제외한다. 3영업일 이내에 통지한다.', 'en', 'kr'],
  ['calendar day', '역일에는 모든 날이 포함된다. 10역일 후 갱신된다.', 'Non-business days include every day. Renewal follows 10 non-business days.', 'Calendar days include every day. Renewal follows 10 calendar days.', 'kr', 'en'],
  ['late fee consequence', '18일을 초과하면 연체료가 부과된다.', 'Default occurs after more than 18 days.', 'A late fee applies after more than 18 days.', 'kr', 'en'],
  ['invented airline', 'Delta must notify Maple.', '델타항공은 Maple에 통지해야 한다.', '델타는 메이플에 통지해야 한다.', 'en', 'kr'],
] as const

for (const [name,source,bad,good,from,to] of cases) {
  test(`critical and floor paths reject ${name} loss without rejecting its correction`, needsRules, () => {
    for (const guard of [looksLikeCriticalFailure,looksLikeFloorFailure]) {
      assert.equal(guard(bad,source,from,to),true,`${name}: bad output accepted`)
      assert.equal(guard(good,source,from,to),false,`${name}: corrected output rejected`)
    }
  })
}

test('valid spelled numbers, month names and currency grouping remain accepted', () => {
  for (const [source,target,from,to] of [
    ['5일 또는 10일 중 더 늦은 날이다.','It is the later of five or ten days.','kr','en'],
    ['2027년 3월 4일에 지급한다.','Pay on March 4, 2027.','kr','en'],
    ['금액은 15000000원이다.', 'Сумма составляет 15 000 000 вон.', 'kr', 'ru'],
    ['금액은 15000000원이다.', 'Сумма составляет 15 млн вон.', 'kr', 'ru'],
    ['A fee applies after more than 18 days. The notice period must be at least 18 days.', '18일 초과 시 수수료가 적용된다. 통지 기간은 최소 18일 이상이어야 한다.', 'en', 'kr'],
    ['Notice is due within 3 Business Days and payment within 10 Business Days.', '통지와 지급의 기한은 각각 3일과 10일이며, 모두 영업일 기준이다.', 'en', 'kr'],
    ['The consultant provides aeronautical engineering services.', '컨설턴트는 항공공학 서비스를 제공한다.', 'en', 'kr'],
    ['승인 후 20일째에 지급한다.', 'Pay on the twentieth day after approval.', 'kr', 'en'],
    ['승인 후 21일째에 지급한다.', 'Pay on the twenty-first day after approval.', 'kr', 'en'],
    ['Pay all undisputed invoices.', '이견이 없는 모든 청구서의 대금을 지급한다.', 'en', 'kr'],
    ['영업일 기준으로 승인 후 3영업일과 통지 후 10영업일 이내에 처리한다.', 'Handle within three days after approval and ten days after notice, both measured in business days.', 'kr', 'en'],
    ['Notice is due within 3 Calendar Days and payment within 10 Calendar Days.', '통지와 지급의 기한은 각각 3일과 10일이며, 모두 역일 기준이다.', 'en', 'kr'],
    ['회의는 다음 주까지 보류할 수 있다.', 'The meeting may be postponed until next week.', 'kr', 'en'],
    ['서류 제출은 보류할 수 없다.', 'Submission cannot be postponed.', 'kr', 'en'],
    ['Pay USD 25,000.','미화 25000달러를 지급한다.','en','kr'],
    ['지체 시 1일당 계약금액의 0.1%를 지체상금으로 지급한다.','Upon delay, liquidated damages of 0.1% of the contract amount per day shall be paid.','kr','en'],
    ['임대료는 1개월당 50만원이다.','Rent is KRW 500,000 a month.','kr','en'],
    ['Delta Airlines must send notice.','델타항공은 통지를 보내야 한다.','en','kr'],
    ['More than 20 days for payment; at least 30 days for notice.','지급은 20일 초과, 통지는 30일 이상이다.','en','kr'],
  ] as const) assert.equal(looksLikeCriticalFailure(target,source,from,to),false)
})

test('invalid protected labels are rejected before publication callbacks', async () => {
  const fetchBefore=globalThis.fetch
  const emitted:string[]=[]
  setMtEngineRoute('hosted')
  globalThis.fetch=async()=>new Response(JSON.stringify({translations:['The copy goes to Party B.'],engine:'workers-ai'}),{status:200})
  try {
    await assert.rejects(translateParagraphs(['[Person 1] sends a copy to [Person 2].'],{pair:{source:'kr',target:'en'},onItem:row=>emitted.push(row.translation)}),/preserv|fidelity/i)
    assert.deepEqual(emitted,[])
  } finally {globalThis.fetch=fetchBefore}
})

test('a failed fallback cannot publish untranslated source as a completed row', async () => {
  const before=globalThis.fetch
  globalThis.fetch=async(_url,init)=>{
    const body=JSON.parse(String(init?.body))
    return new Response(JSON.stringify({translations:body.texts,engine:'local',quality:{degraded:true,routes:{primary:0,secondary:0,floor:1}}}),{status:200})
  }
  try {await assert.rejects(translateParagraphs(['서명된 사본을 보내야 한다.'],{pair:{source:'kr',target:'en'}}),/preserv|fidelity/i)}
  finally {globalThis.fetch=before}
})

test('cosmetic placeholder brackets restore exact labels, but competing brackets stay ambiguous', async () => {
  const before=globalThis.fetch
  globalThis.fetch=async()=>new Response(JSON.stringify({translations:['[０] shall send a signed copy to [1] within seven days.'],engine:'local'}),{status:200})
  try {
    assert.deepEqual(await translateParagraphs(['(b) [Person 1]은 7일 이내에 서명된 사본을 [Person 2]에게 보내야 한다.'],{pair:{source:'kr',target:'en'}}),['(b) [Person 1] shall send a signed copy to [Person 2] within seven days.'])
    const source='⟦0⟧ refers to footnote [0].'
    assert.equal(normalizeProtectedPlaceholders('[0] refers to footnote [0].',source),'[0] refers to footnote [0].')
    assert.ok(translationFidelityFailures(source,'[0] refers to footnote [0].','en','kr').length)
  } finally {globalThis.fetch=before}
})

test('aggregate degradation allows a citation already written in the target language', async () => {
  const before=globalThis.fetch
  globalThis.fetch=async(_url,init)=>{
    const body=JSON.parse(String(init?.body))
    return new Response(JSON.stringify({translations:body.texts.map((text:string)=>text.includes('지급')?'Payment is required.':text),engine:'local',quality:{degraded:true,routes:{primary:1,secondary:0,floor:1}}}),{status:200})
  }
  try {
    assert.deepEqual(await translateParagraphs(['This clause remains in English.','지급 의무가 있다.'],{pair:{source:'kr',target:'en'}}),['This clause remains in English.','Payment is required.'])
  } finally {globalThis.fetch=before}
})

test('short degraded source echoes cannot publish unchanged', async () => {
  const before=globalThis.fetch
  globalThis.fetch=async(_url,init)=>new Response(JSON.stringify({translations:JSON.parse(String(init?.body)).texts,engine:'local',quality:{degraded:true,routes:{primary:0,secondary:0,floor:1}}}),{status:200})
  try {await assert.rejects(translateParagraphs(['검사가 끝났다.'],{pair:{source:'kr',target:'en'}}),/preserv|fidelity/i)}
  finally {globalThis.fetch=before}
})

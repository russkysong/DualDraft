// Regression fixture: the 169 rows of a real EN→KO run (machine-translation
// drafts as DualDraft produced them) of the Master Commercial Services Agreement
// filed as SEC Exhibit 10.51:
// https://www.sec.gov/Archives/edgar/data/764195/000149315221005171/ex10-51.htm
// QA r1 found most number findings on it to be false; this pins the corrected list.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { checkSegment } from '../src/qa-checks.ts'

const FIXTURE = new URL('./fixtures/sec-ex10-51-en-ko-rows.json', import.meta.url)
const HAS_RULES = existsSync(FIXTURE)
const rows: Array<{ source: string; draft: string }> = HAS_RULES
  ? JSON.parse(readFileSync(FIXTURE, 'utf8'))
  : []
const pair = { source: 'en', target: 'kr' } as const
const findings = rows.flatMap((r, i) =>
  checkSegment(r.source, r.draft, { pair }).map((f) => `#${i} ${f.severity}:${f.kind} ${f.message}`),
)
const rulesTest = (name: string, fn: () => void) =>
  test(name, { skip: HAS_RULES ? false : 'requires dualdraft-rules overlay (SEC fixtures)' }, fn)

rulesTest('contract fixture: no false number or date findings', () => {
  assert.equal(rows.length, 169)
  assert.deepEqual(
    findings.filter((f) => / (?:error|warning):(?:number|date|time) /.test(f)),
    [
      '#38 error:number Number missing: "1996"',
      '#69 error:number Number missing: "5.7"',
      '#85 error:number Number missing: "2.6"',
      '#114 error:number Number missing: "42"',
    ],
  )
})

rulesTest('contract fixture: the full finding list', () => {
  assert.deepEqual(findings, [
    '#25 info:double-space Double space',
    '#26 info:double-space Double space',
    '#38 error:number Number missing: "1996"',
    '#42 info:double-space Double space',
    '#69 error:number Number missing: "5.7"',
    '#85 error:number Number missing: "2.6"',
    '#114 error:number Number missing: "42"',
    '#114 warning:bracket Unbalanced parenthesis ")"',
    '#123 warning:bracket Unbalanced parenthesis "("',
    '#123 warning:doubled-word Doubled word "요청하거나"',
    '#130 info:double-space Double space',
  ])
})

rulesTest('contract forms: ordinals, 제-counters, Roman headings, Korean dates, article-paragraph refs', () => {
  const o = { pair }
  const k = (s: string, t: string) => checkSegment(s, t, o).map((f) => `${f.severity}:${f.kind} ${f.message}`)
  assert.deepEqual(k('to any third party', '제3자에게'), [])
  assert.deepEqual(k('to any third party', '제 3 자에게'), [])
  assert.deepEqual(k('the fifth anniversary', '제5주년'), [])
  assert.deepEqual(k('under Title V and Title II', '제5호 및 제2호에 따라'), [])
  assert.deepEqual(k('Title XX of the Act', '법 제20장'), [])
  assert.deepEqual(k('the 17th day of December, 2019', '2019 년 12 월 17 일'), [])
  assert.deepEqual(k('the 17th day of December, 2019', '2019년 12월 17일'), [])
  assert.deepEqual(k('as defined in Section 8.3.', '제8조 3항에서 정의한 바와 같다.'), [])
  assert.deepEqual(k('as defined in Section 8.3.', '제8조 제3항에서 정의한 바와 같다.'), [])
  assert.deepEqual(k('Section 8.3.2', '제8조 3항 2호'), [])
  // True changes are still reported.
  assert.deepEqual(k('the 17th day of December, 2019', '2019년 12월 18일'), [
    'error:date Date changed: "17th day of December, 2019" became "2019년 12월 18일"',
  ])
  assert.deepEqual(k('as defined in Section 8.3.', '제8조 4항에서 정의한 바와 같다.'), [
    'error:number Number changed: "8.3" became "제8조 4항"',
  ])
  assert.deepEqual(k('to any third party within 30 days', '제3자에게 31일 이내'), [
    'error:number Number changed: "30" became "31"',
  ])
  assert.deepEqual(k('under Title V', '제6호에 따라'), ['warning:number Number not in source: "6"'])
  assert.deepEqual(k('третьей стороне', 'to a third party'), [])
})

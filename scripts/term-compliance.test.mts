// Cases from TransLens packages/engine/src/term-compliance.test.ts (Apache-2.0)
// @6797eaa, rewritten for node:test, plus Russian/Japanese and span cases for
// the DualDraft port in src/term-compliance.ts. Apache License text:
// LICENSES/Apache-2.0.txt.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applicableTerms,
  checkTermCompliance,
  findRendered,
  findSource,
  renderedOccurs,
  sourceOccurs,
} from '../src/term-compliance.ts'

test('sourceOccurs matches whole tokens only', () => {
  assert.equal(sourceOccurs('a company policy', 'any'), false)
  assert.equal(sourceOccurs('hold harmless clause', 'harm'), false)
  assert.equal(sourceOccurs('any and all losses', 'any'), true)
})

test('sourceOccurs tolerates an Oxford comma in the source list', () => {
  assert.equal(sourceOccurs('all right, title, and interest in and to it', 'right, title and interest'), true)
})

test('sourceOccurs matches a Korean source by substring', () => {
  assert.equal(sourceOccurs('회사는 관련 법령에 따라', '법령'), true)
  assert.equal(sourceOccurs('The company may amend', '법령'), false)
})

test('sourceOccurs: Russian whole-token, Japanese substring', () => {
  assert.equal(sourceOccurs('Настоящий договор вступает в силу', 'договор'), true)
  assert.equal(sourceOccurs('договорённость сторон', 'договор'), false)
  assert.equal(sourceOccurs('本契約は署名日に発効する', '契約'), true)
})

test('findSource returns offsets into the raw text', () => {
  const text = 'all right,  title, and interest'
  const at = findSource(text, 'right, title and interest')
  assert.deepEqual(at, { start: 4, end: text.length })
})

test('forbidden rendering is flagged, correct rendering is not', () => {
  const terms = [
    { source: 'good faith', target: '신의성실', avoid: ['선의'] },
    { source: 'Intellectual Property Right', target: '지식재산권', avoid: ['지적재산권'] },
  ]
  assert.deepEqual(checkTermCompliance('in good faith', '선의로 행위한다', terms).violations.map((v) => v.found), ['선의'])
  const ok = checkTermCompliance('in good faith', '신의성실에 따라', terms)
  assert.equal(ok.violations.length, 0)
  assert.deepEqual(ok.applied.map((t) => t.target), ['신의성실'])
})

test('avoid-only terms forbid without forcing a target', () => {
  const avoidOnly = [{ source: 'and/or', target: '', avoid: ['및/또는'] }]
  assert.equal(applicableTerms('access and/or use', avoidOnly).length, 1)
  const r = checkTermCompliance('access and/or use', '접속 및/또는 이용', avoidOnly)
  assert.deepEqual(r.violations.map((v) => v.found), ['및/또는'])
  assert.equal(r.missing.length, 0)
})

test('applicableTerms keeps only terms whose source occurs', () => {
  const glossary = [
    { source: 'force majeure', target: '불가항력' },
    { source: 'indemnify', target: '면책하다' },
    { source: 'jurisdiction', target: '관할권' },
  ]
  const out = applicableTerms('The Company shall indemnify in the event of force majeure.', glossary)
  assert.deepEqual(out.map((t) => t.source).sort(), ['force majeure', 'indemnify'])
  assert.equal(applicableTerms('a plain sentence', glossary).length, 0)
})

test('checkTermCompliance: applied, missing, not applicable, case-insensitive', () => {
  const terms = [
    { source: 'Intellectual Property Right', target: '지식재산권' },
    { source: 'Privacy Policy', target: '개인정보 처리방침' },
    { source: 'force majeure', target: '불가항력' },
  ]
  const applied = checkTermCompliance('All Intellectual Property Right is reserved.', '모든 지식재산권은 유보된다.', terms)
  assert.deepEqual(applied.applied.map((t) => t.target), ['지식재산권'])
  assert.equal(applied.missing.length, 0)

  const missing = checkTermCompliance('Our Privacy Policy applies.', '당사의 개인정보 보호정책이 적용된다.', terms)
  assert.deepEqual(missing.missing.map((t) => t.target), ['개인정보 처리방침'])
  assert.deepEqual(missing.missingAt[0].sourceAt, { start: 4, end: 18 })

  assert.equal(checkTermCompliance('A plain sentence.', '평범한 문장.', terms).applicable.length, 0)
  assert.deepEqual(checkTermCompliance('a FORCE MAJEURE event', '불가항력 사유', terms).applied.map((t) => t.target), ['불가항력'])
})

test('Latin target is whole-word (law is not lawful)', () => {
  const terms = [{ source: '법', target: 'law' }]
  assert.deepEqual(checkTermCompliance('그 법에 따라', 'lawful conduct only', terms).missing.map((t) => t.target), ['law'])
  assert.deepEqual(checkTermCompliance('그 법에 따라', 'the law applies here', terms).applied.map((t) => t.target), ['law'])
})

test('Korean target is gated by particles (법을 yes, 법인 no)', () => {
  const terms = [{ source: '법', target: '법' }]
  assert.equal(checkTermCompliance('그 법에 따른다', '법인 설립 절차', terms).applied.length, 0)
  assert.equal(checkTermCompliance('그 법에 따른다', '그 법을 따른다', terms).applied.length, 1)
  assert.deepEqual(findRendered('법인과 법을', '법'), { start: 4, end: 5 })
})

test('Russian target accepts case endings but not a different word', () => {
  assert.equal(renderedOccurs('Стороны настоящего договора', 'договор'), true)
  assert.equal(renderedOccurs('в отношении коммерческой тайны', 'коммерческая тайна'), true)
  assert.equal(renderedOccurs('по согласию стороны', 'сторона'), true)
  assert.equal(renderedOccurs('договорённость сторон', 'договор'), false)
})

test('Japanese target matches by substring', () => {
  assert.equal(renderedOccurs('不可抗力事由が生じた場合', '不可抗力'), true)
  assert.equal(renderedOccurs('天災その他の事由', '不可抗力'), false)
})

test('blank and duplicate terms are skipped', () => {
  const r = checkTermCompliance('force majeure and force majeure', '불가항력', [
    { source: 'force majeure', target: '불가항력' },
    { source: 'force majeure', target: '불가항력' },
    { source: '', target: 'x' },
  ])
  assert.equal(r.applied.length, 1)
})

test('Russian hyphenated target inflects in each part (форс-мажоре, форс-мажора)', () => {
  const terms = [{ source: 'force majeure', target: 'форс-мажор' }]
  for (const out of ['в случае форс-мажора', 'при форс-мажоре', 'форс-мажор наступил', 'форс-мажором']) {
    assert.deepEqual(checkTermCompliance('In case of force majeure', out, terms).missing, [], out)
  }
  assert.equal(checkTermCompliance('In case of force majeure', 'в случае непреодолимой силы', terms).missing.length, 1)
})

test('hyphen and space variants of a source term match each other', () => {
  const terms = [{ source: 'force majeure', target: '불가항력', avoid: ['포스 마죄르'] }]
  assert.deepEqual(findSource('a force-majeure event', 'force majeure'), { start: 2, end: 15 })
  assert.deepEqual(findSource('a force majeure event', 'force-majeure'), { start: 2, end: 15 })
  const r = checkTermCompliance('a force-majeure event', '포스 마죄르 사건', terms)
  assert.equal(r.missing.length, 1)
  assert.deepEqual(r.violations.map((v) => v.found), ['포스 마죄르'])
  assert.equal(checkTermCompliance('a force-majeure event', '불가항력 사건', terms).missing.length, 0)
})

test('overlapping terms: the longest source occurrence wins', () => {
  const terms = [
    { source: 'majeure', target: '마죄르' },
    { source: 'force majeure', target: '불가항력' },
    { source: 'force', target: '힘' },
  ]
  const r = checkTermCompliance('A force majeure event', '불가항력 사건', terms)
  assert.deepEqual(r.applicable.map((t) => t.source), ['force majeure'])
  assert.deepEqual(r.missing, [])
  assert.deepEqual(applicableTerms('A force majeure event', terms).map((t) => t.source), ['force majeure'])
  // A shorter term still applies where it occurs on its own.
  const r2 = checkTermCompliance('A force majeure event; use force if needed', '불가항력 사건; 필요하면 힘을 쓴다', terms)
  assert.deepEqual(r2.applicable.map((t) => t.source), ['force majeure', 'force'])
  assert.deepEqual(r2.missing, [])
})

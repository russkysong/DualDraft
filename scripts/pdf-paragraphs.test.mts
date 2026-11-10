import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { joinLinesIntoParagraphs } from '../src/pdf-paragraphs.ts'
const HAS_RULES = existsSync(new URL('../.dualdraft-rules-present', import.meta.url))

test('press briefing: ⇒ block and - sub-bullets are separate paragraphs', () => {
  const lines = [
    { text: '⇒ 헌법 제20조 2항은 정치의 종교 관여 뿐 아니라', y: 200, height: 12 },
    { text: '제한하는 “상호 분리”를 의미한다는 것이 판례와 학계의 입장임', y: 188, height: 12 },
    { text: '- 먼저 헌법재판소는 육군훈련소 내 종교행사 참석을', y: 160, height: 12 },
    { text: '강제한 것에 대한 위헌 확인 사건에서 판시한 바 있음', y: 148, height: 12 },
    { text: '- 또한, 헌법상의 종교와 정치의 분리는 종교단체의 정치 개입도 금지', y: 120, height: 12 },
    { text: '한다는 것이 헌법학계의 일반적인 견해임', y: 108, height: 12 },
  ]
  const paras = joinLinesIntoParagraphs(lines)
  assert.equal(paras.length, 3)
  assert.ok(paras[0].startsWith('⇒'))
  assert.ok(paras[1].startsWith('- 먼저'))
  assert.ok(paras[2].startsWith('- 또한'))
})

test('press briefing: footnote lines starting with * are separate paragraphs', { skip: HAS_RULES ? false : 'requires dualdraft-rules overlay' }, () => {
  const lines = [
    { text: '⇒ 손 목사는 공직선거법*을 위반, 1심에서 유죄판결**을 받았음', y: 200, height: 12 },
    { text: '* 공직선거법 제85조 3항 : 누구든지 교육적ㆍ종교적', y: 170, height: 12 },
    { text: '또는 직업적인 기관ㆍ단체 등의 조직내에서의 직무상 행위를', y: 158, height: 12 },
    { text: '** (경과) 구속 기소(’25.9.26) / 1심 선고', y: 130, height: 12 },
  ]
  const paras = joinLinesIntoParagraphs(lines)
  assert.equal(paras.length, 3)
  assert.ok(paras[0].startsWith('⇒'))
  assert.ok(paras[1].startsWith('* 공직'))
  assert.ok(paras[2].startsWith('** (경과)'))
})

test('press briefing: ㅇ sub-bullets are separate paragraphs', () => {
  const lines = [
    { text: '□ 김민석 국무총리는 4월 5일(일) 오전, 광주 양림교회에서', y: 280, height: 12 },
    { text: '부활절 예배에 참석하고 종교계 관계자 및 시민과 소통의 시간을 가졌다.', y: 268, height: 12 },
    { text: 'ㅇ 이번 방문은 ‘나눔’과 ‘생명지킴’, ‘통합’의 메시지를 확산하고,', y: 240, height: 12 },
    { text: '지역사회와의 소통을 강화하기 위해 마련되었다.', y: 228, height: 12 },
    { text: 'ㅇ 광주 양림교회는 미국의 유진벨 선교사*가 1904년 성탄절에 설립한 호남', y: 200, height: 12 },
    { text: '기독교의 발상지로서 역사적 상징성이 깊은 곳이다.', y: 188, height: 12 },
  ]
  const paras = joinLinesIntoParagraphs(lines)
  assert.equal(paras.length, 3)
  assert.ok(paras[0].startsWith('□'))
  assert.ok(paras[1].startsWith('ㅇ 이번'))
  assert.ok(paras[2].startsWith('ㅇ 광주'))
})

test('title line -‘26.3.25 does not split on internal hyphen', { skip: HAS_RULES ? false : 'requires dualdraft-rules overlay' }, () => {
  const lines = [
    { text: '-‘26.3.25(수) 매일신문 보도에 대한 설명자료 -', y: 100, height: 12 },
    { text: '□ 지난 3.24(화) 롭 맥코이 목사가 매일', y: 80, height: 12 },
    { text: '신문 유튜브에 출연해 발언한 내용과 관련한 정부 입장임', y: 68, height: 12 },
  ]
  const paras = joinLinesIntoParagraphs(lines)
  assert.equal(paras.length, 2)
  assert.ok(paras[0].includes('매일신문'))
  assert.ok(paras[1].startsWith('□'))
})

test('wrapped English sentence under the join cap stays one paragraph', () => {
  const lines = Array.from({ length: 8 }, (_, i) => ({
    text: 'the confidential information shall remain protected',
    y: 200 - i * 12,
    height: 10,
  }))
  const paras = joinLinesIntoParagraphs(lines)
  assert.equal(paras.length, 1)
})

test('uniform-gap flyer lines do not glue into one page-long paragraph', () => {
  // Menu/flyer PDFs often have no sentence punctuation and identical line
  // spacing, so gap + terminator heuristics never fire. Joining the whole
  // page (~1k+ chars of mixed KR/EN) then 502s the public MT ladder.
  const lines = Array.from({ length: 30 }, (_, i) => ({
    text: 'Crispy fried chicken menu item with extra description text',
    y: 800 - i * 16,
    height: 12,
  }))
  const paras = joinLinesIntoParagraphs(lines)
  assert.ok(paras.length >= 2, `expected a join cap, got ${paras.length} paras / ${paras[0]?.length} chars`)
  assert.ok(
    paras.every((p) => p.length <= 900),
    `a joined para was too long: ${paras.map((p) => p.length).join(',')}`,
  )
})

test('consecutive mixed Hangul+Latin lines stay separate paragraphs', () => {
  const lines = [
    { text: '치킨 Crispy fried chicken menu item with extra words', y: 200, height: 12 },
    { text: '양념 Spicy seasoned chicken menu item with extra words', y: 184, height: 12 },
  ]
  const paras = joinLinesIntoParagraphs(lines)
  assert.ok(paras.length >= 2)
  assert.ok(paras.some((p) => p.includes('치킨') && !/[A-Za-z]{8}/.test(p)))
})

test('a mixed Hangul+Latin line splits at the script boundary', () => {
  const paras = joinLinesIntoParagraphs([
    { text: '치킨 Crispy fried chicken menu item extra words', y: 100, height: 12 },
  ])
  assert.ok(paras.length >= 2)
  assert.ok(paras[0].includes('치킨'))
  assert.match(paras[1] ?? '', /^[A-Za-z]/)
})

test('Hangul plus digits does not split as bilingual', () => {
  const paras = joinLinesIntoParagraphs([
    { text: '제1조 10% 항목은 비밀로 유지한다.', y: 100, height: 12 },
  ])
  assert.equal(paras.length, 1)
})

test('Hangul and Latin separated by spaced digits still split', () => {
  const paras = joinLinesIntoParagraphs([
    { text: '메뉴 12 10 Crispy fried chicken extra words here', y: 100, height: 12 },
  ])
  assert.ok(paras.length >= 2)
  assert.ok(paras[0].includes('메뉴'))
  assert.match(paras[paras.length - 1] ?? '', /[A-Za-z]/)
})

test('Hangul and Latin separated only by digits still split', () => {
  const paras = joinLinesIntoParagraphs([
    { text: '메뉴123Crispy fried chicken extra words here', y: 100, height: 12 },
  ])
  assert.ok(paras.length >= 2)
  assert.ok(paras[0].includes('메뉴'))
  assert.match(paras[paras.length - 1] ?? '', /[A-Za-z]/)
})

/**
 * Independent PDF segmentation contract (not in autoresearch-eval TEST_FILES).
 * Exact arrays + non-whitespace preservation. Flyer mash vs legal-token islands.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { joinLinesIntoParagraphs, type PdfLine } from '../src/pdf-paragraphs.ts'
import { blocksFromPdfItems, extractPdfBlocksFromItems } from '../src/pdf.ts'
const HAS_RULES = existsSync(new URL('../.dualdraft-rules-present', import.meta.url))

const Y = 12

function lines(texts: string[], gap = Y): PdfLine[] {
  return texts.map((text, i) => ({ text, y: 400 - i * gap, height: 10 }))
}

function compact(s: string): string {
  return s.replace(/\s+/g, '')
}

function assertPreserved(paras: string[], sourceLines: string[]): void {
  assert.equal(compact(paras.join('')), compact(sourceLines.join(' ')))
}

function oneLine(text: string): string[] {
  const source = [text]
  const paras = joinLinesIntoParagraphs(lines(source))
  assertPreserved(paras, source)
  return paras
}

test('S3 Korean sentence with short Latin token stays one paragraph', () => {
  const text = '본 조항의 API 키는 공개하지 아니한다.'
  assert.deepEqual(oneLine(text), [text])
})

test('S4 Korean sentence with short Latin prefix stays one paragraph', () => {
  const text = 'RCEP 전자상거래 장은 원산지 규칙을 규정한다.'
  assert.deepEqual(oneLine(text), [text])
})

test('S5 Korean sentence with product code stays one paragraph', () => {
  const text = '모델명은 AB-1000이며 보증 대상이다.'
  assert.deepEqual(oneLine(text), [text])
})

test('S1 Hangul plus percent stays one paragraph', () => {
  const text = '제1조 10% 항목은 비밀로 유지한다.'
  assert.deepEqual(oneLine(text), [text])
})

test('S2 Hangul plus counts and year stays one paragraph', () => {
  const text = '제1항의 100명 및 2024년 자료는 비밀로 유지한다.'
  assert.deepEqual(oneLine(text), [text])
})

test('S6 two finished sentences split at baseline sentence boundary', () => {
  const source = [
    '제3조 당사자는 비밀정보를 제3자에게 제공하지 아니한다.',
    '다만 법령에 따른 요청이 있는 경우에는 예외로 한다.',
  ]
  const paras = joinLinesIntoParagraphs(lines(source))
  assertPreserved(paras, source)
  assert.deepEqual(paras, source)
})

test('S6-control wrapped Korean without a finished sentence stays one paragraph', () => {
  const source = [
    '제3조 당사자는 비밀정보를 제3자에게 제공하지 아니한다',
    '다만 법령에 따른 요청이 있는 경우에는 예외로 한다.',
  ]
  const paras = joinLinesIntoParagraphs(lines(source))
  assertPreserved(paras, source)
  assert.deepEqual(paras, [
    '제3조 당사자는 비밀정보를 제3자에게 제공하지 아니한다 다만 법령에 따른 요청이 있는 경우에는 예외로 한다.',
  ])
})

test('F1 Hangul label then long English phrase splits exactly', () => {
  const text = '치킨 Crispy fried chicken menu item extra words'
  assert.deepEqual(oneLine(text), ['치킨', 'Crispy fried chicken menu item extra words'])
})

test('F2 Hangul and Latin glued through digits splits exactly', () => {
  const text = '메뉴123Crispy fried chicken extra words here'
  assert.deepEqual(oneLine(text), ['메뉴', '123Crispy fried chicken extra words here'])
})

test('F3 Hangul and Latin with spaced digits splits exactly', () => {
  const text = '메뉴 12 10 Crispy fried chicken extra words here'
  assert.deepEqual(oneLine(text), ['메뉴', '12 10 Crispy fried chicken extra words here'])
})

test('F4 consecutive flyer rows split into four phrases', () => {
  const source = [
    '치킨 Crispy fried chicken menu item with extra words',
    '양념 Spicy seasoned chicken menu item with extra words',
  ]
  const paras = joinLinesIntoParagraphs(lines(source, 16))
  assertPreserved(paras, source)
  assert.deepEqual(paras, [
    '치킨',
    'Crispy fried chicken menu item with extra words',
    '양념',
    'Spicy seasoned chicken menu item with extra words',
  ])
})

test('P1 phone bridge stays with the English phrase', () => {
  const text = '연락처 010-1234-5678 Extra crispy chicken words here'
  assert.deepEqual(oneLine(text), ['연락처', '010-1234-5678 Extra crispy chicken words here'])
})

test('comma then a long English phrase splits as a bilingual flyer', () => {
  const text = '한글문장을충분히길게작성한다, This is a sufficiently long English phrase'
  assert.deepEqual(oneLine(text), [
    '한글문장을충분히길게작성한다,',
    'This is a sufficiently long English phrase',
  ])
})

test('wrapped English under the join cap stays one paragraph', () => {
  const source = Array.from({ length: 8 }, () => 'the confidential information shall remain protected')
  const paras = joinLinesIntoParagraphs(lines(source))
  assertPreserved(paras, source)
  assert.equal(paras.length, 1)
})

test('marker-only line merges with the following body', () => {
  const source = ['1.', '내용은 비밀로 유지한다']
  const paras = joinLinesIntoParagraphs(lines(source))
  assertPreserved(paras, source)
  assert.deepEqual(paras, ['1. 내용은 비밀로 유지한다'])
})

test('press-briefing openers stay separate paragraphs', { skip: HAS_RULES ? false : 'requires dualdraft-rules overlay' }, () => {
  const source = ['⇒ 안내 내용', '□ 별도 내용', 'ㅇ 추가 내용', '* 참고 내용', '- 상세 내용']
  const paras = joinLinesIntoParagraphs(lines(source, 24))
  assertPreserved(paras, source)
  assert.deepEqual(paras, source)
})

test('parenthesized legal term stays one paragraph', () => {
  const text = '계약은 (Confidential Information)을 보호한다.'
  assert.deepEqual(oneLine(text), [text])
})

test('long single identifier Incoterms stays one paragraph', () => {
  const text = '본 계약에는 Incoterms 2020을 적용한다.'
  assert.deepEqual(oneLine(text), [text])
})

test('long single identifier Microsoft stays one paragraph', () => {
  const text = '제품명은 Microsoft이며 보증 대상이다.'
  assert.deepEqual(oneLine(text), [text])
})

test('multiple short identifiers stay one paragraph', () => {
  const text = '인증에는 OAuth JWT API를 사용한다.'
  assert.deepEqual(oneLine(text), [text])
})

test('short flyer label splits from its English word', () => {
  assert.deepEqual(oneLine('치킨 Chicken'), ['치킨', 'Chicken'])
})

test('short consecutive flyer rows split into four phrases', () => {
  const source = ['치킨 Chicken', '콜라 Cola']
  const paras = joinLinesIntoParagraphs(lines(source, 16))
  assertPreserved(paras, source)
  assert.deepEqual(paras, ['치킨', 'Chicken', '콜라', 'Cola'])
})

test('reverse flyer Latin then short Hangul label splits exactly', () => {
  const text = 'Crispy fried chicken 바삭한치킨'
  assert.deepEqual(oneLine(text), ['Crispy fried chicken', '바삭한치킨'])
})

test('copula after a Latin identifier stays one paragraph', () => {
  const text = '적용 대상은 GDPR이다.'
  assert.deepEqual(oneLine(text), [text])
})

test('independent short flyer variation splits', () => {
  assert.deepEqual(oneLine('샐러드 Salad'), ['샐러드', 'Salad'])
})

test('Hangul island in an English sentence stays one paragraph', () => {
  const text = 'The Employee shall not disclose 영업비밀 to third parties.'
  assert.deepEqual(oneLine(text), [text])
})

const REFLOW_SENTENCES = [
  '본 조항의 API 키는 공개하지 아니한다.',
  'RCEP 전자상거래 장은 원산지 규칙을 규정한다.',
  '계약은 (Confidential Information)을 보호한다.',
  '인증에는 OAuth JWT API를 사용한다.',
  'The Employee shall not disclose 영업비밀 to third parties.',
  '적용 대상은 GDPR이다.',
]

test('ordinary whitespace wrapping keeps one translation unit', () => {
  for (const sentence of REFLOW_SENTENCES) {
    const tokens = sentence.split(' ')
    for (let i = 1; i < tokens.length; i++) {
      const source = [tokens.slice(0, i).join(' '), tokens.slice(i).join(' ')]
      const paras = joinLinesIntoParagraphs(lines(source, 12))
      assertPreserved(paras, source)
      assert.deepEqual(paras, [sentence], `wrap at ${i}: ${JSON.stringify(source)} → ${JSON.stringify(paras)}`)
    }
  }
})

test('wrapped parenthesis split across visual lines stays one paragraph', () => {
  const source = ['계약은 (Confidential', 'Information)을 보호한다.']
  const paras = joinLinesIntoParagraphs(lines(source, 12))
  assertPreserved(paras, source)
  assert.deepEqual(paras, ['계약은 (Confidential Information)을 보호한다.'])
})

test('colon flyer keeps punctuation on the Hangul label', () => {
  assert.deepEqual(oneLine('메뉴: Crispy fried chicken'), ['메뉴:', 'Crispy fried chicken'])
})

test('period flyer keeps punctuation on the Hangul label', () => {
  assert.deepEqual(oneLine('메뉴. Crispy fried chicken'), ['메뉴.', 'Crispy fried chicken'])
})

test('semicolon flyer keeps punctuation on the Hangul label', () => {
  assert.deepEqual(oneLine('메뉴; Crispy fried chicken'), ['메뉴;', 'Crispy fried chicken'])
})

test('flyer punctuation is never its own paragraph', () => {
  const samples = [
    '메뉴: Crispy fried chicken',
    '메뉴. Crispy fried chicken',
    '한글문장을충분히길게작성한다, This is a sufficiently long English phrase',
    '메뉴; Crispy fried chicken',
    '제품 모델명: AB-1000',
  ]
  for (const text of samples) {
    const paras = oneLine(text)
    assert.ok(
      paras.every((p) => !/^[,.:;!?…]+$/.test(p)),
      `punctuation-only paragraph from ${text}: ${JSON.stringify(paras)}`,
    )
  }
})

test('reverse flyer noun ending in 다 splits', () => {
  assert.deepEqual(oneLine('Soda 소다'), ['Soda', '소다'])
})

test('reverse flyer noun ending in 요 splits', () => {
  assert.deepEqual(oneLine('Mayo 마요'), ['Mayo', '마요'])
})

test('quoted Korean clause after a Latin prefix stays one paragraph', () => {
  const text = 'RCEP 전자상거래 장은 원산지 규칙을 규정한다.”'
  assert.deepEqual(oneLine(text), [text])
})

test('English sentence ending in a Hangul term stays one paragraph', () => {
  const text = 'The protected information includes 영업비밀.'
  assert.deepEqual(oneLine(text), [text])
})

test('Korean field with a product code stays one paragraph', () => {
  const text = '제품 모델명: AB-1000'
  assert.deepEqual(oneLine(text), [text])
})

test('spatially separate same-row cells keep their boundaries', () => {
  const source = [
    { text: '바삭한치킨', y: 400, height: 12, x: 20, xEnd: 90 },
    { text: 'Crispy chicken', y: 400, height: 12, x: 180, xEnd: 300 },
    { text: '시원한콜라', y: 400, height: 12, x: 360, xEnd: 430 },
    { text: 'Refreshing cola', y: 400, height: 12, x: 500, xEnd: 630 },
  ]
  const paras = joinLinesIntoParagraphs(source)
  assertPreserved(paras, source.map((l) => l.text))
  assert.deepEqual(paras, ['바삭한치킨', 'Crispy chicken', '시원한콜라', 'Refreshing cola'])
})

test('PDF item geometry keeps same-row flyer cells as separate blocks', () => {
  const blocks = blocksFromPdfItems([
    { text: '바삭한치킨', x: 20, y: 400, width: 70, height: 12 },
    { text: 'Crispy chicken', x: 180, y: 400, width: 120, height: 12 },
    { text: '시원한콜라', x: 360, y: 400, width: 70, height: 12 },
    { text: 'Refreshing cola', x: 500, y: 400, width: 130, height: 12 },
  ])
  const paras = blocks.filter((b) => b.kind === 'paragraph').map((b) => b.text)
  assert.deepEqual(paras, ['바삭한치킨', 'Crispy chicken', '시원한콜라', 'Refreshing cola'])
})

test('stacked monolingual flyer rows stay separate translation units', () => {
  const source = [
    '바삭한치킨',
    'Crispy fried chicken menu item extra words',
    '시원한콜라',
    'Refreshing cola drink with extra words',
  ]
  const paras = joinLinesIntoParagraphs(lines(source, 16))
  assertPreserved(paras, source)
  assert.deepEqual(paras, source)
})

test('flattened two flyer pairs without x still split at script edges', () => {
  assert.deepEqual(oneLine('치킨 Chicken 콜라 Cola'), ['치킨', 'Chicken', '콜라', 'Cola'])
})

const CONFIDENTIALITY = 'The recipient shall keep all information confidential.'

function paragraphTexts(
  blocks: ReturnType<typeof extractPdfBlocksFromItems>,
): string[] {
  return blocks.filter((b) => b.kind === 'paragraph').map((b) => b.text)
}

test('same-row outline marker survives page-edge filtering', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: '1.', x: 20, y: 400, width: 10, height: 12 },
    { text: CONFIDENTIALITY, x: 60, y: 400, width: 360, height: 12 },
  ])
  const paras = paragraphTexts(blocks)
  assert.equal(paras.length, 1)
  assert.match(paras[0] ?? '', /^1\.\s/)
  assert.ok(paras[0]?.includes('recipient'))
  assert.equal(compact(paras.join('')), compact(`1. ${CONFIDENTIALITY}`))
})

test('body-position outline marker is kept after a title line', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'Confidentiality', x: 20, y: 440, width: 160, height: 12 },
    { text: '1.', x: 20, y: 400, width: 10, height: 12 },
    { text: CONFIDENTIALITY, x: 60, y: 400, width: 360, height: 12 },
  ])
  const paras = paragraphTexts(blocks)
  assert.ok(paras.some((p) => p.startsWith('1.') && p.includes('recipient')))
  assert.equal(compact(paras.join('')), compact(`Confidentiality 1. ${CONFIDENTIALITY}`))
})

test('genuine top page number is still removed', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: '3', x: 300, y: 700, width: 10, height: 12 },
    { text: CONFIDENTIALITY, x: 20, y: 400, width: 360, height: 12 },
    { text: 'Further obligations remain in force after disclosure.', x: 20, y: 388, width: 360, height: 12 },
    { text: 'Return or destroy copies upon written request.', x: 20, y: 376, width: 360, height: 12 },
  ])
  const paras = paragraphTexts(blocks)
  assert.ok(!paras.some((p) => p.trim() === '3'))
  assert.ok(paras.some((p) => p.includes('recipient')))
})

test('genuine top dotted page number is still removed', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: '3.', x: 300, y: 700, width: 12, height: 12 },
    { text: CONFIDENTIALITY, x: 20, y: 400, width: 360, height: 12 },
    { text: 'Further obligations remain in force after disclosure.', x: 20, y: 388, width: 360, height: 12 },
    { text: 'Return or destroy copies upon written request.', x: 20, y: 376, width: 360, height: 12 },
  ])
  const paras = paragraphTexts(blocks)
  assert.ok(!paras.some((p) => /^\s*3\.\s*$/.test(p)))
  assert.ok(paras.some((p) => p.includes('recipient')))
})

test('same-row widened Latin word space stays one paragraph', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'The recipient', x: 20, y: 400, width: 80, height: 12 },
    { text: 'shall keep all information confidential.', x: 112, y: 400, width: 280, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'The recipient shall keep all information confidential.',
  ])
})

test('two-row flyer cells do not merge across the row boundary', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: '바삭한 치킨', x: 20, y: 400, width: 100, height: 12 },
    { text: 'Crispy fried chicken', x: 300, y: 400, width: 150, height: 12 },
    { text: '시원한 콜라', x: 20, y: 384, width: 100, height: 12 },
    { text: 'Refreshing cola', x: 300, y: 384, width: 130, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    '바삭한 치킨',
    'Crispy fried chicken',
    '시원한 콜라',
    'Refreshing cola',
  ])
})

test('three-row two-column region is still a table', () => {
  const blocks = blocksFromPdfItems([
    { text: 'A', x: 20, y: 400, width: 40, height: 12 },
    { text: 'B', x: 200, y: 400, width: 40, height: 12 },
    { text: 'C', x: 20, y: 384, width: 40, height: 12 },
    { text: 'D', x: 200, y: 384, width: 40, height: 12 },
    { text: 'E', x: 20, y: 368, width: 40, height: 12 },
    { text: 'F', x: 200, y: 368, width: 40, height: 12 },
  ])
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0]?.kind, 'table')
  if (blocks[0]?.kind === 'table') {
    assert.deepEqual(blocks[0].rows, [
      ['A', 'B'],
      ['C', 'D'],
      ['E', 'F'],
    ])
  }
})

const MULTIWORD_REFLOW = [
  '당사자는 Personal Data 처리에 관한 의무를 준수한다.',
  '계약에서 Confidential Information 범위는 별지에 정한다.',
  '고객은 Microsoft Azure 서비스를 이용한다.',
  '본 계약은 API 및 SDK 사용에 적용된다.',
]

test('multiword inline terms survive ordinary whitespace wrapping', () => {
  for (const sentence of MULTIWORD_REFLOW) {
    const tokens = sentence.split(' ')
    for (let i = 1; i < tokens.length; i++) {
      const source = [tokens.slice(0, i).join(' '), tokens.slice(i).join(' ')]
      const paras = joinLinesIntoParagraphs(lines(source, 12))
      assertPreserved(paras, source)
      assert.deepEqual(paras, [sentence], `wrap at ${i}: ${JSON.stringify(source)} → ${JSON.stringify(paras)}`)
    }
  }
})

test('clock time numeric bridge still splits a flyer line', () => {
  const text = '특별할인치킨세트메뉴 12:30 Crispy fried chicken menu item'
  assert.deepEqual(oneLine(text), ['특별할인치킨세트메뉴', '12:30 Crispy fried chicken menu item'])
})

test('dotted phone numeric bridge still splits a flyer line', () => {
  const text = '특별할인치킨세트메뉴 010.1234.5678 Crispy fried chicken menu item'
  assert.deepEqual(oneLine(text), ['특별할인치킨세트메뉴', '010.1234.5678 Crispy fried chicken menu item'])
})

test('indented English wrap stays one paragraph through extraction', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'The recipient shall keep all', x: 50, y: 400, width: 180, height: 12 },
    { text: 'information confidential.', x: 20, y: 388, width: 170, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'The recipient shall keep all information confidential.',
  ])
})

test('indented Korean wrap with a multiword Latin term stays one paragraph', () => {
  const text = '당사자는 Personal Data 처리에 관한 의무를 준수한다.'
  const blocks = extractPdfBlocksFromItems([
    { text: '당사자는 Personal Data', x: 50, y: 400, width: 180, height: 12 },
    { text: '처리에 관한 의무를 준수한다.', x: 20, y: 388, width: 170, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [text])
})

test('widened word space then wrap stays one paragraph through extraction', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'The recipient', x: 20, y: 400, width: 80, height: 12 },
    { text: 'shall keep all', x: 112, y: 400, width: 90, height: 12 },
    { text: 'information confidential.', x: 20, y: 388, width: 170, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'The recipient shall keep all information confidential.',
  ])
})

test('two-row reverse EN|KR flyer cells stay four texts', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'Crispy fried chicken', x: 20, y: 400, width: 150, height: 12 },
    { text: '바삭한 치킨', x: 300, y: 400, width: 100, height: 12 },
    { text: 'Refreshing cola', x: 20, y: 384, width: 130, height: 12 },
    { text: '시원한 콜라', x: 300, y: 384, width: 100, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'Crispy fried chicken',
    '바삭한 치킨',
    'Refreshing cola',
    '시원한 콜라',
  ])
})

test('two-column wrapping EN|KR legal stays four units', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'The recipient shall keep all', x: 20, y: 400, width: 180, height: 12 },
    { text: '당사자는 모든 개인정보를', x: 300, y: 400, width: 160, height: 12 },
    { text: 'information confidential.', x: 20, y: 388, width: 170, height: 12 },
    { text: '비밀로 유지한다.', x: 300, y: 388, width: 120, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'The recipient shall keep all',
    '당사자는 모든 개인정보를',
    'information confidential.',
    '비밀로 유지한다.',
  ])
})

test('same-script two-column English wrap stays four units', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'The recipient shall keep all', x: 20, y: 400, width: 180, height: 12 },
    { text: 'Further obligations remain', x: 300, y: 400, width: 170, height: 12 },
    { text: 'information confidential.', x: 20, y: 388, width: 170, height: 12 },
    { text: 'in force after disclosure.', x: 300, y: 388, width: 160, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'The recipient shall keep all',
    'Further obligations remain',
    'information confidential.',
    'in force after disclosure.',
  ])
})

test('two-row two-column Latin grid below table threshold stays four cells', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'A', x: 20, y: 400, width: 40, height: 12 },
    { text: 'B', x: 200, y: 400, width: 40, height: 12 },
    { text: 'C', x: 20, y: 384, width: 40, height: 12 },
    { text: 'D', x: 200, y: 384, width: 40, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), ['A', 'B', 'C', 'D'])
})

test('two-row flyer still splits when the next row jitters 9pt', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: '바삭한 치킨', x: 20, y: 400, width: 100, height: 12 },
    { text: 'Crispy fried chicken', x: 300, y: 400, width: 150, height: 12 },
    { text: '시원한 콜라', x: 29, y: 384, width: 100, height: 12 },
    { text: 'Refreshing cola', x: 309, y: 384, width: 130, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    '바삭한 치킨',
    'Crispy fried chicken',
    '시원한 콜라',
    'Refreshing cola',
  ])
})

test('three-row aligned bilingual grid is still a table', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: '바삭한 치킨', x: 20, y: 400, width: 100, height: 12 },
    { text: 'Crispy fried chicken', x: 300, y: 400, width: 150, height: 12 },
    { text: '시원한 콜라', x: 20, y: 384, width: 100, height: 12 },
    { text: 'Refreshing cola', x: 300, y: 384, width: 130, height: 12 },
    { text: '달콤한 소스', x: 20, y: 368, width: 100, height: 12 },
    { text: 'Sweet sauce', x: 300, y: 368, width: 90, height: 12 },
  ])
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0]?.kind, 'table')
  if (blocks[0]?.kind === 'table') {
    assert.deepEqual(blocks[0].rows, [
      ['바삭한 치킨', 'Crispy fried chicken'],
      ['시원한 콜라', 'Refreshing cola'],
      ['달콤한 소스', 'Sweet sauce'],
    ])
  }
})

test('inline H-L term with a 30pt word gap then wrap stays one paragraph', () => {
  const text = '당사자는 Personal Data 처리에 관한 의무를 준수한다.'
  const blocks = extractPdfBlocksFromItems([
    { text: '당사자는', x: 20, y: 400, width: 50, height: 12 },
    { text: 'Personal Data', x: 100, y: 400, width: 90, height: 12 },
    { text: '처리에 관한 의무를 준수한다.', x: 20, y: 388, width: 170, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [text])
})

test('justified sparse English row then wrap stays one paragraph', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'The recipient', x: 20, y: 400, width: 80, height: 12 },
    { text: 'shall', x: 300, y: 400, width: 30, height: 12 },
    { text: 'protect all confidential records from disclosure.', x: 20, y: 388, width: 285, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'The recipient shall protect all confidential records from disclosure.',
  ])
})

test('justified short-word x variants then wrap stay one paragraph', () => {
  for (const x of [140, 180, 260]) {
    const blocks = extractPdfBlocksFromItems([
      { text: 'The recipient', x: 20, y: 400, width: 80, height: 12 },
      { text: 'shall', x, y: 400, width: 30, height: 12 },
      { text: 'protect all confidential records from disclosure.', x: 20, y: 388, width: 285, height: 12 },
    ])
    assert.deepEqual(
      paragraphTexts(blocks),
      ['The recipient shall protect all confidential records from disclosure.'],
      `shall.x=${x}`,
    )
  }
})

test('justified two-phrase English row then wrap stays one paragraph', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'The recipient shall', x: 20, y: 400, width: 110, height: 12 },
    { text: 'keep all information', x: 300, y: 400, width: 125, height: 12 },
    { text: 'confidential throughout the agreement.', x: 20, y: 388, width: 240, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'The recipient shall keep all information confidential throughout the agreement.',
  ])
})

test('justified Korean inline term then wrap stays one paragraph', () => {
  const text = '당사자는 Personal Data 처리에 관한 의무를 준수한다.'
  const blocks = extractPdfBlocksFromItems([
    { text: '당사자는', x: 20, y: 400, width: 50, height: 12 },
    { text: 'Personal Data', x: 300, y: 400, width: 90, height: 12 },
    { text: '처리에 관한 의무를 준수한다.', x: 20, y: 388, width: 180, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [text])
})

test('reverse flyer with right-column wrap keeps the English cell separate', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'Crispy chicken', x: 20, y: 400, width: 100, height: 12 },
    { text: '바삭한 치킨과', x: 300, y: 400, width: 100, height: 12 },
    { text: '달콤한 소스', x: 300, y: 388, width: 90, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), ['Crispy chicken', '바삭한 치킨과 달콤한 소스'])
})

test('three-column row with right-column wrap stays three units', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'Left cell', x: 20, y: 400, width: 60, height: 12 },
    { text: 'Middle cell', x: 200, y: 400, width: 70, height: 12 },
    { text: 'Right cell begins', x: 420, y: 400, width: 110, height: 12 },
    { text: 'and continues below', x: 420, y: 388, width: 120, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'Left cell',
    'Middle cell',
    'Right cell begins and continues below',
  ])
})

test('middle-column wrap does not merge the whole row', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'Left cell', x: 20, y: 400, width: 60, height: 12 },
    { text: 'Middle cell begins', x: 200, y: 400, width: 110, height: 12 },
    { text: 'Right cell', x: 420, y: 400, width: 65, height: 12 },
    { text: 'middle continues', x: 200, y: 388, width: 100, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'Left cell',
    'Middle cell begins',
    'Right cell',
    'middle continues',
  ])
})

test('reverse flyer right wrap with a 12-point word gap stays two units', () => {
  for (const gap of [12, 20, 30]) {
    const blocks = extractPdfBlocksFromItems([
      { text: 'Crispy chicken', x: 20, y: 400, width: 100, height: 12 },
      { text: '바삭한 치킨과', x: 300, y: 400, width: 100, height: 12 },
      { text: '달콤한', x: 300, y: 388, width: 40, height: 12 },
      { text: '소스', x: 340 + gap, y: 388, width: 30, height: 12 },
    ])
    assert.deepEqual(
      paragraphTexts(blocks),
      ['Crispy chicken', '바삭한 치킨과 달콤한 소스'],
      `gap=${gap}`,
    )
  }
})

test('three-column right wrap with a 12-point word gap stays three units', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'Left cell', x: 20, y: 400, width: 60, height: 12 },
    { text: 'Middle cell', x: 200, y: 400, width: 70, height: 12 },
    { text: 'Right cell begins', x: 420, y: 400, width: 110, height: 12 },
    { text: 'and continues', x: 420, y: 388, width: 85, height: 12 },
    { text: 'below', x: 517, y: 388, width: 35, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'Left cell',
    'Middle cell',
    'Right cell begins and continues below',
  ])
})

test('justified wrap with a 12-point continuation word gap stays one paragraph', () => {
  const blocks = extractPdfBlocksFromItems([
    { text: 'The recipient', x: 20, y: 400, width: 80, height: 12 },
    { text: 'shall', x: 300, y: 400, width: 30, height: 12 },
    { text: 'protect all', x: 20, y: 388, width: 70, height: 12 },
    { text: 'confidential records from disclosure.', x: 102, y: 388, width: 220, height: 12 },
  ])
  assert.deepEqual(paragraphTexts(blocks), [
    'The recipient shall protect all confidential records from disclosure.',
  ])
})

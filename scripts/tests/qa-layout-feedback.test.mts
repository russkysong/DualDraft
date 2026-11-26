import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { buildBilingualDoc } from '../../src/bilingual.ts'
import { buildBilingualHtml } from '../../src/bilingual-html.ts'
import { paragraphIndentation, splitArticleParagraph, translatedArticleBody, translatedArticleHeading } from '../../src/indentation.ts'
import type { SourceBlock } from '../../src/document-extract.ts'
import { needsRules } from '../fixtures/private-parts.mts'

const pair={ source:'jp', target:'ru' } as const
const xmlOf=async (blocks:SourceBlock[]) => (await JSZip.loadAsync(await (await buildBilingualDoc(blocks,pair)).arrayBuffer())).file('word/document.xml')!.async('string')

test('narrow table prose is left aligned without changing recovered column widths', needsRules, async()=>{
 const xml=await xmlOf([{kind:'table',rows:[['Item','Amount','Notes'],['Item 1','USD 12500','The supplier shall retain the delivery record.']]}])
 assert.equal((xml.match(/<w:jc w:val="left"\/>/g)??[]).length,12)
 // Widths come from the private format (language-weighted); read them, don't pin them.
 const { docxGrid }=await import('../../src/langs.ts')
 const grid=docxGrid(pair)
 assert.match(xml,new RegExp(`<w:gridCol w:w="${grid.source}"/>`))
 assert.match(xml,new RegExp(`<w:gridCol w:w="${grid.target}"/>`))
 const html=buildBilingualHtml([{kind:'table',rows:[['Notes','Long natural spacing']]}],pair)
 assert.match(html,/table\.grid td \{[^}]*text-align:\s*left/)
})

test('article headings have their own left aligned paragraph and flush body on both sides', needsRules, async()=>{
 const block:SourceBlock={kind:'paragraph',marker:'第2条',text:'買主は請求書を受領する。',indent:2,paragraphIndent:{left:900,firstLine:200}}
 const xml=await xmlOf([block])
 const ps=xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g)??[]
 const headings=ps.filter(p=>p.includes('第') || p.includes('Статья'))
 assert.equal(headings.length,2)
 for(const p of headings){
  assert.match(p,/<w:jc w:val="left"\/>/)
  assert.doesNotMatch(p,/<w:ind\b/)
  assert.doesNotMatch(p,/買主/)
 }
 assert.equal(paragraphIndentation(block),undefined)
 const html=buildBilingualHtml([block],pair)
 assert.equal((html.match(/class="article-marker"/g)??[]).length,2)
 assert.doesNotMatch(html,/margin-left:/)
})

test('top-level number starts flush; no source indentation accumulates beyond one step',()=>{
 const numbered:SourceBlock={kind:'paragraph',text:'Payment',marker:'1.',indent:3,paragraphIndent:{left:1440,hanging:360}}
 assert.deepEqual(paragraphIndentation(numbered),{left:180,hanging:180})
 const nested=paragraphIndentation({kind:'paragraph',text:'Nested',marker:'(a)',indent:7})!
 assert.equal(nested.left,360)
 assert.equal(nested.hanging,180)
 const custom=paragraphIndentation({kind:'paragraph',text:'Custom',paragraphIndent:{left:300,firstLine:240}})!
 assert.ok((custom.left??0)+(custom.firstLine??0)<=360)
 assert.equal(paragraphIndentation(numbered,'none'),undefined)
 assert.equal(numbered.paragraphIndent?.left,1440)
})

test('typed article headings are split after DOCX import with their source emphasis intact', needsRules, async()=>{
 const { extractDocxBlocks }=await import('../../src/document-extract.ts')
 const blocks=extractDocxBlocks('<w:document><w:body><w:p><w:pPr><w:jc w:val="both"/><w:ind w:left="900"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>第2条 </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>買主は支払う。</w:t></w:r></w:p></w:body></w:document>')
 const before=structuredClone(blocks)
 const xml=await xmlOf(blocks)
 const paragraphs=xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g)??[]
 const headings=paragraphs.filter(p=>p.includes('第') || p.includes('Статья'))
 assert.equal(headings.length,2)
 assert.match(headings[0],/<w:jc w:val="left"\/>/)
 assert.match(headings[0],/<w:b\/>/)
 assert.doesNotMatch(headings[0],/買主/)
 assert.match(paragraphs.find(p=>p.includes('買主'))!,/<w:i\/>/)
 assert.doesNotMatch(xml,/<w:ind\b/)
 assert.match(buildBilingualHtml(blocks,pair),/<div class="article-marker"><span style="font-weight:700">第2条<\/span><\/div>/)
 assert.deepEqual(blocks,before)
})

test('an article prefix already repeated in the translation is placed once, while a different article reference stays in the body', needsRules, async()=>{
 const source:SourceBlock[]=[{kind:'paragraph',text:'第2条 Payment'}]
 for(const marker of ['第2条','第3条']){
  const target:SourceBlock[]=[{kind:'paragraph',text:`${marker} Покупатель платит.`}]
  const html=buildBilingualHtml(source,pair,target)
  assert.equal((html.match(/第2条/g)??[]).length,1)
  assert.equal((html.match(/Статья 2/g)??[]).length,1)
  assert.equal(html.includes('第3条'),marker==='第3条')
  const blob=await buildBilingualDoc(source,pair,target)
  const xml=await (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string')
  const text=[...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(m=>m[1]).join('')
  assert.equal((text.match(/第2条/g)??[]).length,1)
  assert.equal((text.match(/Статья 2/g)??[]).length,1)
  assert.equal(text.includes('第3条'),marker==='第3条')
 }
})

test('automatic article numbering preserves a same-number reference in both bodies', needsRules, async()=>{
 const source:SourceBlock[]=[{kind:'paragraph',text:'第2条 に基づき、買主が支払う。',marker:'第2条'}]
 const target:SourceBlock[]=[{kind:'paragraph',text:'第2条 устанавливает порядок оплаты.'}]
 const html=buildBilingualHtml(source,pair,target)
 assert.equal((html.match(/第2条/g)??[]).length,3)
 assert.equal((html.match(/Статья 2/g)??[]).length,1)
 const blob=await buildBilingualDoc(source,pair,target)
 const xml=await (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string')
 const text=[...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(m=>m[1]).join('')
 assert.equal((text.match(/第2条/g)??[]).length,3)
 assert.equal((text.match(/Статья 2/g)??[]).length,1)
 assert.equal(paragraphIndentation({kind:'paragraph',marker:'第2条 ',text:'Payment',indent:2}),undefined)
})

test('both columns use natural spacing and retain explicit right alignment', needsRules, async () => {
  const source: SourceBlock[] = [
    { kind: 'paragraph', marker: '第2条', text: '買主は USD 12,500 を支払う。', align: 'both' },
    { kind: 'paragraph', text: '通常の段落。', align: 'both' },
    { kind: 'paragraph', text: '右揃え。', align: 'right' },
  ]
  const target: SourceBlock[] = [
    { kind: 'paragraph', text: 'Покупатель платит USD 12,500.' },
    { kind: 'paragraph', text: 'Обычный абзац.' },
    { kind: 'paragraph', text: 'Справа.' },
  ]
  const doc = await buildBilingualDoc(source, pair, target)
  const xml = await (await JSZip.loadAsync(await doc.arrayBuffer())).file('word/document.xml')!.async('string')
  const paragraphs = xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []
  for (const text of ['買主', 'Покупатель', '通常の段落', 'Обычный абзац']) {
    assert.match(paragraphs.find(p => p.includes(text))!, /<w:jc w:val="left"\/>/)
  }
  for (const text of ['右揃え', 'Справа']) {
    assert.match(paragraphs.find(p => p.includes(text))!, /<w:jc w:val="right"\/>/)
  }
  const html = buildBilingualHtml(source, pair, target)
  assert.equal((html.match(/class="article-marker">(?:第2条|Статья 2)<\/div><div style="text-align:left;">/g) ?? []).length, 2)
  assert.match(html, /text-align:left;">通常の段落/)
})

test('localized article labels retain the same numeral and heading kind', async () => {
  const { translatedArticleHeading } = await import('../../src/indentation.ts')
  assert.equal(translatedArticleHeading('第 十二 条', 'ru'), 'Статья 12')
  assert.equal(translatedArticleHeading('第２章', 'en'), 'Chapter 2')
  assert.equal(translatedArticleHeading('第３節', 'kr'), '제3절')
  assert.equal(translatedArticleHeading('제４조', 'jp'), '第4条')
})

async function highlightedText(source: SourceBlock[], target: SourceBlock[], langs = pair as import('../../src/langs.ts').LangPair) {
  const blob = await buildBilingualDoc(source, langs, target)
  const xml = await (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string')
  const cells = [...xml.matchAll(/<w:tc>[^]*?<\/w:tc>/g)]
  return [...cells[2][0].matchAll(/<w:r>([^]*?)<\/w:r>/g)]
    .filter(([, run]) => run.includes('<w:highlight'))
    .map(([, run]) => run.match(/<w:t[^>]*>([^<]*)<\/w:t>/)?.[1])
    .join('')
}

test('only the aligned Russian sentence is highlighted, even when the text repeats', needsRules, async () => {
  const jpSentence = '2026年11月4日、買主は請求書を受領した後30日以内にUSD 12,500を支払う。'
  const jpRest = '数字と記号はTimes New Romanで表示する。'
  const ruSentence = '4 ноября 2026 года покупатель уплачивает 12 500 долларов США в течение 30 дней после получения счёта.'
  const ruRest = 'Цифры и знаки отображаются шрифтом Times New Roman.'
  const source: SourceBlock[] = [{
    kind: 'paragraph', marker: '第2条', text: (jpSentence + jpRest).repeat(2),
    runs: [{ text: jpSentence, highlight: 'yellow' }, { text: jpRest + jpSentence + jpRest }],
  }]
  const target: SourceBlock[] = [{ kind: 'paragraph', text: [ruSentence, ruRest, ruSentence, ruRest].join(' ') }]
  assert.equal(await highlightedText(source, target), ruSentence)
  const html = buildBilingualHtml(source, pair, target)
  assert.ok(html.includes(`<span style="background-color:#FFFF00">${ruSentence}</span> ${ruRest} ${ruSentence}`))
})

test('only the Korean label is highlighted in Word and HTML', needsRules, async () => {
  const langs = { source: 'en', target: 'kr' } as const
  const source: SourceBlock[] = [{
    kind: 'paragraph', marker: '1.', text: 'Important: The buyer shall pay in 30 days.',
    runs: [{ text: 'Important: ', highlight: 'yellow' }, { text: 'The buyer shall pay in 30 days.' }],
  }]
  const target: SourceBlock[] = [{ kind: 'paragraph', text: '중요: 구매자는 30일 이내에 지급해야 한다.' }]
  assert.equal(await highlightedText(source, target, langs), '중요')
  assert.match(buildBilingualHtml(source, langs, target), /background-color:#FFFF00">중요<\/span>: 구매자는/)
  assert.equal(await highlightedText(source, [{ kind: 'paragraph', text: '구매자는 30일 이내에 지급해야 한다.' }], langs), '')
})

test('a fully highlighted localized heading keeps its color without spreading partial body highlights', needsRules, async () => {
  const source: SourceBlock[] = [{
    kind: 'paragraph', text: '第2条 支払う。後日。',
    runs: [{ text: '第2条', highlight: 'green' }, { text: ' 支払う。', highlight: 'yellow' }, { text: '後日。' }],
  }]
  const target: SourceBlock[] = [{ kind: 'paragraph', text: 'Покупатель заплатит позже.' }]
  assert.equal(await highlightedText(source, target), 'Статья 2')
  const html = buildBilingualHtml(source, pair, target)
  assert.match(html, /background-color:#00FF00">Статья 2/)
  assert.doesNotMatch(html, /background-color:#FFFF00">Покупатель/)
})

test('an article heading glued to its title in parentheses is still localized in the target column', ()=>{
 // Korean and Japanese statute form: 제5조(제목) / 第1条（目的）, no space before the title.
 for(const [text,heading,body] of [['제5조(기술자료의 반환) 원사업자는 반환한다.','제5조','(기술자료의 반환) 원사업자는 반환한다.'],['第1条（目的）本契約は有効である。','第1条','（目的）本契約は有効である。']] as const){
  const article=splitArticleParagraph({kind:'paragraph',text})
  assert.equal(article?.heading.text,heading)
  assert.equal(article?.body.text,body)
 }
 // An in-sentence reference still stays one paragraph.
 assert.equal(splitArticleParagraph({kind:'paragraph',text:'제12조에 따라 신고한다.'}),undefined)
 const article=splitArticleParagraph({kind:'paragraph',text:'제5조(반환) 원사업자는 반환한다.'})!
 assert.equal(translatedArticleHeading(article.heading.text,'en'),'Article 5')
 assert.equal(translatedArticleBody(article,'제5조 (Return) The contractor returns it.'),'(Return) The contractor returns it.')
})

test('a Korean article heading glued to its title becomes Article N in the English column', needsRules, async()=>{
 const blob=await buildBilingualDoc([{kind:'paragraph',text:'제5조(기술자료의 반환) 원사업자는 반환한다.'}],{source:'kr',target:'en'},[{kind:'paragraph',text:'제5조 (Return of Technical Data) The contractor returns it.'}])
 const xml=await (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string')
 assert.match(xml,/<w:t(?: [^>]*)?>Article 5<\/w:t>/)
 assert.doesNotMatch(xml.replace(/<w:tc>[\s\S]*?<\/w:tc>/,''),/제5조/) // only the source cell keeps 제5조
})

test('line breaks and tabs inside a cell are written as Word breaks, not raw characters', needsRules, async()=>{
 const text='[Drafting note: choose one.]\n\n[ x ]\tData Protection Agreement\n[   ]\tNone'
 const xml=await xmlOf([{kind:'paragraph',text},{kind:'table',rows:[['Options',text]]}])
 const texts=[...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m=>m[1]!)
 assert.ok(texts.every(t=>!/[\n\t]/.test(t)),'no raw newline or tab inside <w:t>')
 assert.ok((xml.match(/<w:br\/>/g)??[]).length>=6,'three line breaks per copy of the list')
 assert.ok((xml.match(/<w:tab\/>/g)??[]).length>=4,'two tabs per copy of the list')
})

test('sub-article headings (제12조의3, 第3条の2) are split and localized with their branch number', ()=>{
 for(const [text,heading,body] of [['제12조의3(기술자료의 보호) 원사업자는 보호한다.','제12조의3','(기술자료의 보호) 원사업자는 보호한다.'],['제 12 조의 3 (기술자료) 본문','제 12 조의 3','(기술자료) 본문'],['第3条の2（再委託）乙は委託できる。','第3条の2','（再委託）乙は委託できる。']] as const){
  const article=splitArticleParagraph({kind:'paragraph',text})
  assert.equal(article?.heading.text,heading,text)
  assert.equal(article?.body.text,body,text)
 }
 assert.equal(translatedArticleHeading('제12조의3','en'),'Article 12-3')
 assert.equal(translatedArticleHeading('제 12 조의 3','ru'),'Статья 12-3')
 assert.equal(translatedArticleHeading('제12조의3','jp'),'第12条の3')
 assert.equal(translatedArticleHeading('第三条の二','en'),'Article 3-2')
 assert.equal(translatedArticleHeading('第3条の2','kr'),'제3조의2')
 assert.equal(translatedArticleHeading('제12조의3','kr'),'제12조의3')
 // References stay inside their sentence.
 for(const text of ['제12조의3에 따라 신고한다.','제12조의 규정에 따라','第3条の2に規定する']) assert.equal(splitArticleParagraph({kind:'paragraph',text}),undefined,text)
 // Plain headings are unchanged.
 assert.equal(translatedArticleHeading('제5조','en'),'Article 5')
 assert.equal(translatedArticleHeading('第十二条','en'),'Article 12')
 assert.equal(translatedArticleHeading('第2章','ru'),'Глава 2')
})

test('a sub-article heading becomes Article 12-3 in the English column without repeating 제12조의3', needsRules, async()=>{
 const blob=await buildBilingualDoc([{kind:'paragraph',text:'제12조의3(기술자료의 보호) 원사업자는 보호한다.'}],{source:'kr',target:'en'},[{kind:'paragraph',text:'제12조의3 (Protection of Technical Data) The contractor protects it.'}])
 const xml=await (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string')
 const target=[...xml.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].at(-1)![0]
 assert.match(target,/<w:t(?: [^>]*)?>Article 12-3<\/w:t>/)
 assert.doesNotMatch(target,/제|조의/)
})

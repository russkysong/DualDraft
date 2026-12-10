import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { buildBilingualDoc } from '../../src/bilingual.ts'
import { buildBilingualHtml } from '../../src/bilingual-html.ts'
import type { SourceBlock } from '../../src/document-extract.ts'
import { LANG_IDS, type Lang } from '../../src/langs.ts'
import { governingClause, withGoverningClause } from '../../src/governing-clause.ts'

const xmlOf = async (blob: Blob) =>
  (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string')
const textOf = (xml: string) => [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('')

const source: SourceBlock[] = [{ kind: 'paragraph', text: '제1조 (목적) 이 계약은 목적을 정한다.' }]
const translated: SourceBlock[] = [{ kind: 'paragraph', text: '제1조 (Purpose) This contract sets out its purpose.' }]

test('clause text exists for every pair and choice, in the right language', () => {
  const script: Record<Lang, RegExp> = { kr: /[가-힣]/, en: /^This Agreement/, ru: /[а-яё]/, jp: /[぀-ヿ一-鿿]/ }
  for (const a of LANG_IDS) {
    for (const b of LANG_IDS) {
      if (a === b) continue
      for (const choice of ['source', 'target', 'equal'] as const) {
        for (const lang of [a, b]) {
          const text = governingClause(lang, { source: a, target: b }, choice)
          assert.match(text, script[lang], `${lang} clause for ${a}→${b} ${choice}: ${text}`)
          assert.doesNotMatch(text, /undefined|\$\{/, text)
        }
      }
    }
  }
})

test('the prevailing language is named in each version', () => {
  const pair = { source: 'kr', target: 'en' } as const
  assert.equal(
    governingClause('en', pair, 'source'),
    'This Agreement is made in the Korean and English languages. In the event of any inconsistency between the two versions, the Korean version shall prevail.',
  )
  assert.equal(governingClause('kr', pair, 'source'), '본 계약은 한국어와 영어로 각각 작성된다. 두 언어본의 내용이 서로 다른 경우 한국어본이 우선한다.')
  assert.match(governingClause('ru', { source: 'ru', target: 'jp' }, 'target'), /текст на японском языке/)
  assert.match(governingClause('jp', { source: 'ru', target: 'jp' }, 'target'), /日本語版が優先する/)
  assert.match(governingClause('en', pair, 'equal'), /equally authentic/)
})

test('off, or a blank template, leaves the document unchanged', () => {
  const pair = { source: 'kr', target: 'en' } as const
  assert.deepEqual(withGoverningClause(source, pair, translated, 'off'), { blocks: source, translations: translated })
  assert.deepEqual(withGoverningClause(source, pair, undefined, 'target'), { blocks: source, translations: undefined })
})

test('.docx: the clause is the last row, each language in its own column', async () => {
  const pair = { source: 'kr', target: 'en' } as const
  const { blocks, translations } = withGoverningClause(source, pair, translated, 'target')
  const xml = await xmlOf(await buildBilingualDoc(blocks, pair, translations))
  const rows = xml.split('<w:tr>').slice(1)
  const last = rows[rows.length - 1]!
  const cells = last.split('<w:tc>').slice(1).map(textOf).filter(Boolean)
  assert.deepEqual(cells, [governingClause('kr', pair, 'target'), governingClause('en', pair, 'target')])
  assert.ok(textOf(rows[0]!).includes('제1조'), 'original rows keep their place')
})

test('.docx without the clause has no clause row', async () => {
  const pair = { source: 'en', target: 'ru' } as const
  const xml = await xmlOf(await buildBilingualDoc(source, pair, translated))
  assert.doesNotMatch(textOf(xml), /This Agreement is made in|Настоящий Договор составлен/)
})

test('.html output carries the clause too', () => {
  const pair = { source: 'jp', target: 'en' } as const
  const { blocks, translations } = withGoverningClause(source, pair, translated, 'equal')
  const html = buildBilingualHtml(blocks, pair, translations)
  assert.ok(html.includes(governingClause('jp', pair, 'equal')))
  assert.ok(html.includes(governingClause('en', pair, 'equal')))
})

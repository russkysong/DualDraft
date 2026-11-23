import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { extractDocxBlocks, type SourceBlock } from '../../src/document-extract.ts'
import { paragraphIndentation, paragraphIndentCss } from '../../src/indentation.ts'
import { buildBilingualDoc } from '../../src/bilingual.ts'
import { buildBilingualHtml } from '../../src/bilingual-html.ts'
import { newRecoveryRecord } from '../../src/review-storage.ts'
import { cloneBlocks } from '../../src/review-model.ts'
import { needsRules } from '../fixtures/private-parts.mts'

const pair = { source: 'en', target: 'kr' } as const
const source: SourceBlock[] = [
  { kind: 'paragraph', text: 'Payment after delivery.', marker: '(a)', indent: 2, paragraphIndent: { left: 700, right: 80, hanging: 200 } },
  { kind: 'paragraph', text: 'Final paragraph.', paragraphIndent: { left: 300, firstLine: 140 } },
  { kind: 'table', rows: [['USD 12500', '30 days']] },
]
const target: SourceBlock[] = [{ kind: 'paragraph', text: '인도 후 지급.' }, { kind: 'paragraph', text: '마지막 문단.' }, { kind: 'table', rows: [['USD 12500', '30일']] }]
const xmlOf = async (blob: Blob) => (await JSZip.loadAsync(await blob.arrayBuffer())).file('word/document.xml')!.async('string')

test('DOCX import keeps exact direct offsets rather than rounding them to outline depth', () => {
  const blocks = extractDocxBlocks('<w:document><w:body><w:p><w:pPr><w:ind w:start="700" w:end="80" w:hanging="200"/></w:pPr><w:r><w:t>Text</w:t></w:r></w:p></w:body></w:document>')
  assert.ok(blocks[0].kind === 'paragraph')
  assert.deepEqual(blocks[0].paragraphIndent, { left: 700, right: 80, hanging: 200 })
})

test('shared resolver caps direct formatting; flat mode never mutates source', () => {
  const before = structuredClone(source)
  assert.deepEqual(paragraphIndentation(source[0]), { left: 360, right: 80, hanging: 180 })
  assert.deepEqual(paragraphIndentation({ kind: 'paragraph', text: '• Nested', indent: 2 }), { left: 360, hanging: 180 })
  assert.equal(paragraphIndentation(source[0], 'none'), undefined)
  assert.equal(paragraphIndentCss(source[0]), 'margin-left:18pt;margin-right:4pt;text-indent:-9pt;')
  assert.equal(paragraphIndentCss(source[0], 'none'), '')
  assert.deepEqual(source, before)
})

test('both DOCX columns and skeletons follow the selected mode, preserving text and tables', needsRules, async () => {
  for (const translations of [target, undefined]) {
    const original = await xmlOf(await buildBilingualDoc(source, pair, translations, 'original'))
    const flat = await xmlOf(await buildBilingualDoc(source, pair, translations, 'none'))
    assert.equal((original.match(/w:left="360"/g) ?? []).length, 2)
    assert.equal((original.match(/w:hanging="180"/g) ?? []).length, 2)
    assert.equal((original.match(/w:firstLine="60"/g) ?? []).length, 2)
    assert.doesNotMatch(flat, /<w:ind\b/)
    assert.deepEqual(flat.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g), original.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g))
    assert.equal((flat.match(/<w:tbl>/g) ?? []).length, (original.match(/<w:tbl>/g) ?? []).length)
  }
})

test('HTML applies source indentation on both sides and preserves markers when flattened', needsRules, () => {
  const original = buildBilingualHtml(source, pair, target, 'original')
  const flat = buildBilingualHtml(source, pair, target, 'none')
  assert.equal((original.match(/margin-left:18pt/g) ?? []).length, 2)
  assert.doesNotMatch(flat, /margin-left:/)
  assert.equal((flat.match(/\(a\)/g) ?? []).length, 2)
  assert.match(flat, /Payment after delivery\./)
  assert.match(flat, /인도 후 지급\./)
})

test('review recovery retains indentation choice with a compatible default', () => {
  const input = { fileName: 'review.docx', outputBase: 'review', pair, sourceBlocks: source, draftBlocks: target, originalDraftBlocks: target, reviewed: [] }
  assert.equal(newRecoveryRecord({ ...input, indentation: 'none' }).indentation, 'none')
  assert.equal(newRecoveryRecord(input).indentation, 'original')
  const cloned = cloneBlocks(source)
  assert.ok(cloned[0].kind === 'paragraph')
  cloned[0].paragraphIndent!.left = 0
  assert.ok(source[0].kind === 'paragraph')
  assert.equal(source[0].paragraphIndent!.left, 700)
})

test('explicit zero overrides inferred bullets; invalid direct offsets are ignored', () => {
  const doc = '<w:document><w:body><w:p><w:pPr><w:ind w:left="0" w:firstLine="120" w:hanging="80"/></w:pPr><w:r><w:t>• Item</w:t></w:r></w:p><w:p><w:pPr><w:ind w:left="999999999999999999" w:hanging="-20"/></w:pPr><w:r><w:t>Text</w:t></w:r></w:p></w:body></w:document>'
  const blocks = extractDocxBlocks(doc)
  assert.deepEqual(paragraphIndentation(blocks[0]), { left: 0, hanging: 0 })
  assert.ok(blocks[1].kind === 'paragraph')
  assert.equal(blocks[1].paragraphIndent, undefined)
})

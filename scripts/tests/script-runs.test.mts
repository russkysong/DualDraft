import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { segmentByScript } from '../../src/langs.ts'
import { buildBilingualDoc } from '../../src/bilingual.ts'
import { paragraphsToBlocks } from '../../src/document-extract.ts'
import { needsRules } from '../fixtures/private-parts.mts'

const kinds = (s: string): string[] => segmentByScript(s).map((x) => (x.cjk ? 'C' : 'L') + ':' + x.text)

test('segmentByScript splits by script; whitespace attaches to its run', () => {
  assert.deepEqual(kinds('제1조'), ['C:제', 'L:1', 'C:조'])
  assert.deepEqual(kinds('2026년'), ['L:2026', 'C:년'])
  assert.deepEqual(kinds('Hello'), ['L:Hello'])
  assert.deepEqual(kinds('안녕 하세요'), ['C:안녕 하세요']) // space attaches → one CJK run
  assert.deepEqual(kinds('カナ123'), ['C:カナ', 'L:123']) // kana counts as CJK (Japanese)
})

test('built KO docx sizes Korean glyphs at 16 (8pt) and digits/symbols at 18 (9pt)', needsRules, async () => {
  const blob = await buildBilingualDoc(paragraphsToBlocks(['제1조 10% 항목']), { source: 'kr', target: 'en' })
  const zip = await JSZip.loadAsync(Buffer.from(await blob.arrayBuffer()))
  const xml = await zip.file('word/document.xml')!.async('string')
  assert.ok(xml.includes('<w:sz w:val="16"/>'), 'expected Batang 8pt runs (Korean glyphs)')
  assert.ok(xml.includes('<w:sz w:val="18"/>'), 'expected TNR 9pt runs (digits / %)')
})

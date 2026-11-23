// Malformed-file fixtures: real JSZip archives and hostile XML through the
// same entry points the app uses, locking in the 72d0f2f import hardening.
// (PDF fixtures live out of reach here: src/pdf.ts loads its worker through
// Vite-only specifiers, so it only runs in the browser build.)
import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { assertZipBudget, MAX_ZIP_ENTRIES, MAX_HWPX_SECTIONS } from '../../src/import-limits.ts'
import { extractDocxBlocks, extractHwpxBlocks } from '../../src/document-extract.ts'

test('a real zip with too many entries is rejected', async () => {
  const zip = new JSZip()
  for (let i = 0; i <= MAX_ZIP_ENTRIES; i++) zip.file(`f${i}.xml`, 'x')
  const loaded = await JSZip.loadAsync(await zip.generateAsync({ type: 'arraybuffer' }))
  assert.throws(() => assertZipBudget(loaded), /too many entries/)
})

test('a real zip within budget passes', async () => {
  const zip = new JSZip()
  zip.file('word/document.xml', '<w:document><w:body></w:body></w:document>')
  const loaded = await JSZip.loadAsync(await zip.generateAsync({ type: 'arraybuffer' }))
  assert.doesNotThrow(() => assertZipBudget(loaded))
})

test('an HWPX with too many sections is rejected before parsing', () => {
  const sections = Array.from({ length: MAX_HWPX_SECTIONS + 1 }, () => '<hp:sec></hp:sec>')
  assert.throws(() => extractHwpxBlocks(sections), /too many sections/)
})

test('garbage XML extracts to nothing instead of crashing', () => {
  assert.deepEqual(extractDocxBlocks('not xml at all >>> <w:p'), [])
  assert.deepEqual(extractHwpxBlocks(['<<<>>>']), [])
})

test('truncated DOCX XML (unclosed table) does not hang or crash', () => {
  const truncated = '<w:document><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>x</w:t>'
  assert.doesNotThrow(() => extractDocxBlocks(truncated))
})

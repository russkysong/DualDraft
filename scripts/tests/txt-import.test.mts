import assert from 'node:assert/strict'
import test from 'node:test'
import { extractTxtBlocks, decodeTxt } from '../../src/document-extract.ts'
import { validateImportFile } from '../../src/file-meta.ts'

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer

test('.txt files pass import validation', () => {
  const v = validateImportFile({ name: '설교.txt', size: 1024 })
  assert.deepEqual(v, { ok: true, ext: 'txt' })
})

test('blank-line-separated txt splits into paragraphs, wrapped lines rejoin', () => {
  const txt = '로마서 8:18-25 기다림 2004. 4. 7.\n\n \n\n첫째 문단의 앞부분과\n이어지는 뒷부분.\n\n둘째 문단.\n'
  const blocks = extractTxtBlocks(enc(txt))
  assert.deepEqual(
    blocks.map((b) => (b.kind === 'paragraph' ? b.text : '')),
    ['로마서 8:18-25 기다림 2004. 4. 7.', '첫째 문단의 앞부분과 이어지는 뒷부분.', '둘째 문단.'],
  )
})

test('txt with no blank lines treats each line as a paragraph', () => {
  const blocks = extractTxtBlocks(enc('첫째 문단.\n둘째 문단.\n셋째 문단.'))
  assert.equal(blocks.length, 3)
  assert.deepEqual(blocks[1], { kind: 'paragraph', text: '둘째 문단.' })
})

test('EUC-KR txt decodes without mojibake', () => {
  // "기다림" in EUC-KR (invalid as UTF-8, so the fallback must fire).
  const bytes = new Uint8Array([0xb1, 0xe2, 0xb4, 0xd9, 0xb8, 0xb2])
  assert.equal(decodeTxt(bytes.buffer), '기다림')
})

test('UTF-16LE BOM txt decodes via its BOM', () => {
  const s = '기다림'
  const bytes = new Uint8Array(2 + s.length * 2)
  bytes[0] = 0xff
  bytes[1] = 0xfe
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    bytes[2 + i * 2] = c & 0xff
    bytes[3 + i * 2] = c >> 8
  }
  assert.equal(decodeTxt(bytes.buffer), s)
})

test('CRLF txt with blank-line separation splits correctly', () => {
  const blocks = extractTxtBlocks(enc('첫째 문단.\r\n\r\n둘째 줄과\r\n이어지는 줄.\r\n'))
  assert.deepEqual(
    blocks.map((b) => (b.kind === 'paragraph' ? b.text : '')),
    ['첫째 문단.', '둘째 줄과 이어지는 줄.'],
  )
})

test('UTF-8 BOM does not leak into the first paragraph', () => {
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('로마서 8:18')])
  const blocks = extractTxtBlocks(bom.buffer as ArrayBuffer)
  assert.deepEqual(blocks, [{ kind: 'paragraph', text: '로마서 8:18' }])
})

test('a huge blank-line chunk is split on sentence boundaries', () => {
  const sentence = 'The Parties agree that this clause remains binding. '
  const blob = sentence.repeat(120) // ~6k chars, one blank-line "paragraph"
  const blocks = extractTxtBlocks(enc(blob))
  assert.ok(blocks.length >= 2, `expected split, got ${blocks.length}`)
  assert.ok(
    blocks.every((b) => b.kind === 'paragraph' && b.text.length <= 2500),
    `oversized piece: ${blocks.map((b) => (b.kind === 'paragraph' ? b.text.length : 0)).join(',')}`,
  )
  const joined = blocks.map((b) => (b.kind === 'paragraph' ? b.text : '')).join(' ')
  assert.equal(joined.replace(/\s+/g, ' ').trim().slice(0, 40), blob.replace(/\s+/g, ' ').trim().slice(0, 40))
})

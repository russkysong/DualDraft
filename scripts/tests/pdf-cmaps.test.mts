import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { extractParagraphsFromPdf } from '../../src/pdf.ts'
import { detectLang } from '../../src/langs.ts'

function hangulCount(blocks: Awaited<ReturnType<typeof extractParagraphsFromPdf>>): number {
  let n = 0
  for (const b of blocks) {
    const text = b.kind === 'paragraph' ? b.text : b.rows.flat().join('')
    n += text.match(/[가-힣]/g)?.length ?? 0
  }
  return n
}

test('pdf.ts requests packed Adobe CMaps (CID Korean/Japanese)', async () => {
  const src = await readFile(new URL('../../src/pdf.ts', import.meta.url), 'utf8')
  assert.match(src, /cMapPacked:\s*true/)
  assert.match(src, /cMapUrl/)
  assert.match(src, /\/cmaps\//)
  assert.match(src, /getOrInsertComputed/)
  assert.match(src, /sumPrecise/)
})

test('dev server and site build expose /cmaps for the browser PDF path', async () => {
  const vite = await readFile(new URL('../../vite.config.ts', import.meta.url), 'utf8')
  const pkg = await readFile(new URL('../../package.json', import.meta.url), 'utf8')
  assert.match(vite, /\/cmaps/)
  assert.match(vite, /pdfjs-dist/)
  assert.match(pkg, /pdfjs-dist\/cmaps/)
})

// Local bilingual handout: Korean is CID (Adobe-Korea1). Without a filesystem
// cMapUrl, DualDraft kept Cyrillic and dropped every Hangul glyph.
const HANDOUT = join(
  homedir(),
  'Development/99 archive/21-teaching/21.01-comparison-law',
  '한국-러시아 관세법 비교 — 통역사 메모 (handout).pdf',
)

test('CID-encoded Korean in a mixed KR/RU PDF is not dropped', async (t) => {
  if (!existsSync(HANDOUT)) {
    t.skip('corpus handout is not on this machine')
    return
  }
  const bytes = await readFile(HANDOUT)
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const blocks = await extractParagraphsFromPdf(buf)
  const hangul = hangulCount(blocks)
  assert.ok(hangul >= 50, `expected Hangul from CID font, got ${hangul}`)
})

const LITERARY_ML = join(homedir(), 'Downloads', '문학_텍스트를_활용한_머신러.pdf')

test('Korean academic PDF that opens in English still detects as Korean', async (t) => {
  if (!existsSync(LITERARY_ML)) {
    t.skip('corpus PDF is not on this machine')
    return
  }
  const bytes = await readFile(LITERARY_ML)
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const blocks = await extractParagraphsFromPdf(buf)
  const sample = blocks
    .map((b) => (b.kind === 'paragraph' ? b.text : b.rows.flat().join(' ')))
    .join(' ')
  assert.equal(detectLang(sample), 'kr')
})

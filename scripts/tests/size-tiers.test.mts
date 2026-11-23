/**
 * Size-tier gates — Free Hosted vs elevated (unlock / Local).
 * Canonical numbers: `_config/qa-size-tiers.md` / `src/size-tiers.ts`.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { validateImportFile } from '../../src/file-meta.ts'
import { assertExtractParagraphBudget } from '../../src/import-limits.ts'
import { assertPdfWorkBudget } from '../../src/pdf-limits.ts'
import {
  FREE_HOSTED_MAX_BYTES,
  FREE_HOSTED_MAX_PARAGRAPHS,
  FREE_HOSTED_MAX_PDF_PAGES,
  ELEVATED_MAX_BYTES,
  ELEVATED_MAX_PARAGRAPHS,
  ELEVATED_MAX_PDF_PAGES,
  setSizeEntitlement,
} from '../../src/size-tiers.ts'

test('Free Hosted rejects files over 5 MB with smaller-file guidance', () => {
  setSizeEntitlement('free_hosted')
  const ok = validateImportFile({ name: 'ok.pdf', size: FREE_HOSTED_MAX_BYTES })
  assert.equal(ok.ok, true)
  const over = validateImportFile({ name: 'big.pdf', size: FREE_HOSTED_MAX_BYTES + 1 })
  assert.equal(over.ok, false)
  if (!over.ok) {
    assert.match(over.message, /Free Hosted/)
    assert.match(over.message, /smaller file/)
  }
})

test('Elevated accepts large files up to 100 MB', () => {
  setSizeEntitlement('elevated')
  assert.equal(validateImportFile({ name: 'contract.pdf', size: 50 * 1024 * 1024 }).ok, true)
  const over = validateImportFile({ name: 'huge.pdf', size: ELEVATED_MAX_BYTES + 1 })
  assert.equal(over.ok, false)
  if (!over.ok) assert.match(over.message, /100\.0 MB/)
})

test('Free Hosted PDF page and paragraph caps', () => {
  setSizeEntitlement('free_hosted')
  assert.doesNotThrow(() =>
    assertPdfWorkBudget({ pages: FREE_HOSTED_MAX_PDF_PAGES, textItems: 0, blocks: 0 }),
  )
  assert.throws(
    () => assertPdfWorkBudget({ pages: FREE_HOSTED_MAX_PDF_PAGES + 1, textItems: 0, blocks: 0 }),
    /Free Hosted.*PDF pages/,
  )
  assert.doesNotThrow(() => assertExtractParagraphBudget(FREE_HOSTED_MAX_PARAGRAPHS))
  assert.throws(() => assertExtractParagraphBudget(FREE_HOSTED_MAX_PARAGRAPHS + 1), /Free Hosted.*paragraphs/)
})

test('Elevated PDF page and paragraph ceilings', () => {
  setSizeEntitlement('elevated')
  assert.doesNotThrow(() =>
    assertPdfWorkBudget({ pages: ELEVATED_MAX_PDF_PAGES, textItems: 0, blocks: 0 }),
  )
  assert.throws(
    () => assertPdfWorkBudget({ pages: ELEVATED_MAX_PDF_PAGES + 1, textItems: 0, blocks: 0 }),
    /too many pages/,
  )
  assert.doesNotThrow(() => assertExtractParagraphBudget(ELEVATED_MAX_PARAGRAPHS))
  assert.throws(() => assertExtractParagraphBudget(ELEVATED_MAX_PARAGRAPHS + 1), /too many paragraphs/)
})

test('Free Hosted byte cap applies to every supported extension', () => {
  setSizeEntitlement('free_hosted')
  const over = FREE_HOSTED_MAX_BYTES + 1
  for (const name of [
    'a.docx',
    'a.hwpx',
    'a.pdf',
    'a.txt',
    'a.html',
    'a.htm',
    'a.md',
    'a.markdown',
  ]) {
    const r = validateImportFile({ name, size: over })
    assert.equal(r.ok, false, name)
    if (!r.ok) assert.match(r.message, /Free Hosted/, name)
  }
  // Legacy binary formats are rejected by extension, not size.
  assert.deepEqual(validateImportFile({ name: 'legacy.doc', size: 100 }), {
    ok: false,
    message: 'Only .docx, .hwpx, .pdf, .txt, .html, and .md files are supported.',
  })
  assert.deepEqual(validateImportFile({ name: 'legacy.hwp', size: 100 }), {
    ok: false,
    message: 'Only .docx, .hwpx, .pdf, .txt, .html, and .md files are supported.',
  })
})


test('Free Hosted accepts ten PDF pages and rejects eleven before translation', () => {
  setSizeEntitlement('free_hosted')
  assert.doesNotThrow(() => assertPdfWorkBudget({ pages: 10, textItems: 0, blocks: 0 }))
  assert.throws(
    () => assertPdfWorkBudget({ pages: 11, textItems: 0, blocks: 0 }),
    /Free Hosted.*10 PDF pages/,
  )
})

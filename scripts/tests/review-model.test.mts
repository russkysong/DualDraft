import assert from 'node:assert/strict'
import test from 'node:test'
import type { SourceBlock } from '../../src/document-extract.ts'
import {
  applyRowRetranslation,
  cloneBlocks,
  isBlockEdited,
  replaceParagraphText,
  replaceTableCell,
  revertBlock,
  revertTableCell,
  visibleReviewIndices,
} from '../../src/review-model.ts'

const source: SourceBlock[] = [
  { kind: 'paragraph', text: '제1조 목적' },
  { kind: 'paragraph', text: '' },
  { kind: 'table', rows: [['갑', '을'], ['병', '정']] },
]
const original: SourceBlock[] = [
  { kind: 'paragraph', text: 'Article 1 Purpose' },
  { kind: 'paragraph', text: '' },
  { kind: 'table', rows: [['A', 'B'], ['C', 'D']] },
]

test('cloneBlocks deep-clones paragraph and table content', () => {
  const cloned = cloneBlocks(original)
  assert.deepEqual(cloned, original)
  assert.notEqual(cloned, original)
  assert.notEqual(cloned[2], original[2])
  if (cloned[2].kind !== 'table' || original[2].kind !== 'table') assert.fail('expected tables')
  assert.notEqual(cloned[2].rows, original[2].rows)
})

test('paragraph and cell replacement preserve source and surrounding shape', () => {
  const paragraphEdit = replaceParagraphText(original, 0, 'Edited article')
  const cellEdit = replaceTableCell(paragraphEdit, 2, 1, 0, 'Edited C')
  assert.equal(original[0].kind === 'paragraph' ? original[0].text : '', 'Article 1 Purpose')
  assert.equal(paragraphEdit[0].kind === 'paragraph' ? paragraphEdit[0].text : '', 'Edited article')
  assert.equal(cellEdit[2].kind === 'table' ? cellEdit[2].rows[1][0] : '', 'Edited C')
  assert.equal(cellEdit[2].kind === 'table' ? cellEdit[2].rows[0][1] : '', 'B')
})

test('edited state and revert work for paragraphs and table cells', () => {
  let draft = replaceParagraphText(original, 0, 'Edited article')
  assert.equal(isBlockEdited(draft[0], original[0]), true)
  draft = revertBlock(draft, original, 0)
  assert.equal(isBlockEdited(draft[0], original[0]), false)
  draft = replaceTableCell(draft, 2, 0, 1, 'Edited B')
  assert.equal(isBlockEdited(draft[2], original[2]), true)
  draft = revertTableCell(draft, original, 2, 0, 1)
  assert.equal(isBlockEdited(draft[2], original[2]), false)
})

test('visibleReviewIndices combines query, edited, reviewed, and blank filtering', () => {
  const draft = replaceParagraphText(original, 0, 'Edited article')
  const reviewed = new Set<number>([2])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: '', filter: 'all' }), [0, 2])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: 'edited', filter: 'all' }), [0])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: '', filter: 'edited' }), [0])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: '', filter: 'reviewed' }), [2])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: '', filter: 'needs-review' }), [0])
  assert.deepEqual(visibleReviewIndices({
    source, draft, original, reviewed, query: '', filter: 'issues', issueBlocks: new Set([0]),
  }), [0])
})

test('applyRowRetranslation replaces the draft and the row original, nothing else', () => {
  const edited = replaceParagraphText(original, 0, 'Edited article')
  const fresh: SourceBlock = { kind: 'paragraph', text: 'Article 1 (Purpose)' }
  const next = applyRowRetranslation(edited, original, 0, fresh)
  assert.equal(next.draft[0].kind === 'paragraph' ? next.draft[0].text : '', 'Article 1 (Purpose)')
  assert.equal(isBlockEdited(next.draft[0], next.original[0]), false)
  assert.deepEqual(next.draft[2], original[2])
  assert.equal(original[0].kind === 'paragraph' ? original[0].text : '', 'Article 1 Purpose')
  const freshTable: SourceBlock = { kind: 'table', rows: [['A2', 'B2'], ['C2', 'D2']] }
  const tableNext = applyRowRetranslation(original, original, 2, freshTable)
  assert.deepEqual(tableNext.draft[2], freshTable)
  assert.notEqual(tableNext.draft[2], freshTable)
  assert.throws(() => applyRowRetranslation(original, original, 0, freshTable), /changed kind/)
  assert.throws(() => applyRowRetranslation(original, original, 9, fresh), /Missing/)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import type { SourceBlock } from '../../src/document-extract.ts'
import type { LangPair } from '../../src/langs.ts'
import { reviewIssues } from '../../src/review-checks.ts'
import { needsRules } from '../fixtures/private-parts.mts'

const pair: LangPair = { source: 'en', target: 'kr' }

function paragraph(text: string): SourceBlock {
  return { kind: 'paragraph', text }
}

test('an empty target is a hard warning and not also a missing-number warning', () => {
  const issues = reviewIssues(
    [paragraph('The deposit is 100 won.')],
    [paragraph('')],
    pair,
  )
  assert.deepEqual(issues.map((issue) => issue.message), ['Empty translation'])
  assert.equal(issues[0].hard, true)
})

test('a missing number and a missing marker are hard warnings', needsRules, () => {
  const issues = reviewIssues(
    [paragraph('제1조 목적'), paragraph('The deposit is 100 won.')],
    [paragraph('Purpose'), paragraph('The deposit is due.')],
    { source: 'kr', target: 'en' },
  )
  assert.equal(issues.some((issue) => issue.hard && issue.message === 'Missing marker 제1조'), true)
  assert.equal(issues.some((issue) => issue.hard && issue.message === 'Missing number 100'), true)
})

test('a missing redaction label is a hard warning', () => {
  const issues = reviewIssues(
    [paragraph('[Person 1] signed the note.')],
    [paragraph('Someone signed the note.')],
    pair,
  )
  assert.equal(issues.some((issue) => issue.message === 'Missing redaction label [Person 1]'), true)
})

test('table warnings identify each affected cell even when their messages match', () => {
  const source: SourceBlock[] = [{ kind: 'table', rows: [['First clause', 'Second clause']] }]
  const draft: SourceBlock[] = [{ kind: 'table', rows: [['', '']] }]
  const issues = reviewIssues(source, draft, pair)
  assert.deepEqual(issues.filter(issue => issue.kind === 'empty'), [
    { blockIndex: 0, cell: { row: 1, column: 1 }, kind: 'empty', hard: true, message: 'Empty translation' },
    { blockIndex: 0, cell: { row: 1, column: 2 }, kind: 'empty', hard: true, message: 'Empty translation' },
  ])
})

test('the same missing number is reported once per location', () => {
  const issues = reviewIssues(
    [paragraph('Pay 100 now and 100 later.')],
    [paragraph('지금 지급하고 나중에 지급한다.')], pair,
  )
  assert.equal(issues.filter(issue => issue.message === 'Missing number 100').length, 1)
})

test('identical repeated rows with the same rendering are clean', () => {
  const source = [paragraph('force majeure clause'), paragraph('force majeure clause')]
  const draft = [paragraph('불가항력 조항'), paragraph('불가항력 조항')]
  assert.deepEqual(reviewIssues(source, draft, pair), [])
})

test('the same term rendered two ways is a possible inconsistency, not a hard error', () => {
  const source = [
    paragraph('The force majeure clause applies today.'),
    paragraph('The force majeure clause applies tomorrow.'),
  ]
  const draft = [
    paragraph('불가항력으로 처리한다.'),
    paragraph('포스마쥬어로 본다.'),
  ]
  const issues = reviewIssues(source, draft, pair)
  assert.equal(issues.length > 0, true)
  assert.equal(issues.every((issue) => issue.hard === false), true)
  assert.match(issues[0].message, /^Possible inconsistency: /)
})

test('a paraphrase that keeps one rendering is not a hard error', () => {
  const source = [
    paragraph('The force majeure clause applies today.'),
    paragraph('The force majeure clause applies tomorrow.'),
  ]
  const draft = [
    paragraph('불가항력으로 처리한다.'),
    paragraph('불가항력으로 인정한다.'),
  ]
  const issues = reviewIssues(source, draft, pair)
  assert.equal(issues.some((issue) => issue.hard), false)
  assert.equal(issues.some((issue) => issue.kind === 'inconsistency'), false)
})

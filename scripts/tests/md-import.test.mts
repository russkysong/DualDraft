import assert from 'node:assert/strict'
import test from 'node:test'
import { extractMdBlocks } from '../../src/md-extract.ts'
import { detectExt, validateImportFile } from '../../src/file-meta.ts'
import { initialOutputBase } from '../../src/output-name.ts'

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer

test('.md and .markdown pass import validation', () => {
  assert.deepEqual(validateImportFile({ name: 'notes.md', size: 1024 }), { ok: true, ext: 'md' })
  assert.deepEqual(validateImportFile({ name: 'README.markdown', size: 10 }), { ok: true, ext: 'md' })
  assert.equal(detectExt('Brief.MD'), 'md')
})

test('initialOutputBase strips .md / .markdown', () => {
  assert.equal(initialOutputBase('contract.md'), 'contract')
  assert.equal(initialOutputBase('notes.markdown'), 'notes')
})

test('ATX headings and paragraphs become blocks; inline markers strip', () => {
  const md = `# 계약서

이것은 **중요한** [조항](https://example.com)입니다.
`
  const blocks = extractMdBlocks(enc(md))
  assert.deepEqual(
    blocks.map((b) => (b.kind === 'paragraph' ? b.text : '')),
    ['계약서', '이것은 중요한 조항입니다.'],
  )
})

test('list items keep body without markers', () => {
  const blocks = extractMdBlocks(enc('- 첫번째\n* 두번째\n1. 세번째\n'))
  assert.deepEqual(
    blocks.map((b) => (b.kind === 'paragraph' ? b.text : '')),
    ['첫번째', '두번째', '세번째'],
  )
})

test('fenced code becomes one paragraph', () => {
  const md = 'Intro\n\n```\nline one\nline two\n```\n\nOutro\n'
  const blocks = extractMdBlocks(enc(md))
  assert.deepEqual(
    blocks.map((b) => (b.kind === 'paragraph' ? b.text : '')),
    ['Intro', 'line one line two', 'Outro'],
  )
})

test('GFM pipe tables become table blocks', () => {
  const md = `| 항목 | 내용 |
| --- | --- |
| 가 | 비밀유지 |
| 나 | **기간** |
`
  const blocks = extractMdBlocks(enc(md))
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0]!.kind, 'table')
  if (blocks[0]!.kind !== 'table') throw new Error('expected table')
  assert.deepEqual(blocks[0].rows, [
    ['항목', '내용'],
    ['가', '비밀유지'],
    ['나', '기간'],
  ])
})

test('YAML front matter is dropped', () => {
  const md = `---
title: Secret
---
# Visible
`
  const blocks = extractMdBlocks(enc(md))
  assert.deepEqual(blocks, [{ kind: 'paragraph', text: 'Visible' }])
})

test('hard-wrapped paragraph lines rejoin', () => {
  const md = '첫째 줄의\n이어지는 둘째 줄.\n\n다음 문단.\n'
  const blocks = extractMdBlocks(enc(md))
  assert.deepEqual(
    blocks.map((b) => (b.kind === 'paragraph' ? b.text : '')),
    ['첫째 줄의 이어지는 둘째 줄.', '다음 문단.'],
  )
})

test('snake_case and arithmetic survive inline-marker stripping', () => {
  const md = `See Contract_No_2024-01 and file_name_here.\n\nRate is 2*3*4 today.\n\nThe _emphasis_ and **bold** stay meaningful.\n`
  const blocks = extractMdBlocks(enc(md))
  assert.deepEqual(
    blocks.map((b) => (b.kind === 'paragraph' ? b.text : '')),
    [
      'See Contract_No_2024-01 and file_name_here.',
      'Rate is 2*3*4 today.',
      'The emphasis and bold stay meaningful.',
    ],
  )
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compile } from 'svelte/compiler'
import type { SourceBlock } from '../src/document-extract.ts'
import { visibleReviewIndices } from '../src/review-model.ts'

const workspace = readFileSync(new URL('../src/ReviewWorkspace.svelte', import.meta.url), 'utf8')
const settings = readFileSync(new URL('../src/qa-settings.svelte.ts', import.meta.url), 'utf8')

test('review workspace surfaces QA findings: Checks panel, Issues filter, per-row list', () => {
  assert.match(workspace, /import \{ qaSettings \} from '\.\/qa-settings\.svelte'/)
  assert.match(workspace, /qaFindings\(sourceBlocks, draftBlocks, qaOptions, qaCache\)/)
  assert.match(workspace, /<details class="qa-checks">/)
  assert.match(workspace, /aria-label="Glossary terms"/)
  assert.match(workspace, /aria-label="Patterns to keep"/)
  assert.match(workspace, /bind:value=\{qaSettings\.glossary\}/)
  assert.match(workspace, /bind:value=\{qaSettings\.patterns\}/)
  assert.match(workspace, /Issues · \{issueCount\}/)
  assert.match(workspace, /issueBlocks,\n {2}\}\)\)/)
  assert.match(workspace, /<li class="review-issue severity-\{issue\.severity\}">/)
  assert.match(workspace, /Row \{displayRow\}: \{issue\.message\}/)
  assert.match(workspace, /\{issueWhere\(issue\)\}/)
  assert.match(workspace, /role="alert">Glossary line \{error\.line\}/)
  assert.doesNotThrow(() => compile(workspace, { filename: 'ReviewWorkspace.svelte', generate: 'client' }))
})

test('QA settings stay in memory only', () => {
  assert.match(settings, /export const qaSettings = \$state\(\{ glossary: '', patterns: '' \}\)/)
  assert.doesNotMatch(settings, /localStorage|indexedDB|sessionStorage|fetch\(/)
})

test('issues filter shows only rows with findings, and none without an issue set', () => {
  const source: SourceBlock[] = [
    { kind: 'paragraph', text: 'Pay 30 days.' },
    { kind: 'paragraph', text: 'Pay 40 days.' },
  ]
  const draft: SourceBlock[] = [
    { kind: 'paragraph', text: '31일 지급.' },
    { kind: 'paragraph', text: '40일 지급.' },
  ]
  const base = { source, draft, original: draft, reviewed: new Set<number>(), query: '' }
  assert.deepEqual(visibleReviewIndices({ ...base, filter: 'issues', issueBlocks: new Set([0]) }), [0])
  assert.deepEqual(visibleReviewIndices({ ...base, filter: 'issues' }), [])
  assert.deepEqual(visibleReviewIndices({ ...base, filter: 'all', issueBlocks: new Set([0]) }), [0, 1])
})

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const appUrl = new URL('../src/App.svelte', import.meta.url)

test('App owns review state, recovery, and the focused workspace', async () => {
  const source = await readFile(appUrl, 'utf8')
  assert.match(source, /import ReviewWorkspace from '\.\/ReviewWorkspace\.svelte'/)
  assert.match(source, /originalReviewBlocks/)
  assert.match(source, /reviewedBlocks/)
  assert.match(source, /loadReviewRecovery/)
  assert.match(source, /saveReviewRecovery/)
  assert.match(source, /clearReviewRecovery/)
  assert.match(source, /<ReviewWorkspace/)
  assert.doesNotMatch(source, /aria-label="Translation of paragraph/)
})

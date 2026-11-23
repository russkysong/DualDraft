import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { compile } from 'svelte/compiler'

const componentUrl = new URL('../../src/ReviewWorkspace.svelte', import.meta.url)

test('review workspace compiles and preserves the paired-row accessibility contract', async () => {
  const source = await readFile(componentUrl, 'utf8')
  assert.match(source, /<h2[^>]*>Review your draft<\/h2>/)
  assert.match(source, /Row \{displayRow\} · Source/)
  assert.match(source, /Row \{displayRow\} ·/)
  assert.match(source, /aria-label="Draft translation for row \{displayRow\}"/)
  assert.match(source, /Issues · \{issueCount\}/)
  assert.match(source, /Table row \{issue.cell.row\}, column \{issue.cell.column\}/)
  assert.doesNotMatch(source, />\s*Translation of row/)
  assert.doesNotThrow(() => compile(source, { filename: 'ReviewWorkspace.svelte', generate: 'client' }))
})

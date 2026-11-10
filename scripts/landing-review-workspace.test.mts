import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const landingUrl = new URL('../landing/index.html', import.meta.url)

test('landing page accurately presents the in-browser review workspace', async () => {
  const html = await readFile(landingUrl, 'utf8')
  assert.match(html, /03 Review/)
  assert.match(html, /Search, filter, edit, and revert/)
  assert.match(html, /temporary recovery copy stays only in this browser/i)
  assert.doesNotMatch(html, /<h3>Review in Word<\/h3>/)
  assert.doesNotMatch(html, /Post-edit the translation column in Word, as usual\./)
})

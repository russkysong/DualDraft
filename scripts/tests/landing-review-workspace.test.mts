import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const landingUrl = new URL('../../landing/index.html', import.meta.url)

test('landing page accurately presents the in-browser review workspace', async () => {
  const html = await readFile(landingUrl, 'utf8')
  assert.match(html, /<strong>Review before download<\/strong>/)
  assert.match(html, /Search, filter, edit, or revert paired rows\./)
  assert.match(html, /Review edits stay in your tab\./)
  assert.match(html, /Optional recovery keeps a copy on this device for up to 24 hours and clears it after download or discard\./)
  assert.doesNotMatch(html, /<h3>Review in Word<\/h3>/)
  assert.doesNotMatch(html, /Post-edit the translation column in Word, as usual\./)
})

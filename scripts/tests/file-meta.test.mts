import assert from 'node:assert/strict'
import test from 'node:test'
import { detectExt, formatBytes } from '../../src/file-meta.ts'

test('detectExt reads the extension case-insensitively', () => {
  assert.equal(detectExt('Report.DOCX'), 'docx')
  assert.equal(detectExt('보고서.hwpx'), 'hwpx')
  assert.equal(detectExt('brief.pdf'), 'pdf')
  assert.equal(detectExt('page.HTML'), 'html')
  assert.equal(detectExt('page.htm'), 'html')
  assert.equal(detectExt('notes.md'), 'md')
  assert.equal(detectExt('README.markdown'), 'md')
  assert.equal(detectExt('photo.png'), null)
  assert.equal(detectExt('noext'), null)
})

test('formatBytes is human-readable', () => {
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(1024), '1.0 KB')
  assert.equal(formatBytes(1536), '1.5 KB')
  assert.equal(formatBytes(1048576), '1.0 MB')
})

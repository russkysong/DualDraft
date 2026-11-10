import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const appUrl = new URL('../src/App.svelte', import.meta.url)
const detailUrl = new URL('../src/JobDetail.svelte', import.meta.url)

test('multi-file cancel aborts translation and skeleton is wired', async () => {
  const app = await readFile(appUrl, 'utf8')
  const detail = await readFile(detailUrl, 'utf8')

  assert.match(app, /const translateAborters = new Map/)
  assert.match(app, /signal: ab\.signal/)
  assert.match(app, /function cancelJob\(id: string\)/)
  assert.match(app, /onCancel=\{\(\) => cancelJob\(ej\.id\)\}/)
  assert.match(app, /onSkeleton=\{\(\) => skeletonJob\(ej\.id\)\}/)
  assert.match(app, /showPreview=\{false\}/)
  assert.match(app, /Translation cancelled\./)
  assert.match(app, /translateAborters\.get\(id\)\?\.abort\(\)/)

  assert.match(detail, /showPreview/)
  assert.match(detail, /showSkeleton/)
  assert.match(detail, /outputFormat/)
  assert.match(detail, /outputKind/)
  assert.match(detail, /\$\{pair\.source\}-\$\{pair\.target\}/)
  assert.match(detail, /outputKind === 'fast'/)
})

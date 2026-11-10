/**
 * Empty-state headline + Preview canvas structure.
 *
 * Drives the shipped sources (App.svelte, landing mock) — not a re-implementation.
 * Layout overflow is covered by scripts/preview-layout-proof.mjs (headless Chrome).
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const appUrl = new URL('../src/App.svelte', import.meta.url)
const landingUrl = new URL('../landing/index.html', import.meta.url)
const reviewUrl = new URL('../src/ReviewWorkspace.svelte', import.meta.url)

const OLD_HEADLINE = /Drop the original,\s*get the draft beside it/i

test('empty-state drop headline is short upload copy, not marketing slogan', async () => {
  const source = await readFile(appUrl, 'utf8')
  // Drag idle copy in the single-doc empty state.
  assert.match(source, /drop-main.*Drop a document/)
  assert.doesNotMatch(source, OLD_HEADLINE)
  // Drag-active copy stays terse.
  assert.match(source, /Drop to add/)
})

test('landing product mock uses the same empty-state headline', async () => {
  const html = await readFile(landingUrl, 'utf8')
  assert.match(html, /class="m">Drop a document</)
  assert.doesNotMatch(html, OLD_HEADLINE)
})

test('preview section keeps sample rows, dismiss, and two-column cells', async () => {
  const source = await readFile(appUrl, 'utf8')
  assert.match(source, /section class="preview"/)
  assert.match(source, /onclick=\{clearPreview\}/)
  assert.match(source, /preview-cell src/)
  assert.match(source, /preview-cell tgt/)
  assert.match(source, /function clearPreview\(\)/)
  assert.match(source, /async function runPreview\(\)/)
  assert.match(source, /function pickPreviewSample\(\)/)
})

test('preview run wires the same progress/ETA loading path as full translate', async () => {
  const app = await readFile(appUrl, 'utf8')
  const detail = await readFile(new URL('../src/JobDetail.svelte', import.meta.url), 'utf8')
  const timing = await readFile(new URL('../src/progress-timing.ts', import.meta.url), 'utf8')

  // runPreview seeds work-only progress + samples and hooks onProgress/onItem.
  assert.match(app, /async function runPreview\(\)[\s\S]*?countTranslationWork\(sample\)/)
  assert.match(app, /async function runPreview\(\)[\s\S]*?progress = \{ done: 0, total: workTotal \}/)
  assert.match(app, /async function runPreview\(\)[\s\S]*?onProgress:/)
  assert.match(app, /async function runPreview\(\)[\s\S]*?onItem:/)
  assert.match(app, /async function runPreview\(\)[\s\S]*?startElapsedTicker\(\)/)
  assert.match(app, /resolveEtaMs/)
  assert.match(app, /countTranslationWork/)

  // Loading center shows for preview, not only full translate.
  assert.match(detail, /\(translating \|\| previewing\) && progress/)
  assert.match(detail, /previewing \? 'Previewing'/)
  assert.match(detail, /expect about \{etaDisplay\}/)
  // Ring uses time+ETA blended displayPct, not frozen done/total alone.
  assert.match(detail, /ringPct = displayPct/)
  assert.match(detail, /of ETA/)

  // Baseline prior + time-based ring are real shipped code, not stubs.
  assert.match(timing, /export function baselineRemainingMs/)
  assert.match(timing, /export function resolveEtaMs/)
  assert.match(timing, /export function displayProgressPct/)
  assert.match(app, /displayProgressPct/)
})

test('preview grid matches review minmax(0,…) pattern so long text can shrink', async () => {
  const app = await readFile(appUrl, 'utf8')
  const review = await readFile(reviewUrl, 'utf8')

  // Review workspace is the known-good two-column pattern.
  assert.match(
    review,
    /grid-template-columns:\s*minmax\(0,\s*[^)]+\)\s+\S+\s+minmax\(0,\s*[^)]+\)/,
  )

  // Preview must use the same shrinkable columns (the pre-fix fr-only track
  // let long source/translation blow past the canvas).
  assert.match(
    app,
    /\.preview-row\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*[^)]+\)\s+\S+\s+minmax\(0,\s*[^)]+\)/,
  )
  assert.match(app, /\.preview-cell\s*\{[\s\S]*?min-width:\s*0/)
  assert.match(app, /\.preview-cell\s*\{[\s\S]*?overflow-wrap:\s*anywhere/)
  // Mobile stack still collapses to one column.
  assert.match(
    app,
    /@media \(max-width: 640px\)[\s\S]*?\.preview-row\s*\{[\s\S]*?grid-template-columns:\s*1fr/,
  )
})

test('loaded To-select shows the repaired target when source would collide', async () => {
  const source = await readFile(appUrl, 'utf8')
  assert.match(source, /title="Target language"[\s\S]*?value=\{effectiveTarget\}/)
  assert.match(source, /selected=\{id === effectiveTarget\}/)
  assert.match(source, /pairFallbackTarget\(effectiveSource\)/)
  assert.match(
    source,
    /targetChoice === effectiveSource[\s\S]*?Source and target match — the target falls back to \{LANGS\[effectiveTarget\]\.label\}/,
  )
})

test('zip parse errors stay user-facing and never include a JSZip URL', async () => {
  const source = await readFile(appUrl, 'utf8')
  assert.match(source, /central directory\|is this a zip file/)
  assert.match(source, /This file isn't a valid \.docx or \.hwpx\./)
  assert.doesNotMatch(source, /stuk\.github\.io/)
})

test('empty loaded file names missing text instead of asking for a drop', async () => {
  const source = await readFile(appUrl, 'utf8')
  assert.match(source, /This file has no translatable text\./)
  assert.match(source, /fileName \|\| currentFile/)
  assert.match(source, /Drop a \.docx, \.hwpx, \.pdf, \.txt, \.html, or \.md first\./)
})

test('expanded multi-file lane shows the job error banner', async () => {
  const source = await readFile(appUrl, 'utf8')
  assert.match(
    source,
    /ej\.status === 'error' && ej\.error[\s\S]*?class="error"[\s\S]*?\{ej\.error\}/,
  )
})

test('faint text tokens match muted ink so micro-copy meets AA', async () => {
  const css = await readFile(new URL('../src/app.css', import.meta.url), 'utf8')
  const landing = await readFile(landingUrl, 'utf8')
  const app = await readFile(appUrl, 'utf8')

  assert.match(css, /--text-muted:\s*#6f6c62/)
  assert.match(css, /--text-faint:\s*#6f6c62/)
  assert.doesNotMatch(css, /--text-faint:\s*#9b988d/)

  assert.match(landing, /--faint:\s*#6f6c62/)
  assert.match(landing, /--d-faint:\s*#6f6c62/)
  assert.doesNotMatch(landing, /--faint:\s*#9b988d/)
  assert.doesNotMatch(landing, /--d-faint:\s*#9b988d/)

  assert.match(app, /\.build-stamp\s*\{[\s\S]*?color:\s*var\(--text-faint\)/)
  assert.doesNotMatch(app, /var\(--faint,\s*#999\)/)
})

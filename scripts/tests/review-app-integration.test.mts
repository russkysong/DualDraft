import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { isBlockEdited } from '../../src/review-model'
import { applyBlockTranslations, collectBlockTranslatables, countCompletedTranslationWork, countTranslationWork, translateBlocks } from '../../src/engine'

const appUrl = new URL('../../src/App.svelte', import.meta.url)

// Exercise the actual app handlers without introducing a browser-test dependency.
async function appHandlers(names: string[], state: Record<string, unknown>) {
  const source = (await readFile(appUrl, 'utf8')).split('<script lang="ts">')[1].split('</script>')[0]
  const ast = ts.createSourceFile('App.ts', source, ts.ScriptTarget.Latest, true)
  const handlers = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ''))
  assert.equal(handlers.length, names.length)
  runInNewContext(ts.transpileModule(handlers.map((node) => node.getText(ast)).join('\n'), {}).outputText, state)
  return state as Record<string, any>
}

test('export keeps the draft editable and allows exporting a subsequent correction', async () => {
  const downloads: string[] = []
  const state = await appHandlers(['downloadReviewed'], {
    reviewBlocks: [{ kind: 'paragraph', text: 'First draft' }],
    blocks: [{ kind: 'paragraph', text: 'Original' }], pair: { source: 'en', target: 'kr' },
    reviewedBlocks: new Set([0]), outputBase: 'sample', outputFormat: 'html', mtModeChoice: 'quality',
    jobPhase: 'review', error: null, recoveryTimer: null, recoveryEnabled: true,
    recoveryStatus: 'saved', pendingRecovery: {}, lastDownloadName: null,
    buildOutputBlob: async (_source: unknown, _pair: unknown, draft: { text: string }[]) => draft[0].text,
    outputFileName: () => 'sample.en-kr.html', translationOutputKind: () => 'translation',
    download: (body: string) => downloads.push(body), clearReviewRecovery: async () => {},
    errMessage: (error: Error) => error.message,
  })
  await state.downloadReviewed()
  assert.equal(state.jobPhase, 'review', 'export must return to the editable workspace')
  assert.equal(state.reviewedBlocks.has(0), true)
  assert.equal(state.recoveryEnabled, false)
  assert.equal(state.lastDownloadName, 'sample.en-kr.html')
  state.reviewBlocks[0].text = 'Corrected draft'
  await state.downloadReviewed()
  assert.deepEqual(downloads, ['First draft', 'Corrected draft'])
  state.buildOutputBlob = async () => { throw new Error('Build failed') }
  await state.downloadReviewed()
  assert.equal(state.jobPhase, 'review')
  assert.equal(state.reviewBlocks[0].text, 'Corrected draft')
  assert.match(state.error, /Build failed/)
})

test('canceling replacement preserves an edited review and its recovery copy', async () => {
  let cleared = false
  const draft = [{ kind: 'paragraph', text: 'Edited draft' }]
  const state = await appHandlers(['resetDoc'], {
    ...Object.fromEntries('currentFile outputBase detected blocks preview recoveryStatus pendingRecovery recoveryTimer error liveItems recentCompletions jobStartMs engineUsed floorUsed jobPhase lastDownloadName thumbUrl parseProgress translated paused'.split(' ').map((key) => [key, null])),
    reviewBlocks: draft, originalReviewBlocks: [{ kind: 'paragraph', text: 'Machine draft' }],
    reviewedBlocks: new Set([0]), fileName: 'sample.txt', recoveryEnabled: true,
    confirm: () => false, clearReviewRecovery: async () => { cleared = true },
    isBlockEdited,
  })
  state.resetDoc()
  assert.equal(state.fileName, 'sample.txt')
  assert.equal(state.reviewBlocks, draft)
  assert.equal(state.recoveryEnabled, true)
  assert.equal(cleared, false)
})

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

test('multi-file re-download retains marker and redaction passthroughs from the first export', async () => {
  const blocks = [{ kind: 'paragraph' as const, text: '(a)' }, { kind: 'table' as const, rows: [['[Person 1]', '', '(b)']] }]
  const job = { id: 'passthrough', blocks, pair: { source: 'en', target: 'kr' }, translated: new Map(), status: 'ready', outputBase: 'sample' }
  const downloads: string[][] = []
  const ctrl = { startRun() {}, endRun() {}, noteProgress() {}, noteEngine() {}, noteItem() {}, progress: null }
  const state = await appHandlers(['translateJob', 'downloadJob', 'replayTranslations'], {
    getJob: () => job, patchJob: (_id: string, patch: object) => Object.assign(job, patch), ctrlFor: () => ctrl,
    inFlight: new Set(['passthrough']), translateAborters: new Map(), AbortController,
    collectBlockTranslatables, countCompletedTranslationWork, countTranslationWork, translateBlocks, applyBlockTranslations,
    countTranslatables: (value: typeof blocks) => collectBlockTranslatables(value).length,
    buildOutputBlob: async (_source: unknown, _pair: unknown, draft: typeof blocks) => collectBlockTranslatables(draft),
    outputFileName: () => 'sample.en-kr.docx', translationOutputKind: () => 'translation', outputFormat: 'docx', mtModeChoice: 'quality', keepNames: true,
    download: (value: string[]) => downloads.push(value),
  })
  await state.translateJob('passthrough')
  assert.equal(job.status, 'done')
  await state.downloadJob('passthrough')
  assert.deepEqual(downloads[0], ['(a)', '[Person 1]', '', '(b)'])
  assert.deepEqual(downloads[1], downloads[0])
})

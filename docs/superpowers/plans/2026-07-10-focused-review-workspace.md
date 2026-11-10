# Focused Review Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the existing editable post-translation pane into a harmonized DualDraft review workspace with paired rows, search, filters, explicit review status, precise revert, opt-in device-local recovery, and a matching landing-page preview.

**Architecture:** Keep `blocks` immutable and `reviewBlocks` canonical in `App.svelte`. Move review rendering and interaction into one focused `ReviewWorkspace.svelte` component backed by pure review-model helpers and a small native IndexedDB recovery module; DOCX generation continues to consume the existing source and edited block arrays. The hosted single-document flow changes, while the downloaded multi-file lane and canonical DOCX format stay unchanged.

**Tech Stack:** Svelte 5 runes, TypeScript 6, native browser controls, native IndexedDB, Node test runner via `tsx`, Vite 8, existing `docx`/JSZip pipeline.

## Global Constraints

- Svelte 5 and existing project conventions only.
- No new dependencies.
- The source block array is immutable; only the shape-parallel draft array may change.
- Canonical DOCX grid remains `source | spacer | translation`; UI grid remains `1fr 12px 1fr`.
- Existing per-language font stacks and `lang-*` classes remain authoritative.
- Document content is never persisted silently and is never sent anywhere except the existing translation request path.
- Recovery is explicit opt-in, device-local, limited to one active hosted review, and expires after 24 hours.
- Download is never blocked by review status.
- The downloaded multi-file build remains out of scope.
- Production files remain under `src/` and `landing/`; stage outputs remain Markdown handoffs.
- Canonical remote is Codeberg; do not create or reference a GitHub remote.

---

### Task 1: Pure Review Model

**Files:**
- Create: `src/review-model.ts`
- Create: `scripts/review-model.test.mts`

**Interfaces:**
- Consumes: `SourceBlock` from `src/document-extract.ts`.
- Produces:
  - `type ReviewFilter = 'all' | 'edited' | 'reviewed' | 'needs-review'`
  - `cloneBlocks(blocks: SourceBlock[]): SourceBlock[]`
  - `isReviewableBlock(source: SourceBlock, draft: SourceBlock): boolean`
  - `isBlockEdited(draft: SourceBlock, original: SourceBlock): boolean`
  - `reviewText(block: SourceBlock): string`
  - `visibleReviewIndices(args: ReviewQuery): number[]`
  - `replaceParagraphText(blocks, blockIndex, value): SourceBlock[]`
  - `replaceTableCell(blocks, blockIndex, rowIndex, cellIndex, value): SourceBlock[]`
  - `revertBlock(blocks, original, blockIndex): SourceBlock[]`
  - `revertTableCell(blocks, original, blockIndex, rowIndex, cellIndex): SourceBlock[]`

- [ ] **Step 1: Write the failing review-model tests**

Create `scripts/review-model.test.mts`:

```ts
import assert from 'node:assert/strict'
import test from 'node:test'
import type { SourceBlock } from '../src/document-extract.ts'
import {
  cloneBlocks,
  isBlockEdited,
  replaceParagraphText,
  replaceTableCell,
  revertBlock,
  revertTableCell,
  visibleReviewIndices,
} from '../src/review-model.ts'

const source: SourceBlock[] = [
  { kind: 'paragraph', text: '제1조 목적' },
  { kind: 'paragraph', text: '' },
  { kind: 'table', rows: [['갑', '을'], ['병', '정']] },
]
const original: SourceBlock[] = [
  { kind: 'paragraph', text: 'Article 1 Purpose' },
  { kind: 'paragraph', text: '' },
  { kind: 'table', rows: [['A', 'B'], ['C', 'D']] },
]

test('cloneBlocks deep-clones paragraph and table content', () => {
  const cloned = cloneBlocks(original)
  assert.deepEqual(cloned, original)
  assert.notEqual(cloned, original)
  assert.notEqual(cloned[2], original[2])
  if (cloned[2].kind !== 'table' || original[2].kind !== 'table') assert.fail('expected tables')
  assert.notEqual(cloned[2].rows, original[2].rows)
})

test('paragraph and cell replacement preserve source and surrounding shape', () => {
  const paragraphEdit = replaceParagraphText(original, 0, 'Edited article')
  const cellEdit = replaceTableCell(paragraphEdit, 2, 1, 0, 'Edited C')
  assert.equal(original[0].kind === 'paragraph' ? original[0].text : '', 'Article 1 Purpose')
  assert.equal(paragraphEdit[0].kind === 'paragraph' ? paragraphEdit[0].text : '', 'Edited article')
  assert.equal(cellEdit[2].kind === 'table' ? cellEdit[2].rows[1][0] : '', 'Edited C')
  assert.equal(cellEdit[2].kind === 'table' ? cellEdit[2].rows[0][1] : '', 'B')
})

test('edited state and revert work for paragraphs and table cells', () => {
  let draft = replaceParagraphText(original, 0, 'Edited article')
  assert.equal(isBlockEdited(draft[0], original[0]), true)
  draft = revertBlock(draft, original, 0)
  assert.equal(isBlockEdited(draft[0], original[0]), false)
  draft = replaceTableCell(draft, 2, 0, 1, 'Edited B')
  assert.equal(isBlockEdited(draft[2], original[2]), true)
  draft = revertTableCell(draft, original, 2, 0, 1)
  assert.equal(isBlockEdited(draft[2], original[2]), false)
})

test('visibleReviewIndices combines query, edited, reviewed, and blank filtering', () => {
  const draft = replaceParagraphText(original, 0, 'Edited article')
  const reviewed = new Set<number>([2])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: '', filter: 'all' }), [0, 2])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: 'edited', filter: 'all' }), [0])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: '', filter: 'edited' }), [0])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: '', filter: 'reviewed' }), [2])
  assert.deepEqual(visibleReviewIndices({ source, draft, original, reviewed, query: '', filter: 'needs-review' }), [0])
})
```

- [ ] **Step 2: Run the test and verify it fails**

Run:

```bash
node --import tsx --test scripts/review-model.test.mts
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/review-model.ts`.

- [ ] **Step 3: Implement the pure review model**

Create `src/review-model.ts` with these exact types and behavior:

```ts
import type { SourceBlock } from './document-extract'

export type ReviewFilter = 'all' | 'edited' | 'reviewed' | 'needs-review'

export interface ReviewQuery {
  source: SourceBlock[]
  draft: SourceBlock[]
  original: SourceBlock[]
  reviewed: ReadonlySet<number>
  query: string
  filter: ReviewFilter
}

export function cloneBlocks(blocks: SourceBlock[]): SourceBlock[] {
  return blocks.map((block) =>
    block.kind === 'paragraph'
      ? { ...block, runs: block.runs?.map((run) => ({ ...run })) }
      : { kind: 'table', rows: block.rows.map((row) => [...row]) },
  )
}

export function reviewText(block: SourceBlock): string {
  return block.kind === 'paragraph' ? block.text : block.rows.flat().join('\n')
}

export function isReviewableBlock(source: SourceBlock, draft: SourceBlock): boolean {
  if (source.kind !== draft.kind) return false
  if (source.kind === 'table') return true
  return source.text.trim().length > 0 || (draft.kind === 'paragraph' && draft.text.trim().length > 0)
}

export function isBlockEdited(draft: SourceBlock, original: SourceBlock): boolean {
  if (draft.kind !== original.kind) return true
  if (draft.kind === 'paragraph' && original.kind === 'paragraph') return draft.text !== original.text
  if (draft.kind === 'table' && original.kind === 'table') {
    return draft.rows.some((row, r) => row.some((cell, c) => cell !== original.rows[r]?.[c]))
  }
  return true
}

export function visibleReviewIndices(args: ReviewQuery): number[] {
  const needle = args.query.trim().toLocaleLowerCase()
  const out: number[] = []
  for (let i = 0; i < args.source.length; i += 1) {
    const source = args.source[i]
    const draft = args.draft[i]
    const original = args.original[i]
    if (!source || !draft || !original || !isReviewableBlock(source, draft)) continue
    const edited = isBlockEdited(draft, original)
    const reviewed = args.reviewed.has(i)
    if (args.filter === 'edited' && !edited) continue
    if (args.filter === 'reviewed' && !reviewed) continue
    if (args.filter === 'needs-review' && reviewed) continue
    if (needle && !`${reviewText(source)}\n${reviewText(draft)}`.toLocaleLowerCase().includes(needle)) continue
    out.push(i)
  }
  return out
}

export function replaceParagraphText(blocks: SourceBlock[], blockIndex: number, value: string): SourceBlock[] {
  const next = cloneBlocks(blocks)
  const block = next[blockIndex]
  if (!block || block.kind !== 'paragraph') throw new Error('Expected paragraph review block')
  block.text = value
  return next
}

export function replaceTableCell(
  blocks: SourceBlock[],
  blockIndex: number,
  rowIndex: number,
  cellIndex: number,
  value: string,
): SourceBlock[] {
  const next = cloneBlocks(blocks)
  const block = next[blockIndex]
  if (!block || block.kind !== 'table' || block.rows[rowIndex]?.[cellIndex] === undefined) {
    throw new Error('Expected table review cell')
  }
  block.rows[rowIndex][cellIndex] = value
  return next
}

export function revertBlock(blocks: SourceBlock[], original: SourceBlock[], blockIndex: number): SourceBlock[] {
  const next = cloneBlocks(blocks)
  const source = original[blockIndex]
  if (!source) throw new Error('Missing original review block')
  next[blockIndex] = cloneBlocks([source])[0]
  return next
}

export function revertTableCell(
  blocks: SourceBlock[],
  original: SourceBlock[],
  blockIndex: number,
  rowIndex: number,
  cellIndex: number,
): SourceBlock[] {
  const originalBlock = original[blockIndex]
  if (!originalBlock || originalBlock.kind !== 'table' || originalBlock.rows[rowIndex]?.[cellIndex] === undefined) {
    throw new Error('Missing original table review cell')
  }
  return replaceTableCell(blocks, blockIndex, rowIndex, cellIndex, originalBlock.rows[rowIndex][cellIndex])
}
```

- [ ] **Step 4: Run the model test and full check**

Run:

```bash
node --import tsx --test scripts/review-model.test.mts
npm run check
```

Expected: all four tests PASS; `svelte-check` and TypeScript report 0 errors and 0 warnings.

- [ ] **Step 5: Commit the review model**

```bash
git add src/review-model.ts scripts/review-model.test.mts
git commit -m "feat: add review workspace model"
```

---

### Task 2: Opt-in Device-local Recovery

**Files:**
- Create: `src/review-storage.ts`
- Create: `scripts/review-storage.test.mts`

**Interfaces:**
- Consumes: `SourceBlock`, `LangPair`, and reviewed block indices.
- Produces:
  - `ReviewRecoveryRecord`
  - `newRecoveryRecord(input, now): ReviewRecoveryRecord`
  - `isRecoveryExpired(record, now): boolean`
  - `saveReviewRecovery(record): Promise<'saved' | 'unavailable'>`
  - `loadReviewRecovery(now): Promise<ReviewRecoveryRecord | null>`
  - `clearReviewRecovery(): Promise<void>`

- [ ] **Step 1: Write failing record and expiry tests**

Create `scripts/review-storage.test.mts`:

```ts
import assert from 'node:assert/strict'
import test from 'node:test'
import { isRecoveryExpired, newRecoveryRecord, RECOVERY_TTL_MS } from '../src/review-storage.ts'

test('new recovery records expire exactly 24 hours after creation', () => {
  const now = Date.UTC(2026, 6, 10, 12)
  const record = newRecoveryRecord({
    fileName: 'contract.txt',
    outputBase: 'contract',
    pair: { source: 'kr', target: 'en' },
    sourceBlocks: [{ kind: 'paragraph', text: '원문' }],
    draftBlocks: [{ kind: 'paragraph', text: 'draft' }],
    originalDraftBlocks: [{ kind: 'paragraph', text: 'draft' }],
    reviewed: [0],
  }, now)
  assert.equal(record.version, 1)
  assert.equal(record.expiresAt, now + RECOVERY_TTL_MS)
  assert.equal(isRecoveryExpired(record, record.expiresAt - 1), false)
  assert.equal(isRecoveryExpired(record, record.expiresAt), true)
})
```

- [ ] **Step 2: Run the test and verify it fails**

Run:

```bash
node --import tsx --test scripts/review-storage.test.mts
```

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/review-storage.ts`.

- [ ] **Step 3: Implement recovery records and IndexedDB operations**

Create `src/review-storage.ts` with one database (`dualdraft-review`), one object store (`active-review`), and one key (`active`). Export `RECOVERY_TTL_MS = 86_400_000`. `newRecoveryRecord` must return a version-1 record with `createdAt`, `expiresAt`, copied reviewed indices, and the supplied shape-parallel block arrays. `saveReviewRecovery` must return `'unavailable'` when `indexedDB` is missing or any open/write request fails. `loadReviewRecovery` must return `null` for missing, invalid-version, or expired records and call `clearReviewRecovery()` for expired records. `clearReviewRecovery` must resolve even when the database is unavailable.

Use this request helper so every IndexedDB operation has one error path:

```ts
function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}
```

Use this database opener:

```ts
function openReviewDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('dualdraft-review', 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('active-review')) {
        request.result.createObjectStore('active-review')
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'))
  })
}
```

Close the database in `finally` after every transaction. Never log record contents or errors.

- [ ] **Step 4: Run recovery tests and the full check**

Run:

```bash
node --import tsx --test scripts/review-storage.test.mts
npm run check
```

Expected: recovery test PASS; type checks report 0 errors and 0 warnings.

- [ ] **Step 5: Commit recovery support**

```bash
git add src/review-storage.ts scripts/review-storage.test.mts
git commit -m "feat: add local review recovery"
```

---

### Task 3: Harmonized Review Workspace Component

**Files:**
- Create: `src/ReviewWorkspace.svelte`
- Modify: `src/app.css:1-110` only if a shared contrast-safe metadata token is needed; otherwise keep styles component-scoped.

**Interfaces:**
- Consumes:

```ts
interface ReviewWorkspaceProps {
  sourceBlocks: SourceBlock[]
  draftBlocks: SourceBlock[]
  originalDraftBlocks: SourceBlock[]
  reviewed: Set<number>
  pair: LangPair
  fileName: string
  rowCount: number
  building: boolean
  recoveryEnabled: boolean
  recoveryStatus: 'off' | 'saving' | 'saved' | 'unavailable'
  onDraftChange: (next: SourceBlock[]) => void
  onReviewedChange: (next: Set<number>) => void
  onRecoveryChange: (enabled: boolean) => void
  onDownload: () => void
}
```

- Produces: user edits and review metadata through callbacks; no document or network side effects.

- [ ] **Step 1: Create the component shell and verify the app fails until integration**

Create `src/ReviewWorkspace.svelte` with the interface above, import the Task 1 helpers, and add derived `allIndices`, `visibleIndices`, `editedCount`, `reviewedCount`, and `currentPosition`. Do not mount it yet.

Run:

```bash
npm run check
```

Expected: PASS; an unmounted Svelte component is still independently type-checked.

- [ ] **Step 2: Add the approved header and toolbar**

Implement the `03 Review` section, file bar, Download button, search input, four filters, result position, and previous/next buttons. Filter buttons set `aria-pressed`; the active filter uses `--ink-accent-wash` and `--ink-accent`, not pill-filled SaaS styling. Previous/next scroll the selected row into view with `document.getElementById('review-row-' + blockIndex)?.scrollIntoView({ block: 'center' })`, then focus its first target textarea.

The toolbar must show this no-result state when `visibleIndices.length === 0`:

```svelte
<div class="review-empty" role="status">
  <p>No review rows match this search and filter.</p>
  <button class="link" onclick={clearSearch}>clear search</button>
</div>
```

- [ ] **Step 3: Add paired paragraph rows with matching row identity**

For every visible paragraph block, render one `.review-row` using the canonical grid. Repeat the same display row number on both sides. Use an `aria-label` directly on the textarea; do not render a visible accessibility label.

```svelte
<div class="review-row" id="review-row-{blockIndex}" style="content-visibility:auto;contain-intrinsic-size:140px">
  <div class="review-source lang-{pair.source}">
    <div class="review-row-meta"><span>Row {displayRow} · Source</span><span>locked</span></div>
    <div>{sourceBlock.text}</div>
  </div>
  <div class:edited={isBlockEdited(draftBlock, originalBlock)} class="review-target lang-{pair.target}">
    <div class="review-row-meta">
      <span>Row {displayRow} · {isBlockEdited(draftBlock, originalBlock) ? 'Edited draft' : reviewed.has(blockIndex) ? 'Reviewed draft' : 'Machine draft'}</span>
      <button class="link" onclick={() => revertRow(blockIndex)}>revert row</button>
    </div>
    <textarea
      aria-label="Draft translation for row {displayRow}"
      value={draftBlock.text}
      oninput={(event) => updateParagraph(blockIndex, event.currentTarget.value)}
      disabled={building}
    ></textarea>
    <label class="reviewed-check"><input type="checkbox" checked={reviewed.has(blockIndex)} onchange={() => toggleReviewed(blockIndex)}> Reviewed</label>
  </div>
</div>
```

Hide `revert row` unless the block is edited. Source cells are never interactive.

- [ ] **Step 4: Render paired nested tables**

For table blocks, render one outer `.review-row`. Render an HTML table in each side with the same row/cell shape. Source cells contain text. Draft cells contain native textareas, each with `aria-label="Draft translation for review row X, table row Y, column Z"`; a per-cell revert link appears only when that cell differs from `originalDraftBlocks`. Marking the outer block Reviewed affects the block index once, not each cell.

- [ ] **Step 5: Add opt-in recovery control and status copy**

Use a native checkbox with exact copy:

```svelte
<label class="recovery-control">
  <input type="checkbox" checked={recoveryEnabled} onchange={(event) => onRecoveryChange(event.currentTarget.checked)}>
  Save a temporary recovery copy in this browser until download.
</label>
```

Show `saved on this device`, `saving`, or `Local recovery is unavailable. Keep this tab open until download.` beside the control. Never claim encryption.

- [ ] **Step 6: Add responsive and accessible styles**

Use the existing CSS variables and exact grid `1fr 12px 1fr`. At `max-width: 640px`, make `.review-row` one column and place source above target inside the same bordered row group. Essential row metadata uses `--text-muted`, never `--text-faint`. Use the existing focus ring and reduced-motion rules. No radius exceeds `--r-lg`.

- [ ] **Step 7: Run checks and commit the component**

Run:

```bash
npm run check
node --import tsx --test scripts/review-model.test.mts
```

Expected: 0 Svelte/TypeScript errors and all model tests PASS.

Commit:

```bash
git add src/ReviewWorkspace.svelte src/app.css
git commit -m "feat: build focused review workspace"
```

---

### Task 4: Integrate Review, Recovery, and DOCX Download

**Files:**
- Modify: `src/App.svelte:1-120`
- Modify: `src/App.svelte:519-685`
- Modify: `src/App.svelte:1517-1569`

**Interfaces:**
- Consumes: `ReviewWorkspace`, Task 1 cloning helpers, Task 2 recovery functions.
- Produces: the hosted app's translation-to-review-to-download lifecycle.

- [ ] **Step 1: Add state and imports**

Import `ReviewWorkspace`, `cloneBlocks`, and the recovery module. Add:

```ts
let originalReviewBlocks = $state<SourceBlock[] | null>(null)
let reviewedBlocks = $state(new Set<number>())
let recoveryEnabled = $state(false)
let recoveryStatus = $state<'off' | 'saving' | 'saved' | 'unavailable'>('off')
let pendingRecovery = $state<ReviewRecoveryRecord | null>(null)
let recoveryTimer: ReturnType<typeof setTimeout> | null = null
```

Extend `resetDoc()` to clear these values and call `void clearReviewRecovery()` when the user changes files.

- [ ] **Step 2: Preserve the original draft and enter review**

At translation completion, replace the existing two assignments with:

```ts
progress = { done: progress.total, total: progress.total }
originalReviewBlocks = cloneBlocks(translatedBlocks)
reviewBlocks = cloneBlocks(translatedBlocks)
reviewedBlocks = new Set()
jobPhase = 'review'
```

Fresh translations must disable recovery until the user explicitly checks it.

- [ ] **Step 3: Add debounced opt-in recovery**

Implement `scheduleRecovery()` with a 500 ms debounce. It returns immediately unless recovery is enabled and all three block arrays exist. It writes a version-1 record and sets status to `saved` or `unavailable`. Draft and reviewed callbacks update their state, then call `scheduleRecovery()`.

Unchecking recovery clears IndexedDB and sets status `off`. Successful download and `resetDoc()` clear IndexedDB. A build failure does not clear anything.

- [ ] **Step 4: Offer resume or discard at startup**

In one mount-only `$effect`, call `loadReviewRecovery(Date.now())`. If a record exists, store it in `pendingRecovery`. Render a banner before the empty upload state:

```svelte
<section class="recovery-banner" aria-label="Local review available">
  <strong>Resume local review?</strong>
  <span>{pendingRecovery.fileName} · saved on this device</span>
  <button onclick={resumeRecovery}>Resume</button>
  <button class="link" onclick={discardRecovery}>Discard</button>
</section>
```

`resumeRecovery()` restores filename, output base, source/draft/original blocks, reviewed indices, and language choices, enables recovery, sets status `saved`, clears the banner, and sets `jobPhase = 'review'`. `discardRecovery()` clears IndexedDB and the banner.

- [ ] **Step 5: Replace the inline review markup**

Delete the current `preview review` block at lines 1517-1569. Mount `ReviewWorkspace` only when `jobPhase === 'review'` and all review arrays exist. Pass `onDownload={downloadReviewed}` and the state callbacks defined above.

- [ ] **Step 6: Preserve edits across build failure and clear only after download trigger**

Keep the existing try/catch in `downloadReviewed()`. After `download(blob, outName)` succeeds, call `await clearReviewRecovery()` before setting complete state. On catch, set `jobPhase = 'review'` and leave every in-memory edit unchanged.

- [ ] **Step 7: Add an integration regression test for edited DOCX output**

Extend `scripts/docx-fidelity.test.mts` with a test that builds a DOCX from source blocks plus a cloned draft whose first paragraph was changed through `replaceParagraphText`. Unzip the result with JSZip and assert the edited string appears in `word/document.xml`, the original machine string does not appear in the target cell, and the source string remains.

- [ ] **Step 8: Run tests and commit integration**

Run:

```bash
node --import tsx --test scripts/review-model.test.mts
node --import tsx --test scripts/review-storage.test.mts
node --import tsx --test scripts/docx-fidelity.test.mts
npm run check
```

Expected: all tests PASS; checks report 0 errors and 0 warnings.

Commit:

```bash
git add src/App.svelte scripts/docx-fidelity.test.mts
git commit -m "feat: integrate review recovery and download"
```

---

### Task 5: Harmonize the Landing Page

**Files:**
- Modify: `landing/index.html:260-315`
- Modify: `landing/index.html:560-625`
- Modify: `landing/index.html:663-678`
- Create: `stages/01-plan/output/focused-review-workspace-plan.md`

**Interfaces:**
- Consumes: the approved review-workspace visual language and existing landing tokens.
- Produces: one consistent public story and an updated static product preview.

- [ ] **Step 1: Write a failing landing-copy assertion**

Add to `scripts/translation-quality.test.mts`:

```ts
test('landing presents the browser review workflow consistently', async () => {
  const html = await readFile(new URL('../landing/index.html', import.meta.url), 'utf8')
  assert.match(html, /Translate\. Review\. Download\./)
  assert.match(html, /03[^<]*Review/i)
  assert.match(html, /edit the right column/i)
  assert.doesNotMatch(html, /Review in Word/)
})
```

- [ ] **Step 2: Run the test and verify it fails**

Run:

```bash
node --import tsx --test scripts/translation-quality.test.mts
```

Expected: FAIL because the landing still contains `Drop. Detect. Download.` and `Review in Word`.

- [ ] **Step 3: Update the landing mockup and copy**

Change the app-section heading to `Translate. Review. Download.`. Replace the current upload/language-only mockup body with a compact `03 Review` state using the existing `--d-*` tokens, the same paired grid, matching row numbers, one edited target field, and the primary Download action. Update the three workflow cards to:

1. `Preview the direction`;
2. `Watch translation progress`;
3. `Review before download`.

Card 3 copy must say: `Edit the draft column in the browser, then download the two-column Word file.`

In the privacy section, add one precise sentence: `If you explicitly enable review recovery, a temporary copy stays only in this browser and is cleared after download or within 24 hours.` Keep the server-storage claim scoped to DualDraft's proxy.

- [ ] **Step 4: Write the ICM plan handoff**

Create `stages/01-plan/output/focused-review-workspace-plan.md` with the approved goal, file list, implementation task summary, risks, and the 14 acceptance criteria from the design spec. Reference the design and implementation plan by relative path; do not duplicate code snippets.

- [ ] **Step 5: Run landing and workspace checks**

Run:

```bash
node --import tsx --test scripts/translation-quality.test.mts
npm run check
npm run build:site
```

Expected: landing test PASS; checks pass; `dist/index.html` and `dist/app/index.html` are produced.

- [ ] **Step 6: Commit the landing and plan artifacts**

```bash
git add landing/index.html scripts/translation-quality.test.mts stages/01-plan/output/focused-review-workspace-plan.md
git commit -m "feat: align landing with review workspace"
```

---

### Task 6: Full Verification, Release Handoffs, Push, and Deploy

**Files:**
- Modify: generated `▶ Open DualDraft.html` through `npm run build`
- Create: `stages/03-verify/output/focused-review-workspace-verify.md`
- Create: `stages/04-ship/output/focused-review-workspace-release.md`

**Interfaces:**
- Consumes: all prior tasks.
- Produces: verified release commit, Codeberg push, Cloudflare Pages deployment, and live smoke evidence.

- [ ] **Step 1: Run the complete automated suite**

Run:

```bash
npm test
```

Expected: all scripted tests, checks, agent validation, single-file build, and site build PASS; `stages/03-verify/output/automated-test-run.md` ends with `Overall: PASS`.

- [ ] **Step 2: Run browser verification at desktop and mobile**

Start `npm run dev` and `npm run dev:api`. Use the in-app browser at the default viewport and 390 x 844. Verify:

- paired source/draft row boundaries;
- matching row numbers and no visible accessibility label inside textareas;
- paragraph edit and row revert;
- nested table editing and cell revert;
- search, all four filters, previous/next, and no-results state;
- explicit Reviewed checkbox independent from Edited state;
- recovery opt-in, reload, resume/discard, and failure warning;
- build failure returns to review without lost edits;
- download contains edited draft text and unchanged source text;
- landing mockup matches the app design.

Expected: every scenario passes at both widths with no horizontal overflow and no browser console errors.

- [ ] **Step 3: Write verification and release handoffs**

Write `stages/03-verify/output/focused-review-workspace-verify.md` with exact commands, PASS/FAIL results, browser scenarios, downloaded DOCX inspection, responsive evidence, and any accepted limitations. Write `stages/04-ship/output/focused-review-workspace-release.md` with commit range, build outputs, deployment command, live URL, and smoke status.

- [ ] **Step 4: Commit generated and verification artifacts**

```bash
git add '▶ Open DualDraft.html' stages/03-verify/output/automated-test-run.md stages/03-verify/output/focused-review-workspace-verify.md stages/04-ship/output/focused-review-workspace-release.md
git commit -m "chore: verify focused review workspace"
```

- [ ] **Step 5: Confirm the exact release diff**

Run:

```bash
git status --short
git log --oneline origin/main..HEAD
git diff --stat origin/main..HEAD
```

Expected: only `.superpowers/` remains untracked; all product, plan, verification, and generated changes are committed. The log includes the approved design and focused-review-workspace implementation commits.

- [ ] **Step 6: Push the current `main` branch to Codeberg**

Run:

```bash
git push origin main
```

Expected: Codeberg accepts the update and reports `main -> main`.

- [ ] **Step 7: Deploy Cloudflare Pages**

Run:

```bash
npm run deploy
```

Expected: build passes and Wrangler returns a successful `*.pages.dev` deployment URL for project `dualdraft`.

- [ ] **Step 8: Run live smoke verification**

Run:

```bash
npm run postdeploy
```

Expected: live landing, app assets, security headers, and translation smoke checks PASS. Update the release handoff with the final production URL and smoke result; commit and push that evidence only if the command changes the handoff.

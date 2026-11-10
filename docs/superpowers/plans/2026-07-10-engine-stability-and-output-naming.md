# Engine Stability and Output Naming Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a fast, free Cloudflare model ladder with visible degradation, typed client failures, critical-output guards, and editable `name.source-target.docx` filenames.

**Architecture:** Keep the existing single proxy and client batching boundaries. Centralize output naming in one pure helper; extend the proxy response with route counts; use Llama 8B Fast, then Gemma 4, then guarded m2m100; and let the client distinguish offline state from engine or capacity failures.

**Tech Stack:** TypeScript, Svelte 5, Cloudflare Pages Functions/Workers AI/KV, Node test runner, Vite.

## Global Constraints

- Public translation remains keyless, online, and limited to Cloudflare's free allocation.
- Never log or persist user document text.
- Client and server batch count is exactly 8; client chars remain 20,000 and server chars 25,000.
- Only critical corruption blocks output: empty text, repetition loops, wrong script, severe truncation, sentence-tail loss, or widespread floor use.
- Filenames use lowercase ISO 639-1 codes (`ko`, not `kr`).
- No Ollama runtime, API path, dependency, or port is added; the legacy deletion key remains.

---

### Task 1: Central output filename policy

**Files:**
- Create: `src/output-name.ts`
- Create: `scripts/output-name.test.mts`

**Interfaces:**
- Produces: `initialOutputBase(fileName: string): string`
- Produces: `outputFileName(base: string, pair: LangPair, kind?: 'translation' | 'skeleton'): string`

- [ ] **Step 1: Write failing filename tests**

```ts
assert.equal(initialOutputBase('Contract.final.DOCX'), 'Contract.final')
assert.equal(initialOutputBase('report.en-kr.bilingual.pdf'), 'report')
assert.equal(initialOutputBase(' .. / : '), 'translated-document')
assert.equal(outputFileName('Contract', { source: 'kr', target: 'ru' }), 'Contract.kr-ru.docx')
assert.equal(outputFileName('Contract', { source: 'kr', target: 'ru' }, 'skeleton'), 'Contract.kr-ru.skeleton.docx')
```

- [ ] **Step 2: Run the test and verify RED**

Run: `node --import tsx --test scripts/output-name.test.mts`

Expected: FAIL because `src/output-name.ts` does not exist.

- [ ] **Step 3: Implement the pure helper**

```ts
export function initialOutputBase(fileName: string): string {
  const withoutKnownSuffixes = fileName
    .replace(/\.(docx|hwpx|pdf|txt)$/i, '')
    .replace(/\.(?:[a-z]{2})-(?:[a-z]{2})(?:\.skeleton)?$/i, '')
    .replace(/\.bilingual$/i, '')
  const safe = withoutKnownSuffixes
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
  return safe || 'translated-document'
}

export function outputFileName(base: string, pair: LangPair, kind: 'translation' | 'skeleton' = 'translation'): string {
  const safe = initialOutputBase(base)
  return `${safe}.${pair.source}-${pair.target}${kind === 'skeleton' ? '.skeleton' : ''}.docx`
}
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run: `node --import tsx --test scripts/output-name.test.mts`

Expected: PASS.

### Task 2: Observable independent model ladder

**Files:**
- Modify: `functions/api/translate.ts`
- Modify: `scripts/translation-quality.test.mts`
- Modify: `scripts/security-fixes.test.mts`

**Interfaces:**
- Produces: `EngineQuality` response data with `primaryModel`, `secondaryModel`, `routes`, and `degraded`.
- Changes: server `MAX_TEXTS` from 16 to 8.
- Changes: Workers AI ladder to primary Llama Fast → secondary Gemma → m2m100.

- [ ] **Step 1: Add failing route and cap tests**

```ts
test('a dead primary uses the independent secondary and reports the route', async () => {
  // Primary throws; Gemma returns clean Russian.
  // Assert status 200 and quality.routes === { primary: 0, secondary: 1, floor: 0 }.
})

test('widespread floor use fails instead of silently degrading', async () => {
  // Both LLMs throw for four texts; m2m100 returns guarded output.
  // Assert status 503 and error.code === 'engine_degraded'.
})

test('translate rejects a ninth text', async () => {
  // Assert 400 too_many_texts for Array(9).
})
```

- [ ] **Step 2: Run focused tests and verify RED**

Run: `node --import tsx --test scripts/translation-quality.test.mts scripts/security-fixes.test.mts`

Expected: FAIL because route metadata, secondary model, degradation threshold, and cap 8 do not exist.

- [ ] **Step 3: Implement the minimal ladder and response metadata**

```ts
const PRIMARY_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast'
const SECONDARY_MODEL = '@cf/google/gemma-4-26b-a4b-it'
const FLOOR_MODEL = '@cf/meta/m2m100-1.2b'
const MAX_TEXTS = 8

interface EngineQuality {
  primaryModel: string
  secondaryModel: string
  routes: { primary: number; secondary: number; floor: number }
  degraded: boolean
}
```

Make `callLLM` accept a model id and parse either `choices[0].message.content`
or the Workers AI `response` string. In `callWorkersAI`, try the three distinct
models, count the accepted route, and return `{ ok: false, reason:
'engine_degraded' }` when floor usage exceeds `Math.max(1,
Math.floor(nonEmpty * 0.25))`.

- [ ] **Step 4: Validate DeepL output through the shared critical guard**

Reject empty translations for non-empty sources and any DeepL output that trips
the same repetition, wrong-script, sentence-loss, or severe-truncation checks;
then use the Workers AI ladder.

- [ ] **Step 5: Run focused tests and verify GREEN**

Run: `node --import tsx --test scripts/translation-quality.test.mts scripts/security-fixes.test.mts`

Expected: PASS.

### Task 3: Typed client failures and floor warning

**Files:**
- Modify: `src/engine.ts`
- Modify: `scripts/engine-resume.test.mts`
- Modify: `src/job-controller.svelte.ts`

**Interfaces:**
- Produces: exported `EngineQuality` client type.
- Produces: exported `TranslationServiceError` with reason `rate_limited | engine_unavailable | service_capacity`.
- Changes: `onEngine(engine, fallback, quality)` callback.

- [ ] **Step 1: Add failing client error tests**

```ts
test('persistent 502 is engine_unavailable, not PausedOfflineError', async () => {
  // Mock three 502 all_engines_failed responses.
  // Assert rejection is TranslationServiceError with reason engine_unavailable.
})

test('a network failure while navigator is offline remains resumable', async () => {
  // Assert rejection is PausedOfflineError.
})

test('quality metadata reaches onEngine', async () => {
  // Return a floor route and assert callback receives quality.degraded === true.
})
```

- [ ] **Step 2: Run the client test and verify RED**

Run: `node --import tsx --test scripts/engine-resume.test.mts`

Expected: FAIL because all retry exhaustion is currently converted to `PausedOfflineError`.

- [ ] **Step 3: Implement typed retry reasons**

```ts
export type ServiceFailureReason = 'rate_limited' | 'engine_unavailable' | 'service_capacity'

export class TranslationServiceError extends Error {
  constructor(public reason: ServiceFailureReason, message: string) {
    super(message)
    this.name = 'TranslationServiceError'
  }
}
```

Tag retryable errors with a reason, preserve the final reason after retry
exhaustion, and create `PausedOfflineError` only for confirmed offline/network
failures. Pass response `quality` through `onEngine`.

- [ ] **Step 4: Track per-job model quality**

Extend `JobController.noteEngine` to retain whether a floor route was used so
the expanded multi-file view can show the same warning as the hosted flow.

- [ ] **Step 5: Run the focused test and verify GREEN**

Run: `node --import tsx --test scripts/engine-resume.test.mts`

Expected: PASS.

### Task 4: Editable output name and visible degradation UI

**Files:**
- Modify: `src/jobs.ts`
- Modify: `src/App.svelte`
- Modify: `src/JobDetail.svelte`
- Modify: `src/FileLane.svelte`
- Modify: `src/app.css`

**Interfaces:**
- Changes: `Job` gains `outputBase: string`.
- Changes: `JobDetail` gains `onOutputBase(value: string)`.
- Changes: all download paths use `outputFileName`.

- [ ] **Step 1: Wire output state into jobs**

Initialize `outputBase` with `initialOutputBase(file.name)` for hosted and
multi-file jobs. Preserve it through queue patches, retries, resume, and
download-again flows.

- [ ] **Step 2: Replace all `.bilingual.docx` construction**

```ts
const outName = outputFileName(outputBase, pair)
const skeletonName = outputFileName(outputBase, pair, 'skeleton')
```

Use the helper in single translation, skeleton, multi-file completion, expanded
completion display, and re-download.

- [ ] **Step 3: Add the accessible editor**

In `JobDetail.svelte`, render a labeled text input named `Output name`, show the
derived suffix as read-only adjacent text, and call `onOutputBase` on input.
Disable editing while building the final DOCX. In the expanded multi-file view,
patch only that job's `outputBase`.

- [ ] **Step 4: Surface floor usage**

Show a `role="status"` warning when any completed batch reports
`quality.degraded`: “Emergency translation model used for some rows — review
those rows carefully.” Keep the existing DeepL fallback note separate.

- [ ] **Step 5: Run Svelte/TypeScript checks**

Run: `npm run check`

Expected: zero errors and warnings.

### Task 5: Canary, documentation, and drift-proof validation

**Files:**
- Modify: `scripts/live-smoke.mts`
- Modify: `scripts/validate-agent-workspace.sh`
- Modify: `package.json`
- Modify: `shared/architecture.md`
- Modify: `shared/build-conventions.md`
- Modify: `skills/dualdraft-engine/SKILL.md`
- Modify: `skills/dualdraft-engine/references/proxy-contract.md`
- Modify: `README.md`
- Create: `stages/01-plan/output/engine-stability-output-naming-plan.md`
- Create: `stages/02-implement/output/engine-stability-output-naming-implementation.md`
- Create: `stages/03-verify/output/engine-stability-output-naming-verification.md`

**Interfaces:**
- Produces: `npm run smoke:live`.
- Changes: live canary covers all 12 directed pairs among four languages.

- [ ] **Step 1: Expand the live canary**

Use one fixed, non-sensitive sentence per source language and request each of
the other three targets. Check HTTP success, output count, critical loop/script/
truncation guards, route metadata, and elapsed time. Fail if any call has zero
primary-route count, any floor route, or exceeds the 8-second per-call latency
gate.

- [ ] **Step 2: Make documentation validation exact**

Replace the “no batch 40” check with assertions that code and canonical docs all
state client/server `8`, chars `20_000/25_000`, and the three configured model
ids.

- [ ] **Step 3: Synchronize canonical documentation**

Document the ladder, route metadata, free-capacity behavior, critical-error
scope, output naming, and the fact that the Ollama string is deletion-only.

- [ ] **Step 4: Record stage artifacts**

Write the ICM plan, implementation summary, and verification report with the
exact changed files, risks, command results, and acceptance criteria.

- [ ] **Step 5: Run the full local gate**

Run: `npm run check && npm run validate:agent && npm test`

Expected: all checks, tests, and builds pass.

- [ ] **Step 6: Run deployment verification**

Build and deploy through the repository ship gate, then run `npm run smoke:live`
against production. Do not report success unless the deployed endpoint returns
the new route metadata and all pair checks pass.

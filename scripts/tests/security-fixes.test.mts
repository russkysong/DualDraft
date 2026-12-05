import assert from 'node:assert/strict'
import test from 'node:test'
import { AI_ATTEMPT_MS, HEDGE_AFTER, hedgeAfterMs, PRIMARY_MODEL, SECONDARY_MODEL, attemptBudgetMs, onRequestPost, outputTokenCap, timingSafeEqual } from '../../functions/api/translate.ts'
import { memoryKv } from './helpers/memory-kv.mts'
import { extractDocxBlocks, extractHwpxParagraphs, type Run } from '../../src/document-extract.ts'
import {
  MAX_IMPORT_FILES,
  validateImportFile,
  validateImportFileCount,
} from '../../src/file-meta.ts'
import {
  assertExtractParagraphBudget,
  assertHwpxSectionBudget,
  assertImportXmlBudget,
  assertZipBudget,
  MAX_EXTRACT_PARAGRAPHS,
  MAX_HWPX_SECTIONS,
  MAX_IMPORT_XML_CHARS,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_UNCOMPRESSED_BYTES,
} from '../../src/import-limits.ts'
import { assertPdfWorkBudget } from '../../src/pdf-limits.ts'
import { captureUnlockFromUrl, loadUnlock } from '../../src/storage.ts'
import { setSizeEntitlement } from '../../src/size-tiers.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function translateRequest() {
  return new Request('https://dualdraft.test/api/translate', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cf-connecting-ip': '203.0.113.10',
    },
    body: JSON.stringify({ texts: ['hello'], source: 'en', target: 'kr' }),
  })
}

function aiEnv(kv: unknown) {
  return {
    RATE_LIMIT: kv,
    AI: {
      async run() {
        return { choices: [{ message: { content: 'ok' } }] }
      },
    },
  }
}

test('KV limiter reserves same-window requests before provider calls', async () => {
  const waitForBoth = deferred<string>()
  let reads = 0
  const kv = {
    async get() {
      reads += 1
      if (reads === 2) waitForBoth.resolve('29')
      return waitForBoth.promise
    },
    async put() {},
  }

  const responses = await Promise.all([
    onRequestPost({ request: translateRequest(), env: aiEnv(kv) } as never),
    onRequestPost({ request: translateRequest(), env: aiEnv(kv) } as never),
  ])

  assert.deepEqual(
    responses.map((r) => r.status).sort(),
    [200, 429],
  )
})

test('KV limiter storage errors report free-service capacity', async () => {
  const kv = {
    async get() {
      throw new Error('kv unavailable')
    },
    async put() {},
  }

  const response = await onRequestPost({ request: translateRequest(), env: aiEnv(kv) } as never)

  assert.equal(response.status, 503)
  const body = (await response.json()) as { error: { code: string } }
  assert.equal(body.error.code, 'service_capacity')
})

test('owner unlock ignores query tokens and accepts stripped fragments', () => {
  const store = new Map<string, string>()
  ;(globalThis as any).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  }
  ;(globalThis as any).window = {
    location: { href: 'https://dualdraft.test/app/?unlock=query-token' },
    history: {
      replaceState() {
        throw new Error('query token should not trigger cleanup')
      },
    },
  }

  captureUnlockFromUrl()
  assert.equal(loadUnlock(), '')

  let replaced = ''
  ;(globalThis as any).window = {
    location: { href: 'https://dualdraft.test/app/#unlock=fragment-token' },
    history: {
      replaceState(_state: null, _title: string, url: string) {
        replaced = url
      },
    },
  }

  captureUnlockFromUrl()
  assert.equal(loadUnlock(), 'fragment-token')
  assert.equal(replaced, 'https://dualdraft.test/app/')
})

test('file import caps reject oversize files and excessive batches', () => {
  setSizeEntitlement('free_hosted')
  assert.equal(validateImportFile({ name: 'brief.pdf', size: 1024 }).ok, true)
  const tooLarge = validateImportFile({ name: 'huge.pdf', size: 6 * 1024 * 1024 })
  assert.equal(tooLarge.ok, false)
  if (!tooLarge.ok) assert.match(tooLarge.message, /Free Hosted/)
  setSizeEntitlement('elevated')
  assert.equal(validateImportFile({ name: 'mid.pdf', size: 26 * 1024 * 1024 }).ok, true)
  const elevatedOver = validateImportFile({ name: 'huge.pdf', size: 101 * 1024 * 1024 })
  assert.equal(elevatedOver.ok, false)
  if (!elevatedOver.ok) assert.match(elevatedOver.message, /100\.0 MB/)
  assert.deepEqual(validateImportFile({ name: 'x.png', size: 1 }), {
    ok: false,
    message: 'Only .docx, .hwpx, .pdf, .txt, .html, and .md files are supported.',
  })
  assert.deepEqual(validateImportFileCount(MAX_IMPORT_FILES + 1), {
    ok: false,
    message: `Drop ${MAX_IMPORT_FILES} files or fewer at a time.`,
  })
})

test('DOCX gridSpan expansion is capped and degrades to a placeholder', () => {
  const doc = `<w:document><w:body><w:p><w:r><w:t>before</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="10000"/></w:tcPr><w:p><w:r><w:t>x</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>after</w:t></w:r></w:p></w:body></w:document>`
  // The oversized table is dropped (no 10,000-cell expansion) but the rest of
  // the document still extracts, with a visible placeholder where it was.
  const blocks = extractDocxBlocks(doc)
  assert.equal(blocks.some((b) => b.kind === 'table'), false)
  const texts = blocks.filter((b) => b.kind === 'paragraph').map((b) => b.text)
  assert.equal(texts[0], 'before')
  assert.match(texts[1], /Table skipped.*gridSpan is too large/)
  assert.equal(texts[2], 'after')
})

test('PDF extraction budget rejects excessive work', () => {
  setSizeEntitlement('elevated')
  assert.doesNotThrow(() => assertPdfWorkBudget({ pages: 1, textItems: 20, blocks: 10 }))
  assert.throws(() => assertPdfWorkBudget({ pages: 501, textItems: 0, blocks: 0 }), /PDF has too many pages/)
  assert.throws(() => assertPdfWorkBudget({ pages: 1, textItems: 100001, blocks: 0 }), /PDF has too much text/)
  assert.throws(() => assertPdfWorkBudget({ pages: 1, textItems: 0, blocks: 20001 }), /PDF produced too many blocks/)
})
test('zip and import budgets reject expansion', () => {
  const tooManyEntries = {
    forEach(cb: (path: string, file: { dir: boolean; _data?: { uncompressedSize?: number } }) => void) {
      for (let i = 0; i < MAX_ZIP_ENTRIES + 1; i++) cb(`entry-${i}`, { dir: false })
    },
  }
  assert.throws(() => assertZipBudget(tooManyEntries), /too many entries/)

  const tooLargeArchive = {
    forEach(cb: (path: string, file: { dir: boolean; _data?: { uncompressedSize?: number } }) => void) {
      cb('big.bin', { dir: false, _data: { uncompressedSize: MAX_ZIP_UNCOMPRESSED_BYTES + 1 } })
    },
  }
  assert.throws(() => assertZipBudget(tooLargeArchive), /expands to too much data/)

  assert.throws(() => assertHwpxSectionBudget(MAX_HWPX_SECTIONS + 1), /too many sections/)
  assert.throws(() => assertImportXmlBudget(MAX_IMPORT_XML_CHARS + 1), /XML is too large/)
  assert.throws(() => assertExtractParagraphBudget(MAX_EXTRACT_PARAGRAPHS + 1), /too many paragraphs/)

  const hugeSection = `<hp:p xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"><hp:run><hp:t>${'x'.repeat(MAX_IMPORT_XML_CHARS)}</hp:t></hp:run></hp:p>`
  assert.throws(() => extractHwpxParagraphs([hugeSection]), /XML is too large/)
})

test('zip budget fails closed on entries with no declared size', () => {
  const missingSize = {
    forEach(cb: (path: string, file: { dir: boolean; _data?: { uncompressedSize?: number } }) => void) {
      cb('word/document.xml', { dir: false })
    },
  }
  assert.throws(() => assertZipBudget(missingSize), /expands to too much data/)

  const validSize = {
    forEach(cb: (path: string, file: { dir: boolean; _data?: { uncompressedSize?: number } }) => void) {
      cb('word/document.xml', { dir: false, _data: { uncompressedSize: 1024 } })
    },
  }
  assert.doesNotThrow(() => assertZipBudget(validSize))
})

test('DOCX hyperlink import keeps only safe schemes', () => {
  const rels = `<Relationships>
    <Relationship Id="rId1" Type="http://x/hyperlink" Target="https://good.example/x" TargetMode="External"/>
    <Relationship Id="rId2" Type="http://x/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>
    <Relationship Id="rId3" Type="http://x/hyperlink" Target="file:///etc/passwd" TargetMode="External"/>
  </Relationships>`
  const doc = `<w:document><w:body>
    <w:p><w:hyperlink r:id="rId1"><w:r><w:t>good</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:hyperlink r:id="rId2"><w:r><w:t>evil-js</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:hyperlink r:id="rId3"><w:r><w:t>evil-file</w:t></w:r></w:hyperlink></w:p>
  </w:body></w:document>`

  const links = extractDocxBlocks(doc, undefined, undefined, rels)
    .flatMap((b): Run[] => (b.kind === 'paragraph' ? (b.runs ?? []) : []))
    .map((r) => r.link)
    .filter((l): l is string => !!l)

  assert.deepEqual(links, ['https://good.example/x'])
})

test('translate rejects oversized bodies before parsing', async () => {
  // Cloudflare populates content-length on incoming requests; a minimal fake
  // isolates the pre-parse guard (Node's Request does not expose it here).
  let parsed = false
  const request = {
    headers: {
      get: (h: string) => (h === 'content-length' ? '999999' : h === 'cf-connecting-ip' ? '203.0.113.99' : null),
    },
    json: async () => {
      parsed = true
      return { texts: ['x'], source: 'en', target: 'kr' }
    },
  }
  const response = await onRequestPost({ request, env: { AI: aiEnv(undefined).AI } } as never)
  assert.equal(response.status, 413)
  assert.equal(parsed, false)
})

test('translate rejects a ninth text to preserve free-plan subrequest headroom', async () => {
  const response = await onRequestPost({
    request: new Request('https://dualdraft.test/api/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts: Array.from({ length: 9 }, () => 'text'), source: 'en', target: 'kr' }),
    }),
    env: {},
  } as never)
  assert.equal(response.status, 400)
  const body = (await response.json()) as { error: { code: string } }
  assert.equal(body.error.code, 'too_many_texts')
})

test('timing-safe compare matches only exact equal-length tokens', () => {
  assert.equal(timingSafeEqual('s3cret-token', 's3cret-token'), true)
  assert.equal(timingSafeEqual('s3cret-token', 's3cret-tokeX'), false)
  assert.equal(timingSafeEqual('s3cret-token', 's3cret-tok'), false)
  assert.equal(timingSafeEqual('', ''), true)
})

function countingAi() {
  const calls = { llm: 0, floor: 0 }
  const AI = {
    async run(model: string) {
      if (model.includes('m2m100')) {
        calls.floor++
        return { translated_text: 'Иди сюда сейчас.' }
      }
      calls.llm++
      // Both chat models truncate, which sends the paragraph down the ladder.
      return { choices: [{ message: { content: 'x' }, finish_reason: 'length' }] }
    },
  }
  return { calls, AI }
}

function sentencesRequest(count: number, ip: string) {
  return new Request('https://dualdraft.test/api/translate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({
      texts: [Array.from({ length: count }, () => 'Come here now.').join(' ')],
      source: 'en',
      target: 'ru',
    }),
  })
}

test('one request cannot fan out into an AI call per sentence', async () => {
  const many = countingAi()
  await onRequestPost({ request: sentencesRequest(1500, '203.0.113.21'), env: { AI: many.AI, RATE_LIMIT: memoryKv() } } as never)
  assert.ok(many.calls.llm + many.calls.floor <= 4, `AI calls: ${JSON.stringify(many.calls)}`)

  // A paragraph within the budget still gets the per-sentence ladder.
  const few = countingAi()
  await onRequestPost({ request: sentencesRequest(10, '203.0.113.22'), env: { AI: few.AI, RATE_LIMIT: memoryKv() } } as never)
  assert.ok(few.calls.floor >= 10, `AI calls: ${JSON.stringify(few.calls)}`)
})

test('the primary model waits less for a short paragraph than for a long one', () => {
  const primary = PRIMARY_MODEL
  const short = attemptBudgetMs(primary, 'Come here now.')
  assert.ok(short >= 10_000 && short < 15_000, `short wait ${short}`)
  assert.equal(attemptBudgetMs(primary, 'x'.repeat(5_000)), AI_ATTEMPT_MS.primary)
  assert.equal(attemptBudgetMs(SECONDARY_MODEL, 'Come here now.'), AI_ATTEMPT_MS.secondary)
})

test('a short paragraph caps primary output low so a repetition loop ends fast', () => {
  const primary = PRIMARY_MODEL
  const secondary = SECONDARY_MODEL
  assert.equal(outputTokenCap(primary, 'Come here now.'), 256)
  assert.equal(outputTokenCap(secondary, 'Come here now.'), 1024)
  // From 256 chars up, both models get the unchanged 4-per-char cap.
  assert.equal(outputTokenCap(primary, 'x'.repeat(300)), 1200)
  assert.equal(outputTokenCap(secondary, 'x'.repeat(300)), 1200)
  assert.equal(outputTokenCap(primary, 'x'.repeat(5_000)), 8192)
})

test('a primary that loops to its cap hands the paragraph to the secondary', async () => {
  const caps: Record<string, number> = {}
  const AI = {
    async run(model: string, input: { max_tokens?: number }) {
      caps[model.split('/').pop()!] = input.max_tokens!
      if (model === PRIMARY_MODEL) {
        return { choices: [{ message: { content: 'loop loop loop' }, finish_reason: 'length' }] }
      }
      return { choices: [{ message: { content: '지금 이리 와.' }, finish_reason: 'stop' }] }
    },
  }
  const response = await onRequestPost({
    request: new Request('https://dualdraft.test/api/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.31' },
      body: JSON.stringify({ texts: ['Come here now.'], source: 'en', target: 'kr' }),
    }),
    env: { AI, RATE_LIMIT: memoryKv() },
  } as never)
  assert.equal(response.status, 200)
  const body = (await response.json()) as { translations: string[]; quality: { routes: Record<string, number> } }
  assert.equal(body.translations[0], '지금 이리 와.')
  assert.equal(body.quality.routes.secondary, 1)
  assert.equal(caps[PRIMARY_MODEL.split('/').pop()!], 256)
  assert.equal(caps[SECONDARY_MODEL.split('/').pop()!], 1024)
})

/** Fake Workers AI where each chat model answers after a set delay; `null`
 * delay means the call never settles (a stall). Counts calls per model. */
function timedAi(delays: { primary: number | null; secondary: number | null }) {
  const calls = { primary: 0, secondary: 0 }
  const AI = {
    run(model: string) {
      const key = model === PRIMARY_MODEL ? 'primary' : 'secondary'
      calls[key]++
      const delay = delays[key]
      const reply = { choices: [{ message: { content: key === 'primary' ? '지금 와.' : '지금 이리 와.' }, finish_reason: 'stop' }] }
      if (delay === null) return new Promise(() => {})
      return new Promise((resolve) => setTimeout(() => resolve(reply), delay))
    },
  }
  return { calls, AI }
}

async function hedgeRun(ai: { AI: unknown }, ip: string, mode?: 'fast') {
  const savedHedge = { ...HEDGE_AFTER }
  const savedPrimary = AI_ATTEMPT_MS.primary
  Object.assign(HEDGE_AFTER, { ms: 30, perByteMs: 0 })
  AI_ATTEMPT_MS.primary = 400
  try {
    const started = Date.now()
    const response = await onRequestPost({
      request: new Request('https://dualdraft.test/api/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
        body: JSON.stringify({ texts: ['Come here now.'], source: 'en', target: 'kr', ...(mode ? { mode } : {}) }),
      }),
      env: { AI: ai.AI, RATE_LIMIT: memoryKv() },
    } as never)
    const body = (await response.json()) as { translations: string[]; quality: { routes: Record<string, number> } }
    return { status: response.status, body, ms: Date.now() - started }
  } finally {
    Object.assign(HEDGE_AFTER, savedHedge)
    AI_ATTEMPT_MS.primary = savedPrimary
  }
}

test('the hedge waits longer for longer paragraphs, up to a cap', () => {
  assert.equal(hedgeAfterMs(''), 5_000)
  assert.equal(hedgeAfterMs('a'.repeat(500)), 7_000)
  // Hangul is 3 UTF-8 bytes a character, so 300 characters wait like 900 bytes.
  assert.equal(hedgeAfterMs('가'.repeat(300)), 8_600)
  assert.equal(hedgeAfterMs('a'.repeat(10_000)), 20_000)
})

test('a long paragraph whose primary answers at 1.5x the short-text hedge starts no secondary', async () => {
  const saved = { ...HEDGE_AFTER }
  Object.assign(HEDGE_AFTER, { ms: 30, perByteMs: 0.5 })
  const calls: string[] = []
  // Distinct sentences: a repeated one trips the public stub's phrase-loop
  // check, and this test is about hedge timing, not the rule pack.
  const text = 'The Supplier shall deliver the goods. The Buyer shall pay the price. The Agent shall keep records. The Seller shall issue invoices.'
  try {
    const response = await onRequestPost({
      request: new Request('https://dualdraft.test/api/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.49' },
        body: JSON.stringify({ texts: [text], source: 'en', target: 'kr' }),
      }),
      env: { AI: { async run(model: string) {
        calls.push(model)
        await new Promise((resolve) => setTimeout(resolve, 45))
        return { choices: [{ message: { content: '공급자는 물품을 인도한다. 구매자는 대금을 지급한다. 대리인은 기록을 보관한다. 판매자는 청구서를 발행한다.' }, finish_reason: 'stop' }] }
      } }, RATE_LIMIT: memoryKv() },
    } as never)
    assert.equal(response.status, 200)
    assert.deepEqual(calls, [PRIMARY_MODEL])
  } finally {
    Object.assign(HEDGE_AFTER, saved)
  }
})

test('a stalled primary is overtaken by the secondary instead of waiting out its budget', async () => {
  const ai = timedAi({ primary: null, secondary: 10 })
  const { status, body, ms } = await hedgeRun(ai, '203.0.113.41')
  assert.equal(status, 200)
  assert.equal(body.translations[0], '지금 이리 와.')
  assert.deepEqual(body.quality.routes, { primary: 0, secondary: 1, floor: 0 })
  assert.ok(ms < 300, `took ${ms}ms; should not wait for the 400ms primary budget`)
  assert.deepEqual(ai.calls, { primary: 1, secondary: 1 })
})

test('a fast primary never starts the secondary', async () => {
  const ai = timedAi({ primary: 5, secondary: 5 })
  const { body } = await hedgeRun(ai, '203.0.113.42')
  assert.equal(body.translations[0], '지금 와.')
  assert.equal(body.quality.routes.primary, 1)
  assert.deepEqual(ai.calls, { primary: 1, secondary: 0 })
})

test('a slow primary that still answers first keeps the primary route', async () => {
  const ai = timedAi({ primary: 60, secondary: 300 })
  const { body } = await hedgeRun(ai, '203.0.113.43')
  assert.equal(body.translations[0], '지금 와.')
  assert.deepEqual(body.quality.routes, { primary: 1, secondary: 0, floor: 0 })
  assert.deepEqual(ai.calls, { primary: 1, secondary: 1 })
})

test('fast mode never hedges to the secondary', async () => {
  const ai = timedAi({ primary: 60, secondary: 5 })
  const { body } = await hedgeRun(ai, '203.0.113.44', 'fast')
  assert.equal(body.translations[0], '지금 와.')
  assert.deepEqual(ai.calls, { primary: 1, secondary: 0 })
})

test('the primary is told not to think; the secondary gets no model-specific input', async () => {
  // Gemma 4 spent its whole short-clause cap on hidden reasoning (finish
  // "length", empty answer) until thinking was switched off.
  const inputs: Record<string, Record<string, unknown>> = {}
  const AI = {
    async run(model: string, input: Record<string, unknown>) {
      inputs[model] = input
      if (model === PRIMARY_MODEL) return { choices: [{ message: { content: '' }, finish_reason: 'length' }] }
      return { choices: [{ message: { content: '지금 이리 와.' }, finish_reason: 'stop' }] }
    },
  }
  const response = await onRequestPost({
    request: new Request('https://dualdraft.test/api/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.51' },
      body: JSON.stringify({ texts: ['Come here now.'], source: 'en', target: 'kr' }),
    }),
    env: { AI, RATE_LIMIT: memoryKv() },
  } as never)
  assert.equal(response.status, 200)
  assert.deepEqual(inputs[PRIMARY_MODEL]!.chat_template_kwargs, { enable_thinking: false })
  assert.equal('chat_template_kwargs' in inputs[SECONDARY_MODEL]!, false)
})

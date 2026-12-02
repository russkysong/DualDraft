import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PausedOfflineError,
  TranslationServiceError,
  countCompletedTranslationWork,
  countTranslationWork,
  needsEngineTranslation,
  pendingIndices,
  proxyTimeoutMs,
  setMtEngineRoute,
  setMtModeRoute,
  translateParagraphs,
  type EngineQuality,
} from '../../src/engine.ts'
import { needsRules } from '../fixtures/private-parts.mts'

async function waitFor(ok: () => boolean, message: string): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (ok()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(message)
}

test('pendingIndices returns untranslated indices in order', () => {
  assert.deepEqual(pendingIndices(5, new Set()), [0, 1, 2, 3, 4])
  assert.deepEqual(pendingIndices(5, new Set([1, 3])), [0, 2, 4])
  assert.deepEqual(pendingIndices(5, new Set([0, 1, 2, 3, 4])), [])
})

test('pendingIndices is correct regardless of completion order', () => {
  // passthroughs (0, 5) + a late batch (2) completed out of order: gaps stay right
  assert.deepEqual(pendingIndices(6, new Set([5, 0, 2])), [1, 3, 4])
})

test('a stalled proxy request times out and is retried', async () => {
  const oldFetch = globalThis.fetch
  // Node unrefs AbortSignal.timeout's timer; without a ref'd timer the event
  // loop drains during the stall and the test is cancelled.
  const keepAlive = setTimeout(() => {}, 10_000)
  let calls = 0
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls++
    if (calls === 1) {
      // Stall: settle only when the engine's timeout signal aborts the request.
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })
    }
    const body = JSON.parse(String(init?.body)) as { texts: string[] }
    return new Response(
      JSON.stringify({
        translations: body.texts.map((text) => `translated ${text}`),
        engine: 'workers-ai',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  try {
    const out = await translateParagraphs(['hello'], {
      pair: { source: 'en', target: 'kr' },
      timeoutMs: 50,
    })
    assert.deepEqual(out, ['translated hello'])
    assert.equal(calls, 2)
  } finally {
    clearTimeout(keepAlive)
    globalThis.fetch = oldFetch
  }
})

test('a rate-limited response is retried after Retry-After instead of failing', async () => {
  const oldFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls++
    if (calls === 1) {
      return new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'slow down' } }), {
        status: 429,
        headers: { 'retry-after': '1', 'content-type': 'application/json' },
      })
    }
    const body = JSON.parse(String(init?.body)) as { texts: string[] }
    return new Response(
      JSON.stringify({
        translations: body.texts.map((text) => `translated ${text}`),
        engine: 'workers-ai',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  try {
    const started = performance.now()
    const out = await translateParagraphs(['hello'], { pair: { source: 'en', target: 'kr' } })
    assert.deepEqual(out, ['translated hello'])
    assert.equal(calls, 2)
    assert.ok(performance.now() - started >= 900, 'waited out the Retry-After hint')
  } finally {
    globalThis.fetch = oldFetch
  }
})

test('proxyTimeoutMs is finite and scales with batch size', () => {
  // Hosted: cover full primary→secondary→floor ladder, then hard-cap so a
  // hung free-tier batch cannot mute the UI for ~12 minutes (old 240s×3).
  setMtEngineRoute('hosted')
  assert.ok(proxyTimeoutMs(1) >= 140_000)
  assert.ok(proxyTimeoutMs(1) <= 150_000)
  assert.ok(proxyTimeoutMs(8) >= proxyTimeoutMs(1))
  assert.ok(proxyTimeoutMs(8) <= 150_000)

  setMtEngineRoute('local')
  assert.ok(proxyTimeoutMs(1) >= 180_000)
  assert.ok(proxyTimeoutMs(1) <= 600_000)
  assert.ok(proxyTimeoutMs(8) >= proxyTimeoutMs(1))
  assert.ok(proxyTimeoutMs(8) <= 600_000)
  setMtEngineRoute('hosted')
})

test('local failure preserves completed work without marking source text translated', async () => {
  const oldFetch = globalThis.fetch
  const completed = new Map<number, string>()
  let calls = 0
  setMtEngineRoute('local')
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls++
    const body = JSON.parse(String(init?.body)) as { texts: string[] }
    return calls === 1
      ? new Response(JSON.stringify({ translations: body.texts.map((_, i) => `완료 ${i}`), engine: 'local' }), { status: 200 })
      : new Response(JSON.stringify({ error: { code: 'local_engine_unavailable', message: 'Local inference failed.' } }), { status: 502 })
  }) as typeof fetch
  try {
    await assert.rejects(translateParagraphs(Array.from({ length: 9 }, (_, i) => `Source paragraph ${i}.`), {
      pair: { source: 'en', target: 'kr' }, onItem: ({ index, translation }) => completed.set(index, translation),
    }), (error: unknown) => error instanceof TranslationServiceError && error.reason === 'engine_unavailable')
    assert.equal(completed.size, 8)
    assert.equal(completed.has(8), false)
    assert.equal(completed.get(0), '완료 0')
  } finally {
    setMtEngineRoute('hosted')
    globalThis.fetch = oldFetch
  }
})

test('local fidelity rejection pauses with its message and no automatic retry', async () => {
  const oldFetch = globalThis.fetch
  let calls = 0
  const message = 'The local engine could not preserve this passage.'
  setMtEngineRoute('local')
  globalThis.fetch = (async () => {
    calls++
    return new Response(JSON.stringify({ error: { code: 'local_fidelity_failed', message } }), { status: 422 })
  }) as typeof fetch
  try {
    await assert.rejects(translateParagraphs(['The buyer shall pay.'], { pair: { source: 'en', target: 'kr' } }),
      (error: unknown) => {
        assert.ok(error instanceof TranslationServiceError)
        assert.equal(error.reason, 'engine_unavailable')
        assert.equal(error.message, message)
        return true
      })
    assert.equal(calls, 1)
  } finally {
    setMtEngineRoute('hosted')
    globalThis.fetch = oldFetch
  }
})

test('local refusal saves healthy siblings and later batches, and Resume sends only unfinished rows', async () => {
  const oldFetch = globalThis.fetch
  const completed = new Map<number, string>()
  const paragraphs = Array.from({ length: 10 }, (_, i) => `Source paragraph ${i}.`)
  const requested: string[][] = []
  const progress: number[][] = []
  let refuse = true
  setMtEngineRoute('local')
  setMtModeRoute('quality')
  globalThis.fetch = async (input, init) => {
    assert.equal(input, 'http://127.0.0.1:23173/api/translate')
    const body = JSON.parse(String(init?.body)) as { texts: string[]; mode: string }
    assert.equal(body.mode, 'quality')
    requested.push(body.texts)
    if (requested.length === 1) {
      setMtEngineRoute('hosted')
      setMtModeRoute('fast')
    }
    if (refuse && body.texts.some(text => text === paragraphs[1] || text === paragraphs[8])) {
      return new Response(JSON.stringify({ error: { code: 'local_fidelity_failed', message: 'Cannot preserve this passage.' } }), { status: 422 })
    }
    return Response.json({ translations: body.texts.map(text => `완료 ${paragraphs.indexOf(text)}`), engine: 'local' })
  }
  const opts = {
    pair: { source: 'en', target: 'kr' } as const,
    onItem: ({ index, translation }: { index: number; translation: string }) => {
      assert.equal(completed.has(index), false)
      completed.set(index, translation)
    },
    onProgress: (done: number, total: number) => progress.push([done, total]),
  }
  try {
    await assert.rejects(translateParagraphs(paragraphs, opts), (error: unknown) =>
      error instanceof TranslationServiceError && error.reason === 'engine_unavailable' && /2 passages/.test(error.message))
    assert.deepEqual([...completed.keys()], [0, 2, 3, 4, 5, 6, 7, 9])
    assert.deepEqual(progress, Array.from({ length: 9 }, (_, done) => [done, 10]))
    assert.equal(requested.filter(texts => texts.length === 1 && texts[0] === paragraphs[1]).length, 1)
    assert.equal(requested.filter(texts => texts.length === 1 && texts[0] === paragraphs[8]).length, 1)
    setMtEngineRoute('local')
    setMtModeRoute('quality')
    requested.length = 0
    progress.length = 0
    refuse = false
    const translated = await translateParagraphs(paragraphs, opts, completed)
    assert.deepEqual(requested, [[paragraphs[1], paragraphs[8]]])
    assert.deepEqual(progress, [[8, 10], [9, 10], [10, 10]])
    assert.deepEqual(translated, paragraphs.map((_, i) => `완료 ${i}`))
  } finally {
    setMtEngineRoute('hosted')
    setMtModeRoute('quality')
    globalThis.fetch = oldFetch
  }
})

test('cancelling between recovered siblings stops further local requests', async () => {
  const oldFetch = globalThis.fetch
  const aborter = new AbortController()
  const calls: string[][] = []
  const saved: number[] = []
  setMtEngineRoute('local')
  globalThis.fetch = async (_input, init) => {
    const { texts } = JSON.parse(String(init?.body)) as { texts: string[] }
    calls.push(texts)
    if (texts.includes('Refused.')) {
      return new Response(JSON.stringify({ error: { code: 'local_fidelity_failed', message: 'Cannot preserve this passage.' } }), { status: 422 })
    }
    return Response.json({ translations: texts.map(() => '완료'), engine: 'local' })
  }
  try {
    await assert.rejects(translateParagraphs(['Good first.', 'Refused.', 'Good last.'], {
      pair: { source: 'en', target: 'kr' },
      signal: aborter.signal,
      onItem: ({ index }) => { saved.push(index); aborter.abort() },
    }), { name: 'AbortError' })
    assert.deepEqual(saved, [0])
    assert.deepEqual(calls, [['Good first.', 'Refused.', 'Good last.'], ['Good first.']])
  } finally {
    setMtEngineRoute('hosted')
    globalThis.fetch = oldFetch
  }
})

test('one refused part never publishes an incomplete split paragraph', async () => {
  const oldFetch = globalThis.fetch
  const saved: number[] = []
  setMtEngineRoute('local')
  globalThis.fetch = async (_input, init) => {
    const { texts } = JSON.parse(String(init?.body)) as { texts: string[] }
    if (texts.some(text => text.includes('Refused tail.'))) {
      return new Response(JSON.stringify({ error: { code: 'local_fidelity_failed', message: 'Cannot preserve this passage.' } }), { status: 422 })
    }
    return Response.json({ translations: texts.map(() => '완료'), engine: 'local' })
  }
  try {
    await assert.rejects(translateParagraphs(['Source '.repeat(2900) + 'Refused tail.', 'Complete row.'], {
      pair: { source: 'en', target: 'kr' },
      onItem: ({ index }) => saved.push(index),
    }), TranslationServiceError)
    assert.deepEqual(saved, [1])
  } finally {
    setMtEngineRoute('hosted')
    globalThis.fetch = oldFetch
  }
})

test('a hosted response using the local refusal code is never split', async () => {
  const oldFetch = globalThis.fetch
  let calls = 0
  setMtEngineRoute('hosted')
  globalThis.fetch = async () => {
    calls++
    return new Response(JSON.stringify({ error: { code: 'local_fidelity_failed', message: 'Cannot preserve this passage.' } }), { status: 422 })
  }
  try {
    await assert.rejects(translateParagraphs(['First.', 'Second.'], { pair: { source: 'en', target: 'kr' } }), TranslationServiceError)
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = oldFetch
  }
})

test('persistent stall after retries surfaces engine_unavailable', async () => {
  const oldFetch = globalThis.fetch
  const keepAlive = setTimeout(() => {}, 15_000)
  let calls = 0
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls++
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
    })
  }) as typeof fetch
  try {
    setMtEngineRoute('hosted')
    await assert.rejects(
      translateParagraphs(['hello'], {
        pair: { source: 'en', target: 'kr' },
        timeoutMs: 40,
      }),
      (error: unknown) => {
        assert.ok(error instanceof TranslationServiceError)
        assert.equal(error.reason, 'engine_unavailable')
        return true
      },
    )
    // Hosted: 2 batch attempts, each aborted by the stall guard.
    assert.equal(calls, 2)
  } finally {
    clearTimeout(keepAlive)
    globalThis.fetch = oldFetch
  }
})

test('translateParagraphs runs proxy batches serially and preserves order', async () => {
  const oldFetch = globalThis.fetch
  // 32 paragraphs / MAX_BATCH_TEXTS(8) = 4 batches; concurrency is 1 so
  // only one batch is in flight at a time.
  const paragraphs = Array.from({ length: 32 }, (_, i) => `paragraph ${i}`)
  let autoResolve = false
  let active = 0
  let maxActive = 0
  const pending: Array<{ resolve: () => void; resolved: boolean }> = []

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    active++
    maxActive = Math.max(maxActive, active)
    const body = JSON.parse(String(init?.body)) as { texts: string[]; mode?: string }
    assert.equal(body.mode, 'quality')
    let resolveResponse!: (response: Response) => void
    const promise = new Promise<Response>((resolve) => {
      resolveResponse = resolve
    })
    const entry = {
      resolved: false,
      resolve() {
        if (entry.resolved) return
        entry.resolved = true
        active--
        resolveResponse(
          new Response(
            JSON.stringify({
              translations: body.texts.map((text) => `translated ${text}`),
              engine: 'workers-ai',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        )
      },
    }
    pending.push(entry)
    if (autoResolve) queueMicrotask(entry.resolve)
    return promise
  }) as typeof fetch

  const run = translateParagraphs(paragraphs, { pair: { source: 'en', target: 'kr' } })
  try {
    await waitFor(() => pending.length === 1, 'expected one in-flight batch')
    assert.equal(maxActive, 1)

    pending[0].resolve()
    await waitFor(() => pending.length === 2, 'expected second batch after first completes')
    pending[1].resolve()
    await waitFor(() => pending.length === 3, 'expected third batch')
    pending[2].resolve()
    await waitFor(() => pending.length === 4, 'expected fourth batch')
    pending[3].resolve()
    assert.deepEqual(await run, paragraphs.map((p) => `translated ${p}`))
  } finally {
    autoResolve = true
    for (const p of pending) p.resolve()
    await run.catch(() => {})
    globalThis.fetch = oldFetch
  }
})

test('persistent 502 is engine_unavailable, not an offline pause', async () => {
  const oldFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { code: 'all_engines_failed', message: 'down' } }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch
  try {
    await assert.rejects(
      translateParagraphs(['hello'], { pair: { source: 'en', target: 'kr' } }),
      (error: unknown) => {
        assert.ok(error instanceof TranslationServiceError)
        assert.equal(error.reason, 'engine_unavailable')
        assert.equal(error instanceof PausedOfflineError, false)
        return true
      },
    )
  } finally {
    globalThis.fetch = oldFetch
  }
})

test('engine_degraded is sent once, not retried', async () => {
  const oldFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls++
    return new Response(JSON.stringify({ error: { code: 'engine_degraded', message: 'The emergency translation model was needed too often. Try again later.' } }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  try {
    await assert.rejects(
      translateParagraphs(['hello'], { pair: { source: 'en', target: 'kr' } }),
      (error: unknown) => {
        assert.ok(error instanceof TranslationServiceError)
        assert.equal(error.reason, 'engine_unavailable')
        assert.match(error.message, /needed too often/)
        return true
      },
    )
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = oldFetch
  }
})

test('quality metadata reaches the engine callback', async () => {
  const oldFetch = globalThis.fetch
  const quality: EngineQuality = {
    primaryModel: 'primary',
    secondaryModel: 'secondary',
    routes: { primary: 0, secondary: 0, floor: 1 },
    degraded: true,
  }
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ translations: ['안녕하세요'], engine: 'workers-ai', quality }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch
  let seen: EngineQuality | undefined
  try {
    const out = await translateParagraphs(['hello'], {
      pair: { source: 'en', target: 'kr' },
      onEngine: (_engine, value) => {
        seen = value
      },
    })
    assert.deepEqual(out, ['안녕하세요'])
    assert.deepEqual(seen, quality)
  } finally {
    globalThis.fetch = oldFetch
  }
})

test('needsEngineTranslation and countTranslationWork ignore empties and marker-only rows', needsRules, () => {
  assert.equal(needsEngineTranslation(''), false)
  assert.equal(needsEngineTranslation('   '), false)
  assert.equal(needsEngineTranslation('hello'), true)
  // Outline marker alone is a passthrough (common Korean outline label).
  assert.equal(needsEngineTranslation('가.'), false)
  const units = ['', 'hello', '  ', 'world', '나.']
  assert.equal(countTranslationWork(units), 2)
  assert.equal(countCompletedTranslationWork(units, new Map([[0, ''], [1, '안녕']])), 1)
})

test('onProgress starts at 0 of engine-work only and never counts empty cells as done', async () => {
  const oldFetch = globalThis.fetch
  const events: Array<[number, number]> = []
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { texts: string[] }
    // Only real texts should reach the proxy — not empties.
    assert.deepEqual(body.texts, ['hello', 'world'])
    return new Response(
      JSON.stringify({
        translations: body.texts.map((t) => `T(${t})`),
        engine: 'workers-ai',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  try {
    // 4 empties + 2 real: old progress would open at 4/6 ≈ 67%.
    const out = await translateParagraphs(['', 'hello', '', '', 'world', '  '], {
      pair: { source: 'en', target: 'kr' },
      onProgress: (done, total) => events.push([done, total]),
    })
    assert.deepEqual(out, ['', 'T(hello)', '', '', 'T(world)', ''])
    // First event is the honest seed; no intermediate empty-cell jumps.
    assert.deepEqual(events[0], [0, 2])
    assert.ok(events.every(([, total]) => total === 2), 'total stays at engine-work count')
    assert.ok(
      events.every(([done]) => done <= 2),
      'done never exceeds engine-work count',
    )
    // Never reports a mid-state where done is empty-inflated (e.g. 4/6).
    assert.equal(
      events.some(([done, total]) => done > 0 && total > 2),
      false,
    )
    assert.deepEqual(events[events.length - 1], [2, 2])
  } finally {
    globalThis.fetch = oldFetch
  }
})

test('user abort rejects immediately and stops further proxy calls', async () => {
  const oldFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls++
    await new Promise((r) => setTimeout(r, 200))
    return new Response(JSON.stringify({ translations: ['x'], engine: 'workers-ai' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  const aborter = new AbortController()
  const keepAlive = setTimeout(() => {}, 5_000)
  try {
    const pending = translateParagraphs(['one', 'two', 'three', 'four', 'five'], {
      pair: { source: 'en', target: 'kr' },
      signal: aborter.signal,
      timeoutMs: 5_000,
    })
    await new Promise((r) => setTimeout(r, 20))
    aborter.abort()
    await assert.rejects(pending, (err: unknown) => {
      assert.equal((err as Error).name, 'AbortError')
      return true
    })
    const callsAfterAbort = calls
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(calls, callsAfterAbort, 'no new proxy calls after abort')
  } finally {
    clearTimeout(keepAlive)
    globalThis.fetch = oldFetch
  }
})

test('terminal batch failure aborts without late callbacks or new batches', async () => {
  const oldFetch = globalThis.fetch
  const items: number[] = []
  const progress: Array<[number, number]> = []
  let engines = 0
  let calls = 0
  const paragraphs = Array.from({ length: 24 }, (_, i) => `paragraph ${i}`)
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const call = ++calls
    if (call === 1) {
      return new Response(JSON.stringify({ error: { code: 'service_capacity', message: 'capacity' } }), { status: 503 })
    }
    const { texts } = JSON.parse(String(init?.body)) as { texts: string[] }
    return new Response(JSON.stringify({ engine: 'workers-ai', translations: texts.map(t => `T(${t})`) }))
  }) as typeof fetch
  try {
    await assert.rejects(
      translateParagraphs(paragraphs, {
        pair: { source: 'en', target: 'kr' },
        onItem: ({ index }) => items.push(index),
        onProgress: (done, total) => progress.push([done, total]),
        onEngine: () => { engines++ },
      }),
      (error: unknown) => {
        assert.ok(error instanceof TranslationServiceError)
        assert.equal(error.reason, 'service_capacity')
        return true
      },
    )
    assert.deepEqual(items, [])
    assert.deepEqual(progress, [[0, 24]])
    assert.equal(engines, 0)
    // Serial concurrency: only the failing batch started; no sibling/next batch.
    assert.equal(calls, 1, 'queued second batch must not start after terminal failure')
    assert.deepEqual(await translateParagraphs(['fresh run'], { pair: { source: 'en', target: 'kr' } }), ['T(fresh run)'])
    assert.deepEqual(items, [])
  } finally {
    globalThis.fetch = oldFetch
  }
})


test('Workers AI daily quota pauses immediately with its message instead of retrying', async () => {
  setMtEngineRoute('hosted')
  const oldFetch = globalThis.fetch
  let calls = 0
  const message = 'Cloudflare AI daily free limit is exhausted. Try again after the daily reset at 09:00 KST.'
  globalThis.fetch = (async () => {
    calls++
    return new Response(JSON.stringify({ error: { code: 'workers_ai_quota', message } }), { status: 502 })
  }) as typeof fetch
  try {
    await assert.rejects(
      translateParagraphs(['hello'], { pair: { source: 'en', target: 'kr' } }),
      (error: unknown) => {
        assert.ok(error instanceof TranslationServiceError)
        assert.equal(error.reason, 'service_capacity')
        assert.equal(error.message, message)
        return true
      },
    )
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = oldFetch
  }
})


test('DeepL failure preserves its pause message without switching provider or retrying', async () => {
  const oldFetch = globalThis.fetch
  setMtEngineRoute('hosted')
  let calls = 0
  globalThis.fetch = (async () => { calls++; return new Response(JSON.stringify({ error: { code: 'deepl_unavailable', message: 'DeepL is unavailable. Resume to retry with DeepL.' } }), { status: 502 }) }) as typeof fetch
  try {
    await assert.rejects(translateParagraphs(['Hello.'], { pair: { source: 'en', target: 'kr' } }), (error: unknown) => {
      assert.ok(error instanceof TranslationServiceError)
      assert.equal(error.reason, 'service_capacity')
      assert.match(error.message, /Resume to retry with DeepL/)
      return true
    })
    assert.equal(calls, 1)
  } finally { globalThis.fetch = oldFetch }
})

test('translation_rejected is sent once and shows the server message', async () => {
  const oldFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls++
    return new Response(
      JSON.stringify({ error: { code: 'translation_rejected', message: 'No draft of this passage passed the accuracy checks.' } }),
      { status: 502, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  try {
    await assert.rejects(
      translateParagraphs(['hello'], { pair: { source: 'en', target: 'kr' } }),
      (error: unknown) => {
        assert.ok(error instanceof TranslationServiceError)
        assert.equal(error.reason, 'engine_unavailable')
        assert.match(error.message, /accuracy checks/)
        return true
      },
    )
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = oldFetch
  }
})

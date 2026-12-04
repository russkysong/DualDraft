import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_AI_DAILY_NEURON_BUDGET,
  aiBudgetClock,
  aiBudgetKvKey,
  aiBudgetWriteRetry,
  dailyNeuronBudget,
  estimateCallNeurons,
  estimateRequestNeurons,
  onRequestPost,
} from '../../functions/api/translate.ts'
import { memoryKv } from './helpers/memory-kv.mts'

const FIXED_NOW = Date.parse('2026-12-04T12:00:00Z')
const NEXT_DAY = Date.parse('2026-12-05T00:00:01Z')

function translateRequest(ip: string, text = 'The Order Form governs.') {
  return new Request('https://dualdraft.test/api/translate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({ texts: [text], source: 'en', target: 'ru' }),
  })
}

function recordingAi() {
  const calls: string[] = []
  const AI = {
    async run(model: string) {
      calls.push(model)
      return { choices: [{ message: { content: 'Форма заказа действует.' }, finish_reason: 'stop' }] }
    },
  }
  return { AI, calls }
}

async function withClock<T>(now: number, fn: () => Promise<T>): Promise<T> {
  const saved = aiBudgetClock.now
  aiBudgetClock.now = () => now
  try {
    return await fn()
  } finally {
    aiBudgetClock.now = saved
  }
}

test('the default daily budget is used when the env var is unset or invalid', () => {
  assert.equal(dailyNeuronBudget({}), DEFAULT_AI_DAILY_NEURON_BUDGET)
  assert.equal(dailyNeuronBudget({ AI_DAILY_NEURON_BUDGET: '' }), DEFAULT_AI_DAILY_NEURON_BUDGET)
  assert.equal(dailyNeuronBudget({ AI_DAILY_NEURON_BUDGET: 'nope' }), DEFAULT_AI_DAILY_NEURON_BUDGET)
  assert.equal(dailyNeuronBudget({ AI_DAILY_NEURON_BUDGET: '0' }), DEFAULT_AI_DAILY_NEURON_BUDGET)
  assert.equal(dailyNeuronBudget({ AI_DAILY_NEURON_BUDGET: '-5' }), DEFAULT_AI_DAILY_NEURON_BUDGET)
  assert.equal(dailyNeuronBudget({ AI_DAILY_NEURON_BUDGET: '500' }), 500)
})

test('a request under the daily budget is translated and the counter increases', async () => {
  const kv = memoryKv()
  const ai = recordingAi()
  const response = await withClock(FIXED_NOW, () =>
    onRequestPost({ request: translateRequest('203.0.113.201'), env: { AI: ai.AI, RATE_LIMIT: kv } } as never),
  )
  assert.equal(response.status, 200)
  assert.ok(ai.calls.length >= 1)
  const used = Number.parseInt((await kv.get(aiBudgetKvKey(FIXED_NOW))) ?? '0', 10)
  assert.ok(used > 0, `expected a positive neuron count, got ${used}`)
})

test('a request over the daily budget returns 503 and does not call the AI', async () => {
  const kv = memoryKv({ [aiBudgetKvKey(FIXED_NOW)]: String(DEFAULT_AI_DAILY_NEURON_BUDGET) })
  const ai = recordingAi()
  const response = await withClock(FIXED_NOW, () =>
    onRequestPost({ request: translateRequest('203.0.113.202'), env: { AI: ai.AI, RATE_LIMIT: kv } } as never),
  )
  assert.equal(response.status, 503)
  const body = (await response.json()) as { error: { code: string; message: string } }
  assert.equal(body.error.code, 'workers_ai_budget')
  assert.match(body.error.message, /00:00 UTC/)
  assert.deepEqual(ai.calls, [])
})

test('the daily budget resets at the next UTC midnight', async () => {
  const kv = memoryKv({ [aiBudgetKvKey(FIXED_NOW)]: String(DEFAULT_AI_DAILY_NEURON_BUDGET) })
  const ai = recordingAi()
  const blocked = await withClock(FIXED_NOW, () =>
    onRequestPost({ request: translateRequest('203.0.113.203'), env: { AI: ai.AI, RATE_LIMIT: kv } } as never),
  )
  assert.equal(blocked.status, 503)
  assert.deepEqual(ai.calls, [])

  const allowed = await withClock(NEXT_DAY, () =>
    onRequestPost({ request: translateRequest('203.0.113.204'), env: { AI: ai.AI, RATE_LIMIT: kv } } as never),
  )
  assert.equal(allowed.status, 200)
  assert.ok(ai.calls.length >= 1)
  const today = Number.parseInt((await kv.get(aiBudgetKvKey(NEXT_DAY))) ?? '0', 10)
  assert.ok(today > 0, `expected today's counter to increase, got ${today}`)
  assert.equal(await kv.get(aiBudgetKvKey(FIXED_NOW)), String(DEFAULT_AI_DAILY_NEURON_BUDGET))
})

test('a missing KV binding fails closed on the AI path', async () => {
  const ai = recordingAi()
  const response = await onRequestPost({
    request: translateRequest('203.0.113.205'),
    env: { AI: ai.AI },
  } as never)
  assert.equal(response.status, 503)
  const body = (await response.json()) as { error: { code: string } }
  assert.equal(body.error.code, 'workers_ai_budget_unavailable')
  assert.deepEqual(ai.calls, [])
})

test('the DeepL path still runs when the AI budget KV is missing', async () => {
  const ai = recordingAi()
  const before = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /api-free\.deepl\.com/)
    const body = JSON.parse(String((init as RequestInit).body))
    return new Response(JSON.stringify({ translations: body.text.map(() => ({ text: '안녕.' })) }), { status: 200 })
  }
  try {
    const response = await onRequestPost({
      request: new Request('https://dualdraft.test/api/translate', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'cf-connecting-ip': '203.0.113.206',
          'x-dd-unlock': 'passphrase',
        },
        body: JSON.stringify({ texts: ['Hello.'], source: 'en', target: 'kr' }),
      }),
      env: {
        AI: ai.AI,
        DEEPL_UNLOCK: 'passphrase',
        DEEPL_API_KEY: 'test-key:fx',
      },
    } as never)
    assert.equal(response.status, 200)
    const body = (await response.json()) as { engine: string; translations: string[] }
    assert.equal(body.engine, 'deepl')
    assert.deepEqual(body.translations, ['안녕.'])
    assert.deepEqual(ai.calls, [])
  } finally {
    globalThis.fetch = before
  }
})

function usageAi(prompt_tokens: number, completion_tokens: number) {
  const calls: string[] = []
  const AI = {
    async run(model: string) {
      calls.push(model)
      return {
        choices: [{ message: { content: 'Форма заказа действует.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens, completion_tokens },
      }
    },
  }
  return { AI, calls }
}

test('the counter settles down to real usage when the estimate was high', async () => {
  const kv = memoryKv()
  const ai = usageAi(10, 5)
  const estimate = estimateRequestNeurons(['The Order Form governs.'], 'en', 'ru')
  const response = await withClock(FIXED_NOW, () =>
    onRequestPost({ request: translateRequest('203.0.113.207'), env: { AI: ai.AI, RATE_LIMIT: kv } } as never),
  )
  assert.equal(response.status, 200)
  const real = ai.calls.reduce((n, model) => n + estimateCallNeurons(model, 10, 5), 0)
  assert.ok(real < estimate, `test needs real (${real}) below the estimate (${estimate})`)
  assert.equal(await kv.get(aiBudgetKvKey(FIXED_NOW)), String(real))
})

test('the counter rises to real usage when the estimate was low', async () => {
  const kv = memoryKv()
  const ai = usageAi(200_000, 100_000)
  const estimate = estimateRequestNeurons(['The Order Form governs.'], 'en', 'ru')
  const response = await withClock(FIXED_NOW, () =>
    onRequestPost({ request: translateRequest('203.0.113.208'), env: { AI: ai.AI, RATE_LIMIT: kv } } as never),
  )
  assert.equal(response.status, 200)
  const real = ai.calls.reduce((n, model) => n + estimateCallNeurons(model, 200_000, 100_000), 0)
  assert.ok(real > estimate, `test needs real (${real}) above the estimate (${estimate})`)
  assert.equal(await kv.get(aiBudgetKvKey(FIXED_NOW)), String(real))
})

function countingKv(initial: Record<string, string> = {}, failPuts = 0) {
  const kv = memoryKv(initial)
  const budgetPuts: string[] = []
  let failures = failPuts
  return {
    kv: {
      ...kv,
      async put(key: string, value: string, opts?: { expirationTtl?: number }) {
        if (key.startsWith('ai-neurons:')) {
          if (failures > 0) {
            failures--
            throw new Error('KV PUT failed: 429 Too Many Requests')
          }
          budgetPuts.push(value)
        }
        return kv.put(key, value, opts)
      },
    },
    budgetPuts,
  }
}

test('each AI request writes the daily counter once, with its real cost', async () => {
  const { kv, budgetPuts } = countingKv()
  const ai = usageAi(10, 5)
  const response = await withClock(FIXED_NOW, () =>
    onRequestPost({ request: translateRequest('203.0.113.209'), env: { AI: ai.AI, RATE_LIMIT: kv } } as never),
  )
  assert.equal(response.status, 200)
  const real = ai.calls.reduce((n, model) => n + estimateCallNeurons(model, 10, 5), 0)
  assert.deepEqual(budgetPuts, [String(real)])
})

test('a refused counter write is retried once', async () => {
  const savedWait = aiBudgetWriteRetry.ms
  aiBudgetWriteRetry.ms = 0
  try {
    const { kv, budgetPuts } = countingKv({}, 1)
    const ai = usageAi(10, 5)
    const response = await withClock(FIXED_NOW, () =>
      onRequestPost({ request: translateRequest('203.0.113.210'), env: { AI: ai.AI, RATE_LIMIT: kv } } as never),
    )
    assert.equal(response.status, 200)
    const real = ai.calls.reduce((n, model) => n + estimateCallNeurons(model, 10, 5), 0)
    assert.deepEqual(budgetPuts, [String(real)])
    assert.equal(await kv.get(aiBudgetKvKey(FIXED_NOW)), String(real))
  } finally {
    aiBudgetWriteRetry.ms = savedWait
  }
})

test('a refused request writes nothing to the daily counter', async () => {
  const { kv, budgetPuts } = countingKv({ [aiBudgetKvKey(FIXED_NOW)]: String(DEFAULT_AI_DAILY_NEURON_BUDGET) })
  const ai = usageAi(10, 5)
  const response = await withClock(FIXED_NOW, () =>
    onRequestPost({ request: translateRequest('203.0.113.211'), env: { AI: ai.AI, RATE_LIMIT: kv } } as never),
  )
  assert.equal(response.status, 503)
  assert.deepEqual(budgetPuts, [])
  assert.deepEqual(ai.calls, [])
})

test('requests running at once in one isolate cannot together pass the budget', async () => {
  const kv = memoryKv()
  const estimate = estimateRequestNeurons(['The Order Form governs.'], 'en', 'ru')
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const AI = {
    async run() {
      await gate
      return { choices: [{ message: { content: 'Форма заказа действует.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }
    },
  }
  const env = { AI, RATE_LIMIT: kv, AI_DAILY_NEURON_BUDGET: String(estimate + 1) }
  await withClock(FIXED_NOW, async () => {
    const first = onRequestPost({ request: translateRequest('203.0.113.212'), env } as never)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const second = await onRequestPost({ request: translateRequest('203.0.113.213'), env } as never)
    assert.equal(second.status, 503)
    release()
    assert.equal((await first).status, 200)
  })
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { CAPACITY_RETRY_AFTER, isWorkersAiCapacityError, onRequestPost, PRIMARY_MODEL } from '../../functions/api/translate.ts'
import { memoryKv } from './helpers/memory-kv.mts'

const CAPACITY = '3040: Capacity temporarily exceeded, please try again.'
const DAILY = '4006: You have used up your daily free allocation of 10,000 neurons'

function post(run: (model: string) => Promise<unknown>, ip: string) {
  return onRequestPost({
    request: new Request('https://dualdraft.test/api/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: JSON.stringify({ texts: ['The Order Form governs.'], source: 'en', target: 'ru' }),
    }),
    env: { AI: { run }, RATE_LIMIT: memoryKv() },
  } as never)
}

const answer = { choices: [{ message: { content: 'Форма заказа действует.' }, finish_reason: 'stop' }] }

test('3040 is capacity; 4006 is the daily limit', () => {
  assert.equal(isWorkersAiCapacityError(new Error(CAPACITY)), true)
  assert.equal(isWorkersAiCapacityError(new Error(DAILY)), false)
})

test('a capacity blip on the primary is retried once and the retry answers', async () => {
  const wait = CAPACITY_RETRY_AFTER.ms
  CAPACITY_RETRY_AFTER.ms = 0
  try {
    const calls: string[] = []
    const response = await post(async (model) => {
      calls.push(model)
      if (calls.length === 1) throw new Error(CAPACITY)
      return answer
    }, '203.0.113.81')
    assert.equal(response.status, 200)
    assert.deepEqual(calls, [PRIMARY_MODEL, PRIMARY_MODEL])
  } finally {
    CAPACITY_RETRY_AFTER.ms = wait
  }
})

test('capacity on every model is an engine failure, never the daily-limit message', async () => {
  const wait = CAPACITY_RETRY_AFTER.ms
  CAPACITY_RETRY_AFTER.ms = 0
  try {
    const response = await post(async () => { throw new Error(CAPACITY) }, '203.0.113.82')
    assert.equal(response.status, 502)
    const body = (await response.json()) as { error: { code: string; message: string } }
    assert.equal(body.error.code, 'all_engines_failed')
    assert.doesNotMatch(body.error.message, /daily/)
  } finally {
    CAPACITY_RETRY_AFTER.ms = wait
  }
})

test('the real daily limit still stops with workers_ai_quota', async () => {
  const response = await post(async () => { throw new Error(DAILY) }, '203.0.113.83')
  assert.equal(response.status, 502)
  const body = (await response.json()) as { error: { code: string } }
  assert.equal(body.error.code, 'workers_ai_quota')
})

test('drafts that every check rejects are translation_rejected, not an outage', async () => {
  const calls: string[] = []
  const response = await onRequestPost({
    request: new Request('https://dualdraft.test/api/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.84' },
      body: JSON.stringify({ texts: ['Pay 904217 within 30 days.'], source: 'en', target: 'ru' }),
    }),
    env: {
      AI: {
        run: async (model: string) => {
          calls.push(model)
          // Every model answers, but every draft drops the reference number.
          return { choices: [{ message: { content: 'Оплатить в течение 30 дней.' }, finish_reason: 'stop' }], translated_text: 'Оплатить в течение 30 дней.' }
        },
      },
      RATE_LIMIT: memoryKv(),
    },
  } as never)
  assert.equal(response.status, 502)
  const body = (await response.json()) as { error: { code: string; message: string } }
  assert.equal(body.error.code, 'translation_rejected')
  assert.doesNotMatch(body.error.message, /unavailable/)
  assert.ok(calls.length >= 2, 'the ladder still tried more than one model')
})

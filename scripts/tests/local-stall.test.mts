/**
 * Local stall contract: token budget, and a model miss is not "Ollama is down".
 * No live Ollama call.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DUALDRAFT_ENGINE_NO_LISTEN = '1'
const {
  localPredictBudget,
  groupLocalWork,
  splitLocalParagraphs,
  settleLocalTranslations,
  settleLocalGroups,
  LocalEngineDown,
  LocalTranslateMiss,
} = await import('../../engine/server.mts')

describe('local predict budget', () => {
  it('floors a short clause at 64 tokens', () => {
    assert.equal(localPredictBudget(''), 64)
    assert.equal(localPredictBudget('The parties agree.'), 64)
  })

  it('uses two tokens per source character between the floor and the ceiling', () => {
    assert.equal(localPredictBudget('x'.repeat(100)), 200)
    assert.equal(localPredictBudget('x'.repeat(400)), 800)
  })

  it('caps a long clause at 1024 tokens', () => {
    assert.equal(localPredictBudget('x'.repeat(790)), 1024)
    assert.equal(localPredictBudget('x'.repeat(20_000)), 1024)
  })
})

describe('local paragraph groups', () => {
  it('shares up to four short paragraphs in one call', () => {
    const texts = Array.from({ length: 5 }, (_, i) => `Clause ${i}.`)
    assert.deepEqual(groupLocalWork(texts), [
      [0, 1, 2, 3],
      [4],
    ])
  })

  it('keeps a ceiling-length paragraph in its own call', () => {
    const texts = ['Short clause.', 'x'.repeat(790), 'Another short clause.']
    assert.deepEqual(groupLocalWork(texts), [[0], [1], [2]])
  })

  it('splits a numbered reply and rejects a short reply', () => {
    assert.deepEqual(splitLocalParagraphs('[1] 첫째.\n[2] 둘째.', 2), ['첫째.', '둘째.'])
    assert.equal(splitLocalParagraphs('[1] 첫째.', 2), null)
  })

  it('falls back to one paragraph when a group reply does not line up', async () => {
    const calls: number[] = []
    const settled = await settleLocalGroups(['One.', 'Two.'], async (parts) => {
      calls.push(parts.length)
      if (parts.length > 1) throw new LocalTranslateMiss('split')
      return [`ko:${parts[0]}`]
    })
    assert.equal(settled.status, 200)
    if (settled.status !== 200) return
    assert.deepEqual(settled.translations, ['ko:One.', 'ko:Two.'])
    assert.equal(settled.floor, 0)
    assert.deepEqual(calls, [2, 1, 1])
  })
})

describe('local batch settlement', () => {
  it('returns 200 degraded when every paragraph is a guard miss', async () => {
    const texts = ['Article 1. Payment is due.', 'Article 2. Notice is required.']
    const settled = await settleLocalTranslations(texts, async () => {
      throw new LocalTranslateMiss('ollama_guard_reject')
    })
    assert.equal(settled.status, 200)
    if (settled.status !== 200) return
    assert.deepEqual(settled.translations, texts)
    assert.equal(settled.floor, 2)
    assert.equal(settled.work, 2)
  })

  it('returns 200 degraded when generation is aborted', async () => {
    const texts = ['Keep this clause.']
    const settled = await settleLocalTranslations(texts, async () => {
      throw new LocalTranslateMiss('aborted')
    })
    assert.equal(settled.status, 200)
    if (settled.status !== 200) return
    assert.equal(settled.floor, 1)
    assert.deepEqual(settled.translations, texts)
  })

  it('returns 502 when Ollama is unreachable, even after a successful sibling', async () => {
    const settled = await settleLocalTranslations(['First.', 'Second.'], async (text) => {
      if (text === 'Second.') throw new LocalEngineDown('ollama_unreachable')
      return '첫째.'
    })
    assert.equal(settled.status, 502)
  })

  it('keeps a mixed batch on 200 when only one paragraph misses', async () => {
    const settled = await settleLocalTranslations(['First.', 'Second.'], async (text) => {
      if (text === 'Second.') throw new LocalTranslateMiss('ollama_guard_reject')
      return '첫째.'
    })
    assert.equal(settled.status, 200)
    if (settled.status !== 200) return
    assert.deepEqual(settled.translations, ['첫째.', 'Second.'])
    assert.equal(settled.floor, 1)
    assert.equal(settled.work, 2)
  })
})

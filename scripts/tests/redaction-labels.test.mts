import assert from 'node:assert/strict'
import test from 'node:test'
import {
  substituteRedactionLabels,
  restoreRedactionLabels,
  translateParagraphs,
  needsEngineTranslation,
  countTranslationWork,
} from '../../src/engine.ts'

test('substitute/restore round-trip keeps three mixed labels byte-identical', () => {
  const src =
    '[Person 1] agrees to pay [Amount 1] to [Organization 2] within 30 days.'
  const { body, labels } = substituteRedactionLabels(src)
  assert.equal(labels.length, 3)
  assert.equal(labels[0], '[Person 1]')
  assert.equal(labels[1], '[Amount 1]')
  assert.equal(labels[2], '[Organization 2]')
  assert.ok(body.includes('⟦0⟧'))
  assert.ok(body.includes('⟦1⟧'))
  assert.ok(body.includes('⟦2⟧'))
  assert.ok(!body.includes('Person'))
  const mock = body
    .replace('agrees to pay', '동의하며 지급한다')
    .replace('to', '에게')
    .replace('within 30 days.', '30일 이내에.')
  const restored = restoreRedactionLabels(mock, labels)
  assert.equal(restored.includes('[Person 1]'), true)
  assert.equal(restored.includes('[Amount 1]'), true)
  assert.equal(restored.includes('[Organization 2]'), true)
  assert.match(restored, /\[Person 1\].*\[Amount 1\].*\[Organization 2\]/)
})

test('restore tolerates spaced / full-width placeholder digits', () => {
  const labels = ['[Person 1]', 'Amount 2']
  assert.equal(restoreRedactionLabels('⟦ 0 ⟧ and ⟦１⟧', labels), '[Person 1] and Amount 2')
})

test('label-only paragraphs need no engine work', () => {
  assert.equal(needsEngineTranslation('[Person 1]'), false)
  assert.equal(needsEngineTranslation('Person 1'), false)
  assert.equal(needsEngineTranslation('[Person 1] agrees'), true)
  assert.equal(countTranslationWork(['[Person 1]', 'Hello', '']), 1)
})

test('translateParagraphs: label-only cells make zero proxy calls', async () => {
  let calls = 0
  const prev = globalThis.fetch
  globalThis.fetch = (async () => {
    calls++
    return new Response(JSON.stringify({ translations: ['x'], engine: 'workers-ai' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  try {
    const out = await translateParagraphs(
      ['[Person 1]', 'Person 2', '[Amount 1] [Organization 2]'],
      { pair: { source: 'en', target: 'kr' } },
    )
    assert.equal(calls, 0)
    assert.deepEqual(out, ['[Person 1]', 'Person 2', '[Amount 1] [Organization 2]'])
  } finally {
    globalThis.fetch = prev
  }
})

test('translateParagraphs: substitutes labels, restores after mock MT', async () => {
  let calls = 0
  let seen: string[] = []
  const prev = globalThis.fetch
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls++
    const body = JSON.parse(String(init?.body ?? '{}')) as { texts: string[] }
    seen = body.texts
    const translations = body.texts.map((t) => t.replace('agrees to pay', '지급한다'))
    return new Response(JSON.stringify({ translations, engine: 'workers-ai' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  try {
    const src = '[Person 1] agrees to pay [Amount 1] to Organization X.'
    const out = await translateParagraphs([src], { pair: { source: 'en', target: 'kr' } })
    assert.equal(calls, 1)
    assert.ok(seen[0]?.includes('⟦0⟧'), `proxy saw placeholders: ${seen[0]}`)
    assert.ok(!seen[0]?.includes('Person 1'), 'raw label must not reach proxy')
    assert.equal(out[0], '[Person 1] 지급한다 [Amount 1] to Organization X.')
  } finally {
    globalThis.fetch = prev
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { apiBase, getMtEngineRoute, setMtEngineRoute, translateParagraphs } from '../../src/engine.ts'
import { loadMtEngineChoice } from '../../src/storage.ts'
import { freeHostedOverCapMessage, sizeEntitlementFor } from '../../src/size-tiers.ts'

function browserAt(url: string, run: () => void | Promise<void>) {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: new URL(url) } })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => key === 'dualdraft.mtEngine' ? 'local' : null },
  })
  return Promise.resolve().then(run).finally(() => {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage)
    else Reflect.deleteProperty(globalThis, 'localStorage')
    setMtEngineRoute('hosted')
  })
}

test('public origins ignore saved Local before setting route and entitlement', async () => {
  for (const url of ['https://dualdraft.pages.dev/app/', 'https://preview.example/app/', 'http://localhost.example/app/']) {
    await browserAt(url, () => {
      const choice = loadMtEngineChoice()
      assert.equal(choice, 'hosted')
      setMtEngineRoute(choice)
      assert.equal(apiBase(), '')
      assert.equal(sizeEntitlementFor({ local: choice === 'local', unlocked: false }), 'free_hosted')
      assert.equal(sizeEntitlementFor({ local: choice === 'local', unlocked: true }), 'elevated')
    })
  }
})

test('public translation cannot be switched to loopback even by a stale caller', async () => {
  await browserAt('https://dualdraft.pages.dev/app/', async () => {
    setMtEngineRoute('local')
    assert.equal(getMtEngineRoute(), 'hosted')
    const originalFetch = globalThis.fetch
    const requests: string[] = []
    globalThis.fetch = (async (url) => {
      requests.push(String(url))
      return Response.json({ translations: ['안녕하세요'], engine: 'workers-ai' })
    }) as typeof fetch
    try {
      await translateParagraphs(['Hello'], { pair: { source: 'en', target: 'kr' } })
      assert.deepEqual(requests, ['/api/translate'])
    } finally { globalThis.fetch = originalFetch }
  })
})

test('downloaded files and loopback hosts retain Local and elevated limits', async () => {
  for (const url of ['file:///tmp/DualDraft.html', 'http://localhost:23187/', 'http://127.0.0.1:23187/', 'http://[::1]:23187/']) {
    await browserAt(url, () => {
      assert.equal(loadMtEngineChoice(), 'local')
      setMtEngineRoute('local')
      assert.equal(apiBase(), 'http://127.0.0.1:23173')
      assert.equal(sizeEntitlementFor({ local: getMtEngineRoute() === 'local', unlocked: false }), 'elevated')
      setMtEngineRoute('hosted')
      assert.equal(apiBase(), url.startsWith('file:') ? 'https://dualdraft.pages.dev' : '')
    })
  }
})

test('public over-cap messages offer an available action, without local setup or unlock instructions', async () => {
  await browserAt('https://dualdraft.pages.dev/app/', () => {
    for (const kind of ['file', 'pdf_pages', 'paragraphs'] as const) {
      const message = freeHostedOverCapMessage(kind, kind === 'file' ? 5 * 1024 * 1024 : 20)
      assert.doesNotMatch(message, /Ollama|Local|unlock/)
      assert.match(message, /smaller|split/i)
    }
  })
})

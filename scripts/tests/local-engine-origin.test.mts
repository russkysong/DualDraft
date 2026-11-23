/**
 * Local engine trust boundary: only the downloaded app (Origin: null) and
 * loopback pages may call it, and an oversized body is refused unbuffered.
 * No Ollama call: every request here is rejected before translation.
 */
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

process.env.DUALDRAFT_ENGINE_NO_LISTEN = '1'
const { server, isAllowedOrigin, MAX_BODY_BYTES } = await import('../../engine/server.mts')

let base = ''
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => new Promise<void>((resolve) => server.close(() => resolve())))

// Same source and target: rejected right after parsing, so no model is needed.
const BODY = JSON.stringify({ texts: ['hi'], source: 'en', target: 'en' })

test('origin allowlist covers the downloaded app and loopback only', () => {
  for (const ok of [undefined, 'null', 'http://localhost:5173', 'http://127.0.0.1:8788', 'http://[::1]:5173']) {
    assert.equal(isAllowedOrigin(ok), true, String(ok))
  }
  for (const bad of ['https://evil.example', 'https://dualdraft.pages.dev', 'http://localhost.evil.example', 'file://', '']) {
    assert.equal(isAllowedOrigin(bad), false, bad)
  }
})

test('a foreign website is refused on preflight, POST and health', async () => {
  const headers = { origin: 'https://evil.example' }
  for (const init of [{ method: 'OPTIONS', headers }, { method: 'POST', headers, body: BODY }, { headers }]) {
    const res = await fetch(`${base}${init.method ? '/api/translate' : '/health'}`, init)
    assert.equal(res.status, 403)
    assert.equal(res.headers.get('access-control-allow-origin'), null)
    await res.arrayBuffer()
  }
})

test('the downloaded app and loopback pages still reach the engine', async () => {
  for (const origin of ['null', 'http://localhost:5173']) {
    const pre = await fetch(`${base}/api/translate`, { method: 'OPTIONS', headers: { origin } })
    assert.equal(pre.status, 204)
    assert.equal(pre.headers.get('access-control-allow-origin'), origin)
    const res = await fetch(`${base}/api/translate`, { method: 'POST', headers: { origin }, body: BODY })
    assert.equal(res.status, 400)
    assert.equal(res.headers.get('access-control-allow-origin'), origin)
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'invalid_langs')
  }
})

test('an oversized body is refused with 413', async () => {
  const res = await fetch(`${base}/api/translate`, { method: 'POST', body: 'a'.repeat(MAX_BODY_BYTES + 1) })
  assert.equal(res.status, 413)
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'payload_too_large')
})

test('an oversized streamed body with no declared length is cut off', async () => {
  const http = await import('node:http')
  const status = await new Promise<number>((resolve, reject) => {
    const req = http.request(`${base}/api/translate`, { method: 'POST' }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', (err) => reject(err))
    const chunk = Buffer.alloc(64 * 1024, 0x61)
    // Chunked transfer: twice the cap, never announced in content-length.
    for (let sent = 0; sent < MAX_BODY_BYTES * 2; sent += chunk.length) req.write(chunk)
    req.end()
  })
  assert.equal(status, 413)
})

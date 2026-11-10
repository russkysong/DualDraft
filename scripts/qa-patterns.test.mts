import assert from 'node:assert/strict'
import test from 'node:test'
import { Worker } from 'node:worker_threads'
import { NESTED_REPEAT_MESSAGE, checkSegment, parsePatterns } from '../src/qa-checks.ts'
import { hasNestedRepeat, PatternRunner, runPatternJob, WORKER_READY, type PatternJob, type PatternReply, type WorkerLike } from '../src/qa-patterns.ts'

/** A real thread running the same job code as the browser worker. */
function nodeWorker(): WorkerLike {
  const w = new Worker(new URL('./fixtures/pattern-worker-node.mts', import.meta.url), { execArgv: ['--import', 'tsx'] })
  const like: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (job: PatternJob) => w.postMessage(job),
    terminate: () => void w.terminate(),
  }
  w.on('message', (data: PatternReply) => like.onmessage?.({ data }))
  w.on('error', (error) => like.onerror?.(error))
  return like
}

// Generous: a real worker thread can take seconds to start when the whole
// suite runs in parallel. Only the wait is long; the time limits are not.
const WAIT_MS = 60_000

const until = (cond: () => boolean, ms: number) =>
  new Promise<void>((resolve, reject) => {
    const t0 = Date.now()
    const tick = () => (cond() ? resolve() : Date.now() - t0 > ms ? reject(new Error('timed out waiting')) : setTimeout(tick, 10))
    tick()
  })

test('nested repeats are rejected up front with a line error', () => {
  for (const src of ['(a+)+$', '(a*)*', '(?:\\w+\\s?)+', '((ab)+c)*', '(x+y?){2,}', '(?<n>a+)+']) {
    assert.equal(hasNestedRepeat(src), true, src)
  }
  for (const src of ['[A-Z]{2}-\\d{4}', '(ab)+', '(a+)?', '(\\d{2}-\\d{4})+', '[(a+)+]', '\\(a+\\)+', '(a|b)*c', '(a+){2}']) {
    assert.equal(hasNestedRepeat(src), false, src)
  }
  const r = parsePatterns('[A-Z]{2}-\\d{4}\n(a+)+$\n/(\\w+\\s?)*$/i')
  assert.equal(r.patterns.length, 1)
  assert.deepEqual(r.lines, [1])
  assert.deepEqual(r.errors, [
    { line: 2, message: NESTED_REPEAT_MESSAGE },
    { line: 3, message: NESTED_REPEAT_MESSAGE },
  ])
})

test('worker runner: results arrive off the main thread and feed checkSegment', async () => {
  const { patterns } = parsePatterns('[A-Z]{2}-\\d{4}')
  let changes = 0
  const runner = new PatternRunner({ createWorker: nodeWorker, onChange: () => changes++ })
  runner.setPatterns(patterns)
  const opts = { pair: { source: 'en', target: 'kr' } as const, patterns, patternMatches: runner.matcher }
  assert.deepEqual(checkSegment('Ticket AB-1234', '티켓 AB-1243', opts).filter((f) => f.kind === 'pattern'), []) // pending
  await until(() => changes > 0, WAIT_MS)
  const pat = checkSegment('Ticket AB-1234', '티켓 AB-1243', opts).filter((f) => f.kind === 'pattern')
  assert.deepEqual(pat.map((f) => f.message), ['Pattern /[A-Z]{2}-\\d{4}/ changed: "AB-1234" became "AB-1243"'])
  runner.dispose()
})

test('worker runner: a catastrophic pattern hits the time limit, is turned off, the others still run', async () => {
  // (a|a)+$ has no nested repeat, so the up-front screen lets it through;
  // on thirty a's and a b it backtracks for far longer than any time limit.
  const { patterns, errors } = parsePatterns('(a|a)+$\n[A-Z]{2}-\\d{4}')
  assert.deepEqual(errors, [])
  let changes = 0
  const runner = new PatternRunner({ createWorker: nodeWorker, onChange: () => changes++, timeLimitMs: 300 })
  runner.setPatterns(patterns)
  const row = 'a'.repeat(30) + 'b AB-1234'
  const started = Date.now()
  assert.equal(runner.matcher(row, 0), null) // returns at once: the work is in the worker
  assert.ok(Date.now() - started < 100)
  await until(() => runner.timedOut.has(0) && runner.matcher(row, 1) !== null, WAIT_MS)
  assert.deepEqual([...runner.timedOut], [0])
  assert.deepEqual(runner.matcher(row, 1), [[32, 39]])
  assert.equal(runner.matcher(row, 0), null) // stays off
  runner.dispose()
})

test('worker runner: a timed-out pattern stays off while other lines change; editing it turns it back on; no worker means unavailable', async () => {
  let changes = 0
  const sent: string[][] = []
  const recording = (): WorkerLike => {
    const w = nodeWorker()
    const post = w.postMessage
    w.postMessage = (job) => { sent.push(job.patterns.map((p) => p.source)); post(job) }
    return w
  }
  const runner = new PatternRunner({ createWorker: recording, onChange: () => changes++, timeLimitMs: 300 })
  runner.setPatterns(parsePatterns('(a|a)+$').patterns)
  runner.matcher('a'.repeat(30) + 'b', 0)
  await until(() => runner.timedOut.size === 1, WAIT_MS)
  sent.length = 0
  // Adding a line keeps the slow one off at once, without running it again.
  runner.setPatterns(parsePatterns('(a|a)+$\nb$').patterns)
  assert.deepEqual([...runner.timedOut], [0])
  runner.matcher('a'.repeat(30) + 'b', 1)
  await until(() => runner.matcher('a'.repeat(30) + 'b', 1) !== null, WAIT_MS)
  assert.deepEqual(sent, [['b$']], 'only the new line is sent to the worker')
  assert.deepEqual([...runner.timedOut], [0])
  // Editing the slow line itself is a new pattern, so it runs again.
  runner.setPatterns(parsePatterns('b$').patterns)
  assert.equal(runner.timedOut.size, 0)
  runner.matcher('a'.repeat(30) + 'b', 0)
  await until(() => runner.matcher('a'.repeat(30) + 'b', 0) !== null, WAIT_MS)
  assert.deepEqual(runner.matcher('a'.repeat(30) + 'b', 0), [[30, 31]])
  runner.dispose()

  const none = new PatternRunner({ createWorker: () => { throw new Error('blocked') }, onChange: () => changes++ })
  none.setPatterns(parsePatterns('b$').patterns)
  assert.equal(none.matcher('ab', 0), null)
  await until(() => none.unavailable, 1000)
})

/** In-process stand-in for a worker: reports ready after `startMs` (or never,
 *  or fails instead), then runs jobs on a timer like a real worker would. */
function fakeWorker(o: { startMs?: number; fail?: boolean }, log: string[] = []): () => WorkerLike {
  return () => {
    const queue: PatternJob[] = []
    let ready = false
    let dead = false
    const like: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage: (job) => {
        log.push('job')
        if (ready) setTimeout(() => run(job), 0)
        else queue.push(job)
      },
      terminate: () => void (dead = true),
    }
    const run = (job: PatternJob) => runPatternJob(job, (reply: PatternReply) => !dead && like.onmessage?.({ data: reply }))
    if (o.fail) setTimeout(() => !dead && like.onerror?.(new Error('blocked by worker-src')), 20)
    else if (o.startMs != null) {
      setTimeout(() => {
        if (dead) return
        ready = true
        log.push('ready')
        like.onmessage?.({ data: WORKER_READY })
        for (const job of queue.splice(0)) setTimeout(() => run(job), 0)
      }, o.startMs)
    }
    return like
  }
}

test('worker runner: the time limit starts when the worker is ready, not when it is created', async () => {
  // The worker takes longer to start than the time limit; the pattern itself is quick.
  let changes = 0
  const runner = new PatternRunner({ createWorker: fakeWorker({ startMs: 400 }), onChange: () => changes++, timeLimitMs: 100 })
  runner.setPatterns(parsePatterns('[A-Z]{2}-\\d{4}').patterns)
  assert.equal(runner.matcher('Ticket AB-1234', 0), null)
  await until(() => runner.matcher('Ticket AB-1234', 0) !== null, WAIT_MS)
  assert.deepEqual(runner.matcher('Ticket AB-1234', 0), [[7, 14]])
  assert.deepEqual([...runner.timedOut], [])
  assert.equal(runner.unavailable, false)
  runner.dispose()
})

test('worker runner: a worker that errors before ready (blocked by CSP) makes patterns unavailable, nothing times out', async () => {
  let created = 0
  let changes = 0
  const make = fakeWorker({ fail: true })
  const runner = new PatternRunner({ createWorker: () => (created++, make()), onChange: () => changes++, timeLimitMs: 50 })
  runner.setPatterns(parsePatterns('[A-Z]{2}-\\d{4}\nb$').patterns)
  runner.matcher('Ticket AB-1234', 0)
  runner.matcher('Ticket AB-1234', 1)
  await until(() => runner.unavailable, WAIT_MS)
  assert.deepEqual([...runner.timedOut], [])
  assert.ok(changes > 0)
  // Later rows do not start more workers.
  assert.equal(runner.matcher('Other AB-9999', 0), null)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(created, 1)
  runner.dispose()
})

test('worker runner: a worker that never reports ready is declared unavailable after the start limit', async () => {
  const runner = new PatternRunner({ createWorker: fakeWorker({}), onChange: () => {}, timeLimitMs: 50, startLimitMs: 200 })
  runner.setPatterns(parsePatterns('b$').patterns)
  runner.matcher('ab', 0)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(runner.unavailable, false)
  assert.deepEqual([...runner.timedOut], [])
  await until(() => runner.unavailable, WAIT_MS)
  assert.deepEqual([...runner.timedOut], [])
  runner.dispose()
})

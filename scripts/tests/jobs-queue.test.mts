import assert from 'node:assert/strict'
import test from 'node:test'
import { createQueue, countTranslatables, type Job } from '../../src/jobs.ts'

test('document row counts include passthroughs independently of engine progress', () => {
  assert.equal(countTranslatables([{ kind: 'paragraph', text: '(a)' }, { kind: 'table', rows: [['[Person 1]', '']] }]), 3)
})

const fakeJob = (id: string): Job => ({
  id, file: {} as File, ext: 'pdf', sizeBytes: 0, thumb: null,
  status: 'ready', blocks: null, pair: null,
  progress: { done: 0, total: 0 }, translated: new Map(), error: null,
})

function deferred() {
  let resolve!: () => void, reject!: (e: unknown) => void
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

test('queue never runs more than max workers at once', async () => {
  const gates = [deferred(), deferred(), deferred(), deferred()]
  let active = 0, peak = 0
  const q = createQueue(2, async (job) => {
    active++; peak = Math.max(peak, active)
    await gates[Number(job.id)].promise
    active--
  })
  gates.forEach((_, i) => q.add(fakeJob(String(i))))
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(q.activeCount(), 2)
  gates.forEach((g) => g.resolve())
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(peak, 2)
})

test('one failing job does not stop the others', async () => {
  const done: string[] = []
  const q = createQueue(2, async (job) => {
    if (job.id === 'boom') throw new Error('fail')
    done.push(job.id)
  })
  q.add(fakeJob('boom'))
  q.add(fakeJob('a'))
  q.add(fakeJob('b'))
  await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(done.sort(), ['a', 'b'])
})

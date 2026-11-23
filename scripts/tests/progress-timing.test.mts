import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BASELINE_MS_PER_BATCH_WAVE,
  baselineRemainingMs,
  displayProgressPct,
  estimateRemainingMs,
  resolveEtaMs,
  throughputPerMinute,
} from '../../src/progress-timing.ts'

test('estimateRemainingMs waits for two completion waves', () => {
  assert.equal(estimateRemainingMs({ done: 24, total: 96 }, [{ t: 1000, done: 24 }]), null)
})

test('estimateRemainingMs and throughput use completed rows per real interval', () => {
  const samples = [
    { t: 1000, done: 24 },
    { t: 2000, done: 48 },
  ]

  assert.equal(estimateRemainingMs({ done: 48, total: 96 }, samples), 2000)
  assert.equal(throughputPerMinute(samples), 1440)
})

test('baselineRemainingMs gives a prior for a 3-paragraph preview at start', () => {
  const eta = baselineRemainingMs({ done: 0, total: 3 }, 0)
  assert.equal(eta, BASELINE_MS_PER_BATCH_WAVE)
})

test('baselineRemainingMs counts down while the first batch is still pending', () => {
  const eta = baselineRemainingMs({ done: 0, total: 3 }, 10_000)
  assert.equal(eta, BASELINE_MS_PER_BATCH_WAVE - 10_000)
  assert.ok(eta! >= 3_000)
})

test('baselineRemainingMs extrapolates once some paragraphs finish', () => {
  // 1 of 3 done after 30s → ~60s left for the remaining 2
  const eta = baselineRemainingMs({ done: 1, total: 3 }, 30_000)
  assert.equal(eta, 60_000)
})

test('resolveEtaMs prefers live samples over the baseline', () => {
  const samples = [
    { t: 0, done: 0 },
    { t: 2_000, done: 1 },
  ]
  // Live: 2s per para × 2 remaining = 4s; baseline would be larger
  assert.equal(resolveEtaMs({ done: 1, total: 3 }, samples, 2_000), 4_000)
})

test('resolveEtaMs falls back to baseline when samples are insufficient', () => {
  assert.equal(resolveEtaMs({ done: 0, total: 3 }, [{ t: 0, done: 0 }], 0), BASELINE_MS_PER_BATCH_WAVE)
  assert.equal(resolveEtaMs({ done: 3, total: 3 }, [], 5_000), null)
})

test('displayProgressPct advances with elapsed time while work is still 0', () => {
  // 0 of 3 done, 5s elapsed, 20s remaining → 5/25 = 20%
  assert.equal(displayProgressPct({ done: 0, total: 3 }, 5_000, 20_000), 20)
  // At t=0 still 0 — not a fake jump
  assert.equal(displayProgressPct({ done: 0, total: 3 }, 0, 25_000), 0)
  // Within ~2s the bar must leave 0 so users are not alarmed
  const at2s = displayProgressPct({ done: 0, total: 3 }, 2_000, 23_000)
  assert.ok(at2s >= 7 && at2s <= 10, `expected ~8% at 2s, got ${at2s}`)
})

test('displayProgressPct never hits 100 until work is done', () => {
  assert.equal(displayProgressPct({ done: 0, total: 3 }, 120_000, 3_000), 98) // 120/123 ≈ 97.5 → 98, max 99
  assert.ok(displayProgressPct({ done: 2, total: 3 }, 60_000, 1_000) < 100)
  assert.equal(displayProgressPct({ done: 3, total: 3 }, 60_000, null), 100)
  assert.equal(displayProgressPct({ done: 0, total: 3 }, 0, 25_000, { building: true }), 100)
})

test('displayProgressPct prefers completed work when it outruns the clock estimate', () => {
  // 2 of 4 done = 50%; time says 10/110 ≈ 9% → show 50
  assert.equal(displayProgressPct({ done: 2, total: 4 }, 10_000, 100_000), 50)
})

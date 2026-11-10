export interface CompletionSample {
  t: number
  done: number
}

export interface ProgressCount {
  done: number
  total: number
}

const RECENT_WINDOW = 12

/** Client batching shape from `engine.ts` — used only for a prior wait estimate
 * before live completion samples exist. Matches MAX_BATCH_TEXTS / concurrency. */
export const ENGINE_BATCH_SIZE = 8
export const ENGINE_BATCH_CONCURRENCY = 2
/** Typical wall-clock for one concurrent wave (Llama-fast primary path).
 * Conservative: smoke often lands 5–30s; secondary Gemma recovery can be longer. */
export const BASELINE_MS_PER_BATCH_WAVE = 25_000

export function estimateRemainingMs(progress: ProgressCount, samples: CompletionSample[]): number | null {
  if (progress.total === 0 || progress.done >= progress.total) return null
  if (samples.length < 2) return null
  const recent = samples.slice(-RECENT_WINDOW)
  const first = recent[0]
  const last = recent[recent.length - 1]
  const span = last.t - first.t
  const doneSpan = last.done - first.done
  if (span <= 0 || doneSpan <= 0) return null
  return Math.round((span / doneSpan) * Math.max(0, progress.total - progress.done))
}

export function throughputPerMinute(samples: CompletionSample[]): number | null {
  if (samples.length < 2) return null
  const recent = samples.slice(-RECENT_WINDOW)
  const first = recent[0]
  const last = recent[recent.length - 1]
  const span = last.t - first.t
  const doneSpan = last.done - first.done
  if (span <= 0 || doneSpan <= 0) return null
  return 60_000 / (span / doneSpan)
}

/**
 * Prior wait when rolling samples are not ready yet (first batch still in flight,
 * or a small preview that finishes in one wave). Counts down against a wave-based
 * expectation so the user always sees a non-empty time remaining.
 */
export function baselineRemainingMs(progress: ProgressCount, elapsedMs: number): number | null {
  if (progress.total === 0 || progress.done >= progress.total) return null
  const batches = Math.max(1, Math.ceil(progress.total / ENGINE_BATCH_SIZE))
  const waves = Math.max(1, Math.ceil(batches / ENGINE_BATCH_CONCURRENCY))
  const expectedTotal = waves * BASELINE_MS_PER_BATCH_WAVE
  if (progress.done === 0) {
    return Math.max(3_000, Math.round(expectedTotal - Math.max(0, elapsedMs)))
  }
  const perDone = Math.max(0, elapsedMs) / progress.done
  return Math.max(1_000, Math.round(perDone * (progress.total - progress.done)))
}

/** Prefer live sample ETA; fall back to the wave baseline so wait UI never goes blank. */
export function resolveEtaMs(
  progress: ProgressCount | null,
  samples: CompletionSample[],
  elapsedMs: number,
): number | null {
  if (!progress || progress.total === 0 || progress.done >= progress.total) return null
  return estimateRemainingMs(progress, samples) ?? baselineRemainingMs(progress, elapsedMs)
}

/**
 * Ring/bar percent that moves with the clock, not only when rows finish.
 *
 * Work-only `done/total` stays frozen at 0% for whole slow batches (often
 * tens of seconds) and alarms users. This blends:
 *   - workFrac  = completed engine units (truth for finished work)
 *   - timeFrac  = elapsed / (elapsed + ETA) so the bar advances as wait time passes
 * and takes the max, capped at 99 until the job is actually done.
 */
export function displayProgressPct(
  progress: ProgressCount | null,
  elapsedMs: number,
  etaMs: number | null,
  opts?: { building?: boolean },
): number {
  if (opts?.building) return 100
  if (!progress || progress.total <= 0) return 0
  if (progress.done >= progress.total) return 100

  const workFrac = progress.done / progress.total
  let timeFrac = 0
  const elapsed = Math.max(0, elapsedMs)
  if (etaMs != null && etaMs >= 0) {
    const expected = elapsed + etaMs
    if (expected > 0) timeFrac = elapsed / expected
  } else if (elapsed > 0) {
    // No ETA yet: mild creep so the bar is never stuck for multi-second silence.
    timeFrac = Math.min(0.08, elapsed / 120_000)
  }

  const frac = Math.max(workFrac, timeFrac)
  return Math.min(99, Math.max(0, Math.round(frac * 100)))
}

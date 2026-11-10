/**
 * Per-job reactive timing / live-progress state for the multi-file LANE system
 * (offline build only, behind MULTI_FILE).
 *
 * The single-document flow keeps all of this state at App.svelte's module level
 * because there is exactly one document. The lane system needs the SAME rich
 * timing — ETA, throughput, latency sparkline, ready-at clock, elapsed ticker,
 * rotating tips, live row sheet, expand/copy — but once PER JOB, with up to two
 * running at a time. A reactive class (Svelte 5 runes in a `.svelte.ts` module)
 * gives each Job its own instance whose getters feed straight into JobDetail's
 * props when a lane is expanded, and whose `pct` / `etaDisplay` drive the
 * compact lane bar.
 *
 * The logic here is lifted verbatim from the single-document implementation in
 * App.svelte (the values JobDetail already consumes); it is not new behavior,
 * only re-scoped. Keeping it in one class means the lane and the expanded
 * JobDetail show identical numbers, and the single-document path is untouched.
 */
import { displayProgressPct, resolveEtaMs, throughputPerMinute, type CompletionSample } from './progress-timing'
import type { EngineQuality } from './engine'

/** Tips drawn from real properties of the tool — identical to App.svelte's
 * TIP_MESSAGES so the expanded lane reads the same as the single-doc view. */
export const TIP_MESSAGES: string[] = [
  'Cloudflare AI quality mode can take tens of seconds per batch — the timer above is an estimate, not a hard deadline.',
  'Outline markers (가., 제1조, ①…) are removed before translation and restored verbatim after.',
  'Your document is relayed to translate and never stored or logged by DualDraft (the engine processes it in flight).',
  'Bilingual rows are stitched in source order, regardless of completion order.',
  'Cancel anytime. Partial work is discarded — no half-finished .docx is saved.',
  'Tables are translated cell by cell, then rebuilt as real grids in the output.',
  'PDF text was reconstructed into paragraphs first, so wrapped lines stay together.',
]

/** Pretty elapsed/ETA: 0:42 / 12:05 / 1:14:30. Mirrors App.svelte.formatHms. */
export function formatHms(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  return `${m}:${s.toString().padStart(2, '0')}`
}

/** SVG sparkline path of recent per-paragraph latencies. Mirrors App.svelte. */
export function sparkPath(series: number[], w: number, h: number): string {
  if (series.length < 2) return ''
  const min = Math.min(...series)
  const max = Math.max(...series)
  const span = max - min || 1
  const stepX = w / (series.length - 1)
  return series
    .map((v, i) => {
      const x = i * stepX
      const y = h - ((v - min) / span) * h
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(' ')
}

/**
 * Holds one job's live-run state and the derived timing values JobDetail and
 * the compact lane render. One instance per Job. The engine's onProgress/onItem
 * callbacks for that job call `noteProgress` / `noteItem`; the worker brackets a
 * run with `startRun` / `endRun`.
 */
export class JobController {
  // ---- raw live state ----
  progress = $state<{ done: number; total: number } | null>(null)
  liveItems = $state<Array<{ index: number; source: string; translation: string }>>([])
  expandedItems = $state(new Set<number>())
  recentlyCopied = $state<number | null>(null)
  elapsedMs = $state(0)
  tipIndex = $state(0)
  /** Engine that served this job's run ('deepl' | 'workers-ai' | 'groq' | 'local' | null).
   * Set via the onEngine callback; null until the first engine event arrives. */
  #engineId = $state<string | null>(null)
  floorUsed = $state(false)
  /** Rows the meaning-flip check flagged for review (advisory). */
  reviewFlagged = $state(0)
  /** Human-readable engine label for the expanded-lane JobDetail header. */
  engineLabel = $derived.by((): string =>
    this.#engineId === 'deepl'
      ? 'DeepL'
      : this.#engineId === 'groq'
        ? 'Groq (backup)'
        : this.#engineId === 'local'
          ? 'Local (Ollama)'
          : 'Cloudflare AI',
  )

  noteEngine(engine: string, quality?: EngineQuality) {
    this.#engineId = engine
    if (quality?.degraded) this.floorUsed = true
    if (quality?.review?.flagged) this.reviewFlagged += quality.review.flagged
  }

  // sampling buffer for ETA / throughput / latency
  jobStartMs = $state<number | null>(null)
  recentCompletions = $state<CompletionSample[]>([])

  // timers (not reactive — plain fields)
  #tipTimer: ReturnType<typeof setInterval> | null = null
  #elapsedTimer: ReturnType<typeof setInterval> | null = null

  // ---- derived timing (identical formulas to App.svelte) ----
  /** ETA in ms — live samples when available, otherwise the wave-based prior. */
  etaMs = $derived.by((): number | null => {
    const progress = this.progress
    if (!progress || progress.total === 0) return null
    return resolveEtaMs(progress, this.recentCompletions, this.elapsedMs)
  })

  etaLabel = $derived('Time remaining')

  etaDisplay = $derived.by((): string => {
    if (this.etaMs != null) return formatHms(this.etaMs)
    return '…'
  })

  throughputPpm = $derived.by((): number | null => {
    return throughputPerMinute(this.recentCompletions)
  })

  latencySeries = $derived.by((): number[] => {
    if (this.recentCompletions.length < 2) return []
    const out: number[] = []
    for (let i = 1; i < this.recentCompletions.length; i++) {
      const dt = this.recentCompletions[i].t - this.recentCompletions[i - 1].t
      const dd = this.recentCompletions[i].done - this.recentCompletions[i - 1].done
      if (dt > 0 && dd > 0) out.push(dt / dd / 1000)
    }
    return out.slice(-30)
  })

  readyAt = $derived.by((): string => {
    if (this.etaMs == null) return ''
    const t = new Date(Date.now() + this.etaMs)
    return t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  })

  /** Time+work blended percent for lane bar and expanded loading center. */
  pct = $derived.by((): number => displayProgressPct(this.progress, this.elapsedMs, this.etaMs))

  // ---- run lifecycle ----
  /** Begin (or resume) a run: reset sampling, start the tip + elapsed tickers.
   * `seedDone` is the count already translated (resume), so the bar doesn't
   * snap back to 0%. */
  startRun(total: number, seedDone: number, isResume: boolean) {
    this.progress = { done: seedDone, total }
    if (!isResume) {
      this.liveItems = []
      this.expandedItems = new Set()
      this.floorUsed = false
      this.reviewFlagged = 0
    }
    this.jobStartMs = performance.now()
    this.elapsedMs = 0
    // Seed so the first live completion forms a 2-point ETA window.
    this.recentCompletions = [{ t: this.jobStartMs, done: seedDone }]
    this.#startTipRotation()
    this.#startElapsedTicker()
  }

  /** End a run (success, pause, cancel, or error): stop the tickers. The live
   * rows + last progress are intentionally retained so a paused/expanded lane
   * still shows what was translated. */
  endRun() {
    this.#stopTipRotation()
    this.#stopElapsedTicker()
  }

  /** Engine onProgress hook for this job. Same same-instant coalescing as the
   * single-document path so ETA divides real elapsed time by real paragraphs. */
  noteProgress(done: number, total: number) {
    this.progress = { done, total }
    const now = performance.now()
    const last = this.recentCompletions[this.recentCompletions.length - 1]
    if (last && now - last.t < 30) {
      this.recentCompletions = [...this.recentCompletions.slice(0, -1), { t: last.t, done }]
    } else {
      this.recentCompletions = [...this.recentCompletions, { t: now, done }]
    }
  }

  /** Engine onItem hook for this job. Appends to the capped live-rows buffer. */
  noteItem(info: { index: number; source: string; translation: string }) {
    const next = [...this.liveItems, info]
    this.liveItems = next.length > 200 ? next.slice(-200) : next
  }

  toggleExpand(idx: number) {
    const next = new Set(this.expandedItems)
    if (next.has(idx)) next.delete(idx)
    else next.add(idx)
    this.expandedItems = next
  }

  async copyTranslation(idx: number, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      this.recentlyCopied = idx
      setTimeout(() => {
        if (this.recentlyCopied === idx) this.recentlyCopied = null
      }, 1200)
    } catch {
      /* clipboard blocked — no-op */
    }
  }

  /** Stop tickers without ending a logical run (used on remove/teardown). */
  dispose() {
    this.#stopTipRotation()
    this.#stopElapsedTicker()
  }

  #startTipRotation() {
    this.#stopTipRotation()
    this.tipIndex = 0
    this.#tipTimer = setInterval(() => {
      this.tipIndex = (this.tipIndex + 1) % TIP_MESSAGES.length
    }, 7000)
  }
  #stopTipRotation() {
    if (this.#tipTimer) {
      clearInterval(this.#tipTimer)
      this.#tipTimer = null
    }
  }
  #startElapsedTicker() {
    this.#stopElapsedTicker()
    this.#elapsedTimer = setInterval(() => {
      if (this.jobStartMs != null) this.elapsedMs = performance.now() - this.jobStartMs
    }, 250)
  }
  #stopElapsedTicker() {
    if (this.#elapsedTimer) {
      clearInterval(this.#elapsedTimer)
      this.#elapsedTimer = null
    }
  }
}

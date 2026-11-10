/**
 * Matching of the user's "patterns to keep". Kept free of DOM and Svelte so the
 * same code runs inline (tests), in the pattern worker, and in Node.
 */

/** A match as [start, end) offsets into the text. */
export type Span = readonly [number, number]

/**
 * Where a pattern matches in a text, or null when the result is not known
 * (still running in the worker, or the pattern was turned off). Patterns are
 * referred to by their position in the parsed list.
 */
export type PatternMatcher = (text: string, patternIndex: number) => readonly Span[] | null

/** Every non-empty match of `re` in `text`. */
export function matchSpans(text: string, re: RegExp): Span[] {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')
  const spans: Span[] = []
  for (const m of text.matchAll(g)) {
    if (m[0]) spans.push([m.index, m.index + m[0].length])
  }
  return spans
}

/** Matcher that runs each pattern on the calling thread. */
export function inlineMatcher(patterns: readonly RegExp[]): PatternMatcher {
  return (text, i) => (patterns[i] ? matchSpans(text, patterns[i]) : null)
}

// ---------------------------------------------------------------------------
// Up-front rejection of nested repeats
// ---------------------------------------------------------------------------

const QUANTIFIER = /^(?:[*+?]|\{(\d+)(,(\d*))?\})\??/

/** The quantifier at `i`, if any: its length and whether it is unbounded. */
function quantifierAt(src: string, i: number): { length: number; unbounded: boolean } | null {
  const m = QUANTIFIER.exec(src.slice(i))
  if (!m) return null
  const head = m[0][0]
  const unbounded = head === '*' || head === '+' || (head === '{' && m[2] != null && !m[3])
  return { length: m[0].length, unbounded }
}

/**
 * True when a group that contains an unbounded repeat (*, +, {n,}) is itself
 * repeated without bound, as in (a+)+, (\w*\s?)*, (?:x+y?){2,}. Such patterns
 * can take exponential time on a near-miss and are the usual cause of a
 * frozen page. This is a quick syntactic screen; the worker time limit is the
 * backstop for anything it lets through.
 */
export function hasNestedRepeat(src: string): boolean {
  const stack: boolean[] = [false] // per open group: does it contain an unbounded repeat?
  for (let i = 0; i < src.length; ) {
    const ch = src[i]
    let atomEnd = i + 1
    let closed: boolean | null = null
    if (ch === '\\') {
      atomEnd = i + 2
    } else if (ch === '[') {
      let j = i + 1
      if (src[j] === '^') j++
      if (src[j] === ']') j++
      while (j < src.length && src[j] !== ']') j += src[j] === '\\' ? 2 : 1
      atomEnd = j + 1
    } else if (ch === '(') {
      stack.push(false)
      i++
      continue
    } else if (ch === ')') {
      closed = stack.length > 1 ? (stack.pop() as boolean) : false
    } else if (ch === '|') {
      i++
      continue
    }
    const q = quantifierAt(src, atomEnd)
    if (q?.unbounded && closed) return true
    if (q?.unbounded || closed) stack[stack.length - 1] = true
    i = atomEnd + (q?.length ?? 0)
  }
  return false
}

// ---------------------------------------------------------------------------
// Running patterns off the main thread
// ---------------------------------------------------------------------------

export interface PatternJob {
  id: number
  patterns: Array<{ index: number; source: string; flags: string }>
  texts: string[]
}

export type PatternReply =
  | { id: number; index: number; spans: Span[][] }
  | { id: number; done: true }
  /** Posted once when the worker script has loaded and can take jobs. */
  | { ready: true }

/** What a worker posts first, before any job. */
export const WORKER_READY: PatternReply = { ready: true }

/** Worker side: run every pattern over every text, replying after each pattern. */
export function runPatternJob(job: PatternJob, post: (reply: PatternReply) => void): void {
  for (const p of job.patterns) {
    const re = new RegExp(p.source, p.flags)
    post({ id: job.id, index: p.index, spans: job.texts.map((t) => matchSpans(t, re)) })
  }
  post({ id: job.id, done: true })
}

/** The part of a Web Worker (or a Node worker adapter) the runner uses. */
export interface WorkerLike {
  postMessage(message: PatternJob): void
  terminate(): void
  onmessage: ((event: { data: PatternReply }) => void) | null
  /** The worker failed: its script was blocked (a Content-Security-Policy
   *  without blob: in worker-src), did not load, or threw. */
  onerror?: ((error: unknown) => void) | null
}

/** Wrap a browser Worker (or anything with the same message API). */
export function workerLike(w: {
  postMessage(message: PatternJob): void
  terminate(): void
  onmessage: ((event: MessageEvent) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
}): WorkerLike {
  const like: WorkerLike = { onmessage: null, onerror: null, postMessage: (job) => w.postMessage(job), terminate: () => w.terminate() }
  w.onmessage = (event) => like.onmessage?.({ data: event.data as PatternReply })
  w.onerror = (event) => {
    event.preventDefault()
    like.onerror?.(event)
  }
  return like
}

/** How long one pattern may run over the queued texts before it is turned off.
 *  The clock starts when the worker reports it is ready, so a slow start
 *  (a busy machine, a cold script) is not charged to the pattern. */
export const PATTERN_TIME_LIMIT_MS = 1500
/** How long a new worker may take to report ready before patterns are
 *  declared unable to run here. Generous: it only has to catch a worker
 *  that never starts and never reports an error. */
export const WORKER_START_LIMIT_MS = 20_000

export interface PatternRunnerOptions {
  createWorker: () => WorkerLike
  /** Called whenever new results arrive or a pattern is turned off. */
  onChange: () => void
  timeLimitMs?: number
  startLimitMs?: number
}

/**
 * Runs the user's patterns in a worker so a pathological expression cannot
 * freeze the page. Each pattern gets a time limit; when it runs over, the
 * worker is terminated, the pattern is turned off (see `timedOut`) and the
 * remaining patterns run in a fresh worker. The time limit starts when the
 * worker reports ready. A worker that fails to start (an error before ready,
 * or no ready within the start limit) makes patterns `unavailable` rather
 * than timing each one out. Results are cached per text.
 * A pattern that was turned off stays off while its text is unchanged, even
 * when other lines are edited, so it does not stall the list again.
 *
 * `matcher` is a PatternMatcher: it answers from the cache and queues any
 * text it has no answer for, returning null until the answer arrives.
 */
export class PatternRunner {
  private patterns: Array<{ index: number; source: string; flags: string }> = []
  private keys: string[] = []
  private signature = ''
  /** Cached spans per pattern key (flags/source), then per text. */
  private results = new Map<string, Map<string, Span[]>>()
  /** Keys of patterns that ran over the time limit. */
  private offKeys = new Set<string>()
  private queued = new Set<string>()
  private worker: WorkerLike | null = null
  private ready = false
  private startTimer: ReturnType<typeof setTimeout> | null = null
  private job: PatternJob | null = null
  private remaining: PatternJob['patterns'] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private scheduled = false
  private nextId = 1
  private broken = false
  private readonly limit: number
  private readonly startLimit: number
  private readonly opts: PatternRunnerOptions

  constructor(opts: PatternRunnerOptions) {
    this.opts = opts
    this.limit = opts.timeLimitMs ?? PATTERN_TIME_LIMIT_MS
    this.startLimit = opts.startLimitMs ?? WORKER_START_LIMIT_MS
  }

  /** Pattern indices that ran over the time limit and are turned off. */
  get timedOut(): ReadonlySet<number> {
    return new Set(this.patterns.filter((p) => this.isOff(p.index)).map((p) => p.index))
  }

  /** True when no worker could be started, so patterns cannot run. */
  get unavailable(): boolean {
    return this.broken
  }

  setPatterns(patterns: readonly RegExp[]): void {
    const keys = patterns.map((re) => `${re.flags}/${re.source}`)
    const signature = keys.join('\n')
    if (signature === this.signature) return
    this.signature = signature
    this.keys = keys
    this.patterns = patterns.map((re, index) => ({ index, source: re.source, flags: re.flags }))
    // Keep what is known about patterns still in the list; forget the rest.
    this.results = new Map(keys.map((k) => [k, this.results.get(k) ?? new Map()]))
    this.offKeys = new Set(keys.filter((k) => this.offKeys.has(k)))
    this.queued.clear()
    this.stop()
  }

  private isOff(index: number): boolean {
    return this.offKeys.has(this.keys[index])
  }

  private cacheFor(index: number): Map<string, Span[]> | undefined {
    return this.results.get(this.keys[index])
  }

  readonly matcher: PatternMatcher = (text, index) => {
    if (this.isOff(index)) return null
    const known = this.cacheFor(index)?.get(text)
    if (known) return known
    if (this.patterns[index] && !this.broken) this.enqueue(text)
    return null
  }

  dispose(): void {
    this.stop()
    this.queued.clear()
  }

  private enqueue(text: string): void {
    this.queued.add(text)
    if (this.job || this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      this.startJob()
    })
  }

  private startJob(): void {
    const active = this.patterns.filter((p) => !this.isOff(p.index))
    const texts = [...this.queued].filter((t) => active.some((p) => !this.cacheFor(p.index)?.has(t)))
    this.queued.clear()
    if (texts.length === 0 || active.length === 0) return
    this.job = { id: this.nextId++, patterns: active, texts }
    this.remaining = active
    this.send()
  }

  /** Post the current job's remaining patterns to a (new if needed) worker. */
  private send(): void {
    const job = this.job
    if (!job) return
    if (!this.worker) {
      let worker: WorkerLike
      try {
        worker = this.opts.createWorker()
      } catch {
        this.fail()
        return
      }
      this.worker = worker
      this.ready = false
      worker.onmessage = (e) => {
        if (this.worker === worker) this.receive(e.data)
      }
      worker.onerror = () => {
        if (this.worker !== worker) return
        if (this.ready) this.expire()
        else this.fail()
      }
      this.startTimer = setTimeout(() => {
        if (this.worker === worker && !this.ready) this.fail()
      }, this.startLimit)
    }
    // A job posted before ready waits in the worker's queue; its clock
    // starts on ready.
    this.worker.postMessage({ ...job, patterns: this.remaining })
    if (this.ready) this.arm()
  }

  /** No worker can run here: say so once instead of timing out every pattern. */
  private fail(): void {
    this.stop()
    this.broken = true
    this.queued.clear()
    this.opts.onChange()
  }

  private arm(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.expire(), this.limit)
  }

  private receive(reply: PatternReply): void {
    if ('ready' in reply) {
      this.ready = true
      if (this.startTimer) clearTimeout(this.startTimer)
      this.startTimer = null
      if (this.job) this.arm()
      return
    }
    const job = this.job
    if (!job || reply.id !== job.id) return // stale
    if ('done' in reply) {
      if (this.timer) clearTimeout(this.timer)
      this.timer = null
      this.job = null
      this.opts.onChange()
      if (this.queued.size > 0) this.startJob()
      return
    }
    const cache = this.cacheFor(reply.index)
    if (cache) job.texts.forEach((t, k) => cache.set(t, reply.spans[k]))
    this.remaining = this.remaining.filter((p) => p.index !== reply.index)
    this.arm()
  }

  /** The pattern now running took too long: turn it off and go on without it. */
  private expire(): void {
    const job = this.job
    const culprit = this.remaining[0]
    this.worker?.terminate()
    this.worker = null
    this.ready = false
    this.timer = null
    if (!job || !culprit) return
    this.offKeys.add(this.keys[culprit.index])
    this.remaining = this.remaining.slice(1)
    this.opts.onChange()
    if (this.remaining.length > 0) {
      job.id = this.nextId++
      this.send()
    } else {
      this.job = null
      if (this.queued.size > 0) this.startJob()
    }
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.startTimer) clearTimeout(this.startTimer)
    this.startTimer = null
    this.worker?.terminate()
    this.worker = null
    this.ready = false
    this.job = null
    this.remaining = []
  }
}

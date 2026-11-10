/**
 * Fixed regression set runner: sends every fixture row to a DualDraft
 * POST /api/translate endpoint and applies the checks in ./checks.mts.
 *
 *   npm run regress -- --target public     https://dualdraft.pages.dev/api/translate
 *   npm run regress -- --target local      http://127.0.0.1:8787/api/translate
 *   npm run regress -- --target https://<hash>.dualdraft.pages.dev
 *                                          a Pages preview deployment (URL target;
 *                                          /api/translate is appended if missing)
 *   npm run regress -- --target recorded   no network: the stored outputs of the
 *                                          2026-10-03 public run
 *   npm run regress:offline                checker self-test (what CI runs)
 *
 * Options: --direction en-kr|kr-en|both (default both)
 *          --rows 4,135,164               subset (report says it is partial)
 *          --batch N                      rows per request, 1..8 (default 8 = the
 *                                         app's batching, also capped at 20k
 *                                         chars like src/engine.ts; engine
 *                                         flags then apply to every row of the
 *                                         request. --batch 1 = per-row
 *                                         attribution, but a lone failing row
 *                                         then 502s instead of passing through)
 *          --interval MS                  min gap between request starts
 *                                         (default public 2500 = 24/min, under
 *                                         the proxy's 30/min per IP; local 0)
 *          --out DIR                      results dir (default regress-results/)
 *
 * Gentle by design: strictly sequential, paced, honours 429 Retry-After.
 * Retries mirror the hosted app client (2 attempts for network/5xx).
 * Refuses to hit a live endpoint when CI=true.
 * Exit code: 0 = PASS, 1 = FAIL, 2 = usage error.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildReport, formatReport, CHECKS, type Fixture, type Report, type RowObservation } from './checks.mts'
import { APP_MAX_BATCH_CHARS, finishRow, prepareRow, SERVER_MAX_TEXTS, type PreparedRow } from './app-shape.mts'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
export const FIXTURES = {
  'en-kr': join(HERE, 'fixtures/contract-2026-10-03.en-kr.json'),
  'kr-en': join(HERE, 'fixtures/contract-2026-10-03.kr-en.json'),
} as const
type Direction = keyof typeof FIXTURES

/** Public endpoint: src/engine.ts HOSTED_BASE + README "Live". Local: engine/README.md. */
export const TARGETS = {
  public: 'https://dualdraft.pages.dev/api/translate',
  local: 'http://127.0.0.1:8787/api/translate',
} as const
type Target = keyof typeof TARGETS | 'recorded' | 'preview'
/** Set when --target is an http(s) URL (a Pages preview deployment). */
let previewEndpoint = ''
function endpointFor(target: 'public' | 'local' | 'preview'): string {
  return target === 'preview' ? previewEndpoint : TARGETS[target]
}

/** Accepts https://host, https://host/ or https://host/api/translate. */
export function normalizePreviewTarget(v: string): string {
  const u = new URL(v)
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`unsupported protocol ${u.protocol}`)
  if (!/\/api\/translate\/?$/.test(u.pathname)) u.pathname = u.pathname.replace(/\/+$/, '') + '/api/translate'
  return u.toString()
}

/** Mirrors src/engine.ts proxyTimeoutMs for one request (hosted / local). */
const TIMEOUT_MS = { public: 150_000, preview: 150_000, local: 600_000 }
const APP_ATTEMPTS = 2
const APP_RETRY_DELAY_MS = 1_500
const MAX_RATE_LIMIT_WAITS = 5

function usage(msg?: string): never {
  if (msg) console.error(`error: ${msg}`)
  console.error('usage: npm run regress -- --target public|local|recorded|<https preview url> [--direction en-kr|kr-en|both] [--rows 1,2] [--batch 1..8] [--interval ms] [--out dir]')
  process.exit(2)
}

function parseArgs(argv: string[]) {
  const opts: { target?: Target; direction: 'both' | Direction; rows?: number[]; batch: number; interval?: number; out: string } = {
    direction: 'both',
    batch: SERVER_MAX_TEXTS,
    out: join(ROOT, 'regress-results'),
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const val = () => argv[++i] ?? usage(`${a} needs a value`)
    if (a === '--target') {
      const v = val()
      if (/^https?:\/\//.test(v)) {
        try {
          previewEndpoint = normalizePreviewTarget(v)
        } catch (e) {
          usage(`bad target URL ${v}: ${(e as Error).message}`)
        }
        opts.target = 'preview'
      } else {
        if (v !== 'public' && v !== 'local' && v !== 'recorded') usage(`unknown target ${v}`)
        opts.target = v
      }
    } else if (a === '--direction') {
      const v = val()
      if (v !== 'both' && v !== 'en-kr' && v !== 'kr-en') usage(`unknown direction ${v}`)
      opts.direction = v
    } else if (a === '--rows') {
      opts.rows = val().split(',').map((s) => Number(s.trim()))
      if (opts.rows.some((n) => !Number.isInteger(n) || n < 1)) usage('--rows takes 1-based row ids')
    } else if (a === '--batch') {
      opts.batch = Number(val())
      if (!Number.isInteger(opts.batch) || opts.batch < 1 || opts.batch > SERVER_MAX_TEXTS) usage('--batch is 1..8')
    } else if (a === '--interval') {
      opts.interval = Number(val())
      if (!Number.isFinite(opts.interval) || opts.interval < 0) usage('--interval is ms >= 0')
    } else if (a === '--out') {
      opts.out = resolve(val())
    } else if (a === '--help' || a === '-h') {
      usage()
    } else {
      usage(`unknown argument ${a}`)
    }
  }
  if (!opts.target) usage('--target is required')
  return opts as typeof opts & { target: Target }
}

/** Local wall-clock ISO string with its UTC offset (box runs Asia/Seoul). */
function localIso(d = new Date()): string {
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0')
  const local = new Date(d.getTime() + off * 60_000).toISOString().slice(0, 19)
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface CallResult {
  ok: boolean
  status: number | null
  url: string
  attempts: number
  rateLimitWaits: number
  ms: number
  error?: string
  networkError?: boolean
  body?: { translations?: unknown; engine?: string; fallback?: { from?: string; reason?: string }; quality?: unknown; error?: unknown }
}

let lastStart = 0
async function callEndpoint(url: string, texts: string[], fx: Fixture, interval: number, timeoutMs: number): Promise<CallResult> {
  let attempts = 0
  let rateLimitWaits = 0
  const started = Date.now()
  let last: CallResult = { ok: false, status: null, url, attempts: 0, rateLimitWaits: 0, ms: 0, error: 'not attempted' }
  while (attempts < APP_ATTEMPTS) {
    const wait = lastStart + interval - Date.now()
    if (wait > 0) await sleep(wait)
    lastStart = Date.now()
    attempts++
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ texts, source: fx.source, target: fx.target, mode: 'quality' }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) {
      const err = e as Error & { cause?: { code?: string; message?: string } }
      const detail = err.cause?.code ?? err.cause?.message ?? err.name
      last = { ok: false, status: null, url, attempts, rateLimitWaits, ms: Date.now() - started, networkError: true, error: `${err.message} (${detail})` }
      if (attempts < APP_ATTEMPTS) await sleep(APP_RETRY_DELAY_MS)
      continue
    }
    const body = (await res.json().catch(() => null)) as CallResult['body'] | null
    if (res.status === 429 && rateLimitWaits < MAX_RATE_LIMIT_WAITS) {
      const ra = Number(res.headers.get('retry-after'))
      const waitMs = (Number.isFinite(ra) && ra > 0 ? Math.min(ra, 65) : 30) * 1000
      rateLimitWaits++
      attempts-- // our own pacing caused it; not an engine attempt
      console.log(`    429 rate_limited, waiting ${waitMs / 1000}s (Retry-After)`)
      await sleep(waitMs)
      continue
    }
    last = { ok: res.ok, status: res.status, url: res.url || url, attempts, rateLimitWaits, ms: Date.now() - started, body: body ?? undefined }
    if (res.ok) return last
    last.error = `HTTP ${res.status} ${JSON.stringify(body?.error ?? body ?? null).slice(0, 300)}`
    if (res.status < 500) return last
    if (attempts < APP_ATTEMPTS) await sleep(APP_RETRY_DELAY_MS)
  }
  return last
}

interface RowRecord {
  id: number
  output: string | null
  error?: string
  httpStatus?: number | null
  attempts?: number
  ms?: number
  engine?: string
  fallback?: unknown
  quality?: unknown
  textsInRequest?: number
  requestRows?: number[]
  passthrough?: boolean
}

async function runDirection(
  dir: Direction,
  fx: Fixture,
  target: 'public' | 'local' | 'preview',
  rows: Fixture['rows'],
  batchSize: number,
  interval: number,
): Promise<{ obs: Map<number, RowObservation>; records: RowRecord[]; unreachable?: string }> {
  const url = endpointFor(target)
  const obs = new Map<number, RowObservation>()
  const records: RowRecord[] = []
  const send: Array<{ row: Fixture['rows'][number]; prep: Extract<PreparedRow, { kind: 'send' }> }> = []
  for (const row of rows) {
    const prep = prepareRow(row.source)
    if (prep.kind === 'passthrough') {
      obs.set(row.id, { id: row.id, output: prep.output, meta: 'passthrough' })
      records.push({ id: row.id, output: prep.output, passthrough: true })
    } else send.push({ row, prep })
  }
  // Chunk like src/engine.ts: by count AND by characters.
  const batches: Array<typeof send> = []
  let cur: typeof send = []
  let chars = 0
  for (const s of send) {
    if (cur.length > 0 && (cur.length >= batchSize || chars + s.prep.body.length > APP_MAX_BATCH_CHARS)) {
      batches.push(cur)
      cur = []
      chars = 0
    }
    cur.push(s)
    chars += s.prep.body.length
  }
  if (cur.length) batches.push(cur)
  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi]
    const ids = batch.map((b) => b.row.id)
    const r = await callEndpoint(url, batch.map((b) => b.prep.body), fx, interval, TIMEOUT_MS[target])
    const translations = r.ok && Array.isArray(r.body?.translations) ? (r.body!.translations as unknown[]) : null
    const shapeOk = translations !== null && translations.length === batch.length
    const q = (r.body?.quality ?? null) as { routes?: unknown; degraded?: unknown } | null
    console.log(
      `  [${dir}] row ${ids.join(',')}: ${r.status ?? 'ERR'} ${(r.ms / 1000).toFixed(1)}s` +
        (r.ok ? ` engine=${r.body?.engine ?? '?'} routes=${JSON.stringify(q?.routes ?? null)} degraded=${String(q?.degraded)}${r.body?.fallback ? ` fallback=${JSON.stringify(r.body.fallback)}` : ''}` : ` ${r.error}`),
    )
    for (let k = 0; k < batch.length; k++) {
      const { row, prep } = batch[k]
      const t = shapeOk ? translations![k] : undefined
      const output = typeof t === 'string' ? finishRow(prep, t) : null
      const error = r.ok
        ? shapeOk
          ? typeof t === 'string'
            ? undefined
            : 'translation is not a string'
          : `response translations length ${translations?.length ?? 'missing'} != ${batch.length}`
        : r.error
      obs.set(row.id, {
        id: row.id,
        output,
        error,
        meta: r.ok
          ? { engine: r.body?.engine, fallback: r.body?.fallback ?? null, quality: (r.body?.quality ?? null) as never, textsSent: batch.length, requestRows: ids }
          : { textsSent: 0 },
      })
      records.push({
        id: row.id, output, error, httpStatus: r.status, attempts: r.attempts, ms: r.ms,
        engine: r.body?.engine, fallback: r.body?.fallback, quality: r.body?.quality, textsInRequest: batch.length, requestRows: ids,
      })
    }
    // A refused connection on the very first request means nothing is listening;
    // do not hammer a dead port 169 times. Every remaining row is reported missing.
    if (bi === 0 && r.networkError) {
      const reason = `endpoint unreachable: ${r.error}`
      for (const { row } of batches.slice(1).flat()) {
        obs.set(row.id, { id: row.id, output: null, error: reason, meta: { textsSent: 0 } })
        records.push({ id: row.id, output: null, error: reason })
      }
      return { obs, records, unreachable: reason }
    }
  }
  return { obs, records }
}

function gitCommit(): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

export function loadFixture(dir: Direction): Fixture {
  return JSON.parse(readFileSync(FIXTURES[dir], 'utf8')) as Fixture
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const { target } = opts
  if (target !== 'recorded' && process.env.CI === 'true') {
    console.error(`refusing --target ${target} under CI=true: CI runs the offline self-test only (npm run regress:offline)`)
    process.exit(2)
  }
  const dirs: Direction[] = opts.direction === 'both' ? ['en-kr', 'kr-en'] : [opts.direction]
  const interval = opts.interval ?? (target === 'public' || target === 'preview' ? 2_500 : 0)
  const endpoint = target === 'recorded' ? 'none (recorded outputs of the 2026-10-03 public run; no network)' : endpointFor(target)
  const startedAt = localIso()
  console.log('DualDraft fixed regression set (DD-2026-10-03-contract)')
  console.log(`target: ${target}`)
  console.log(`endpoint: ${endpoint}`)
  if (target !== 'recorded') console.log(`pacing: sequential, batch=${opts.batch}, min interval ${interval}ms, mode=quality, no unlock header`)
  console.log(`started: ${startedAt}`)

  const results: Record<string, unknown> = {}
  const reports: Report[] = []
  let anyUnreachable: string | undefined
  for (const dir of dirs) {
    const fx = loadFixture(dir)
    const known = new Set(fx.rows.map((r) => r.id))
    const bad = opts.rows?.filter((id) => !known.has(id)) ?? []
    if (bad.length) usage(`rows not in fixture: ${bad.join(',')}`)
    const rows = opts.rows ? fx.rows.filter((r) => opts.rows!.includes(r.id)) : fx.rows
    const sub: Fixture = { ...fx, rows }
    let obs: Map<number, RowObservation>
    let records: RowRecord[]
    if (target === 'recorded') {
      obs = new Map(rows.map((r) => [r.id, { id: r.id, output: r.recorded }]))
      records = rows.map((r) => ({ id: r.id, output: r.recorded }))
    } else {
      console.log(`\n== ${dir} (${fx.source} -> ${fx.target}), ${rows.length} rows ==`)
      const run = await runDirection(dir, fx, target, rows, opts.batch, interval)
      obs = run.obs
      records = run.records
      if (run.unreachable) anyUnreachable = run.unreachable
    }
    const report = buildReport(sub, obs)
    reports.push(report)
    console.log('')
    console.log(formatReport(report, `${dir} ${fx.source}->${fx.target}`))
    const knownStatus = fx.knownFailures.map((k) => {
      const r = report.rows.find((x) => x.id === k.id)
      return { ...k, status: r ? r.checks[k.check].status : 'not_in_subset' }
    })
    console.log(`  known-fail rows from the 2026-10-03 public run: ${knownStatus.map((k) => `row ${k.id} ${k.check}=${k.status === 'fail' ? 'FAIL' : k.status}`).join('; ')}`)
    results[dir] = {
      source: fx.source,
      target: fx.target,
      rowsChecked: rows.length,
      partial: rows.length !== fx.rows.length,
      verdict: report.verdict,
      summary: report.summary,
      knownFailures: knownStatus,
      allowedIdentical: report.allowedIdentical,
      rows: report.rows.map((r) => ({ ...r, ...records.find((x) => x.id === r.id) })),
    }
  }

  const verdict = reports.every((r) => r.verdict === 'PASS') ? 'PASS' : 'FAIL'
  const finishedAt = localIso()
  const out = {
    tool: 'dualdraft-regress',
    schema: 1,
    fixtureId: 'DD-2026-10-03-contract',
    target,
    endpoint,
    startedAt,
    finishedAt,
    gitCommit: gitCommit(),
    node: process.version,
    options: { directions: dirs, rows: opts.rows ?? 'all', batch: opts.batch, intervalMs: interval, mode: 'quality' },
    checks: CHECKS,
    unreachable: anyUnreachable ?? null,
    verdict,
    directions: results,
  }
  mkdirSync(opts.out, { recursive: true })
  const stamp = startedAt.replace(/[:]/g, '').replace(/\+.*$/, '')
  const file = join(opts.out, `regress-${target}-${stamp}.json`)
  writeFileSync(file, JSON.stringify(out, null, 2) + '\n')
  writeFileSync(join(opts.out, `latest-${target}.json`), JSON.stringify(out, null, 2) + '\n')
  console.log('')
  console.log(`endpoint hit: ${endpoint}`)
  if (anyUnreachable) console.log(anyUnreachable)
  console.log(`results: ${file}`)
  console.log(`finished: ${finishedAt}`)
  console.log(`RESULT: ${verdict}`)
  process.exit(verdict === 'PASS' ? 0 : 1)
}

await main()

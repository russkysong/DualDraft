/**
 * POST /api/translate — the DualDraft translation engine.
 *
 * The browser never talks to a provider directly (DeepL has no CORS); this
 * Pages Function is the single contract for the hosted site and the
 * downloaded file:// app:
 *
 *   request:  { texts: string[], source: Lang, target: Lang,
 *               mode?: 'fast' | 'quality' }
 *             optional header X-DD-Unlock: <token>
 *   response: { translations: string[], engine: 'deepl' | 'workers-ai' | 'groq',
 *               fallback?: { from: 'deepl' | 'workers-ai', reason },
 *               quality?: { routes, ... } }
 *
 * Engine policy:
 *   - DeepL is used ONLY for requests carrying X-DD-Unlock matching the
 *     server secret DEEPL_UNLOCK (the owner's own unlocked browser), so the
 *     owner's limited DeepL quota is never spent by the public.
 *   - The Cloudflare AI engine for everyone else (and the owner's fallback
 *     when DeepL is exhausted/erroring) is Cloudflare Workers AI, which runs INSIDE
 *     Cloudflare — no datacenter-IP blocking. Three on-platform routes, in a
 *     quality ladder:
 *       1. Llama 3.1 8B Instruct FP8 — quick default public engine (latency).
 *          Catalog id `@cf/meta/llama-3.1-8b-instruct-fp8` (retired
 *          `…-fp8-fast` / `…-instruct-fast` ids removed from Workers AI).
 *       2. Gemma 4 — independent model-family fallback (stronger multilingual).
 *       3. m2m100-1.2b — the dedicated, deterministic MT model, kept as a
 *          per-paragraph FLOOR: if the LLM call fails/refuses/truncates for
 *          one paragraph, only that paragraph drops to m2m100. Its use is
 *          reported, and widespread floor use fails closed.
 *     Each ai.run is wall-clock bounded so a hung primary cannot hold the
 *     whole request forever; the next ladder rung runs instead.
 *   - Groq (GROQ_API_KEY) is the off-platform hop when Workers AI returns
 *     all_engines_failed (daily neuron quota, capacity, or binding outage).
 *     Public users stay keyless; the key stays in Pages secrets.
 *
 * Privacy: document text and keys are relayed, never stored or logged.
 *
 * Subrequest budget (Workers free plan = 50 subrequests/request): a Workers
 * AI binding call and each Groq fetch count as subrequests. Worst case is
 * 1 DeepL + 3 AI calls per text + 1 Groq per text. MAX_TEXTS=8 keeps that
 * under 50 (1 + 8 × 3 + 8 = 33, plus KV).
 */

/** Minimal shape of the Workers AI binding we use. m2m100 returns
 * {translated_text}; the chat LLMs return the OpenAI completion shape. */
interface AiBinding {
  run(
    model: string,
    input: Record<string, unknown>,
  ): Promise<{
    translated_text?: string
    response?: string
    choices?: Array<{ message?: { content?: string }; finish_reason?: string }>
  }>
}

import {
  type MtLang,
  type MtMode,
  LANG_NAMES,
  normalizeMtMode,
  buildSystemPrompt,
  stripModelArtifacts,
  applyFidelityRepairs,
  finalizeModelOutput,
  looksLikeRefusal,
  looksLikeCriticalFailure,
  looksLikeFloorFailure,
  meaningFlipReview,
  type MeaningFlipReview,
  translationsPassCriticalGuards,
  BIBLE_EDITION_KO,
  BIBLE_EDITION_RU,
  looksLikeBibleOrVerse,
  bibleEditionInstruction,
  hasPhraseLoop,
  moneyMagnitudes,
  looksLikeAmountMagnitudeDrift,
  looksLikePriorNoticeFlip,
  looksLikeCurrencyUnitDrift,
  extractKoreanPartyNames,
  partyNameForms,
  repairMissingPartyAnchors,
  repairKoreanToJapaneseRegister,
  repairMissingRuSupplyAnchors,
  looksLikeRoleCollapse,
  looksLikeUntranslatedEnglishGlue,
  looksLikeIdenticalPassthrough,
  restoreMissingParentheticalDigits,
} from '../lib/mt-rules'

export type Lang = MtLang
export type { MtMode }
export {
  LANG_NAMES,
  normalizeMtMode,
  buildSystemPrompt,
  stripModelArtifacts,
  applyFidelityRepairs,
  finalizeModelOutput,
  looksLikeRefusal,
  looksLikeCriticalFailure,
  looksLikeFloorFailure,
  translationsPassCriticalGuards,
  BIBLE_EDITION_KO,
  BIBLE_EDITION_RU,
  looksLikeBibleOrVerse,
  bibleEditionInstruction,
  hasPhraseLoop,
  moneyMagnitudes,
  looksLikeAmountMagnitudeDrift,
  looksLikePriorNoticeFlip,
  looksLikeCurrencyUnitDrift,
  extractKoreanPartyNames,
  partyNameForms,
  repairMissingPartyAnchors,
  repairKoreanToJapaneseRegister,
  repairMissingRuSupplyAnchors,
  looksLikeRoleCollapse,
  looksLikeUntranslatedEnglishGlue,
  looksLikeIdenticalPassthrough,
  restoreMissingParentheticalDigits,
}

interface Env {
  DEEPL_API_KEY?: string
  DEEPL_UNLOCK?: string
  /** Optional off-platform failover when Workers AI is exhausted/unavailable. */
  GROQ_API_KEY?: string
  /** Dashboard sometimes stores the same secret with this casing. */
  groq_API_key?: string
  AI?: AiBinding
  RATE_LIMIT?: KVNamespace
}

function groqApiKey(env: Env): { key?: string; status: 'ok' | 'missing' | 'empty' } {
  const raw = env.GROQ_API_KEY ?? env.groq_API_key
  if (raw === undefined || raw === null) return { status: 'missing' }
  const key = String(raw).trim()
  if (!key) return { status: 'empty' }
  return { key, status: 'ok' }
}


/** Provider language codes. DeepL wants EN-US as a *target* (plain EN is
 * deprecated there) but EN as a *source*. m2m100 uses ISO codes. The prompted
 * LLM gets the human-readable name (clearer instruction than an ISO code). */
const LANG_CODES: Record<Lang, { deeplSource: string; deeplTarget: string; iso: string }> = {
  // DualDraft product codes → vendor wire codes (DeepL / m2m100 ISO).
  kr: { deeplSource: 'KO', deeplTarget: 'KO', iso: 'ko' },
  en: { deeplSource: 'EN', deeplTarget: 'EN-US', iso: 'en' },
  ru: { deeplSource: 'RU', deeplTarget: 'RU', iso: 'ru' },
  jp: { deeplSource: 'JA', deeplTarget: 'JA', iso: 'ja' },
}

// Client and server both stop at 8. Worst owner fallback: 2 KV operations,
// 1 DeepL request, and 8 × 3 AI attempts = 27, safely below the Free-plan 50.
const MAX_TEXTS = 8
const MAX_TOTAL_CHARS = 25_000
// Hard byte cap on the raw request body, rejected before JSON parsing so a
// huge payload can't spend parser CPU/memory ahead of the semantic caps.
// 4 bytes/char covers the widest UTF-8 expansion, plus JSON array overhead.
const MAX_BODY_BYTES = MAX_TOTAL_CHARS * 4 + 4096
const AI_CONCURRENCY = 6
const RATE_WINDOW_MS = 60_000
const PUBLIC_RATE_LIMIT = 30
const OWNER_RATE_LIMIT = 120

/** Free-tier-conscious, independent public ladder. Primary is the catalog FP8
 * 8B instruct id (latency); Gemma provides model-family diversity when primary
 * fails/times out; m2m100 is an observable emergency floor, never a silent
 * default. */
const PRIMARY_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8'
const SECONDARY_MODEL = '@cf/google/gemma-4-26b-a4b-it'
const FLOOR_MODEL = '@cf/meta/m2m100-1.2b'
/** Prefer a non-reasoning Llama for MT; gpt-oss kept as HTTP fallback. */
const GROQ_MODELS = ['llama-3.3-70b-versatile', 'openai/gpt-oss-20b'] as const
const GROQ_MODEL = GROQ_MODELS[0]
const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions'
const GROQ_ATTEMPT_MS = 45_000
/** Keep Groq free-tier RPM headroom when Workers AI has already failed. */
const GROQ_CONCURRENCY = 2

/**
 * Per-attempt wall budgets for one `ai.run`. Workers AI has no cancel API, so
 * a hung call is abandoned via race and the ladder continues. Overridable in
 * tests so hang cases finish in tens of ms, not minutes.
 *
 * Primary is the fast path (normally seconds); secondary may be slower; floor
 * is small-model MT. Budgets stay well under the client proxy stall guard
 * (see `proxyTimeoutMs` in `src/engine.ts`) so one stuck model cannot burn
 * the full client retry budget alone.
 */
export const AI_ATTEMPT_MS = {
  primary: 45_000,
  // Keep primary+secondary+floor under client hosted proxyTimeoutMs BASE (140s).
  secondary: 55_000,
  // Long CJK→ru legal paragraphs often need >20s on m2m100; 35s still fits.
  floor: 35_000,
}

/** Whole-paragraph floor is a poor fit above this; sentence units run first. */
const SENTENCE_SPLIT_MIN_CHARS = 120
/** Per-sentence m2m100 wait; whole-paragraph floor keeps AI_ATTEMPT_MS.floor. */
const SENTENCE_UNIT_FLOOR_MS = 8_000
/** Per-sentence primary wait after a unit floor miss. */
const SENTENCE_UNIT_PRIMARY_MS = 15_000

/** Race a promise against a wall-clock budget. On timeout the original work
 * may still run on the platform, but this request stops waiting and returns. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label = 'ai_attempt_timeout'): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return promise
  let timer: ReturnType<typeof setTimeout> | undefined
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms)
    promise.then(
      (value) => {
        if (timer !== undefined) clearTimeout(timer)
        resolve(value)
      },
      (err: unknown) => {
        if (timer !== undefined) clearTimeout(timer)
        reject(err)
      },
    )
  })
}

function attemptBudgetMs(model: string): number {
  if (model === PRIMARY_MODEL) return AI_ATTEMPT_MS.primary
  if (model === SECONDARY_MODEL) return AI_ATTEMPT_MS.secondary
  return AI_ATTEMPT_MS.floor
}

/** CORS must allow `Origin: null` (the downloaded file:// app) and the
 * custom unlock header, which makes the OPTIONS preflight mandatory. */
const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type, X-DD-Unlock',
  'access-control-max-age': '86400',
}

interface TranslateRequest {
  texts: string[]
  source: Lang
  target: Lang
  mode?: MtMode
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...CORS_HEADERS },
  })
}

function errorResponse(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message } })
}

type RateBucket = { windowStart: number; count: number }
const memoryRateBuckets = new Map<string, RateBucket>()
const kvRateReservations = new Map<string, number>()

/** Constant-time string compare for the unlock token, so a match/no-match
 * can't be inferred from response timing. Length mismatch returns early
 * (token length is not the secret). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function rateLimitKey(request: Request, env: Env): { key: string; limit: number } {
  const unlock = request.headers.get('x-dd-unlock')?.trim() || ''
  if (env.DEEPL_UNLOCK && timingSafeEqual(unlock, env.DEEPL_UNLOCK)) return { key: 'owner', limit: OWNER_RATE_LIMIT }
  const ip =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  return { key: `public:${ip}`, limit: PUBLIC_RATE_LIMIT }
}

function rateLimitError(retryAfter: number): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 'rate_limited',
        message: 'Too many translation requests. Wait a minute and try again.',
      },
    }),
    {
      status: 429,
      headers: {
        'content-type': 'application/json',
        'retry-after': String(retryAfter),
        ...CORS_HEADERS,
      },
    },
  )
}

function serviceCapacityError(): Response {
  return errorResponse(
    503,
    'service_capacity',
    'The free translation service has reached a temporary capacity limit. Try again later.',
  )
}

// Best-effort limiter. The reservation map coordinates concurrent requests
// *within one isolate*; across isolates the KV get→put is not atomic (KV has no
// compare-and-set), so a distributed burst can lose updates and overrun the
// limit. Accepted: the sink is free in-platform Workers AI quota, and a given
// public IP is normally pinned to one colo. A globally-atomic count needs a
// Durable Object (paid plan) or Cloudflare's native rate-limit binding (itself
// per-colo/approximate) — neither buys enough here to justify the migration.
async function kvRateLimitResponse(kv: KVNamespace, key: string, limit: number, now: number): Promise<Response | null> {
  const windowId = Math.floor(now / RATE_WINDOW_MS)
  const kvKey = `rl:${key}:${windowId}`
  const retryAfter = Math.max(1, Math.ceil(((windowId + 1) * RATE_WINDOW_MS - now) / 1000))
  const pending = kvRateReservations.get(kvKey) ?? 0
  if (pending >= limit) return rateLimitError(retryAfter)
  kvRateReservations.set(kvKey, pending + 1)
  try {
    const current = Number.parseInt((await kv.get(kvKey)) ?? '0', 10) || 0
    if (current + pending >= limit) return rateLimitError(retryAfter)
    await kv.put(kvKey, String(current + pending + 1), { expirationTtl: 120 })
  } catch {
    return serviceCapacityError()
  } finally {
    const next = (kvRateReservations.get(kvKey) ?? 1) - 1
    if (next > 0) kvRateReservations.set(kvKey, next)
    else kvRateReservations.delete(kvKey)
  }
  return null
}

function memoryRateLimitResponse(key: string, limit: number, now: number): Response | null {
  const current = memoryRateBuckets.get(key)
  if (!current || now - current.windowStart >= RATE_WINDOW_MS) {
    memoryRateBuckets.set(key, { windowStart: now, count: 1 })
    return null
  }
  current.count += 1
  if (current.count <= limit) return null

  for (const [bucketKey, bucket] of memoryRateBuckets) {
    if (now - bucket.windowStart >= RATE_WINDOW_MS * 2) memoryRateBuckets.delete(bucketKey)
  }
  const retryAfter = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - current.windowStart)) / 1000))
  return rateLimitError(retryAfter)
}

async function rateLimitResponse(request: Request, env: Env): Promise<Response | null> {
  const now = Date.now()
  const { key, limit } = rateLimitKey(request, env)
  if (env.RATE_LIMIT) return kvRateLimitResponse(env.RATE_LIMIT, key, limit, now)
  return memoryRateLimitResponse(key, limit, now)
}

export const onRequestOptions: PagesFunction<Env> = async () =>
  new Response(null, { status: 204, headers: CORS_HEADERS })

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const limited = await rateLimitResponse(request, env)
  if (limited) return limited

  // Reject an oversized body before parsing (belt-and-suspenders behind the
  // platform's own limit; the semantic caps below still apply after parsing).
  const declaredLength = Number(request.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return errorResponse(413, 'payload_too_large', 'Request body is too large.')
  }

  let body: TranslateRequest
  try {
    body = (await request.json()) as TranslateRequest
  } catch {
    return errorResponse(400, 'bad_request', 'Body must be JSON.')
  }

  const { texts, source, target } = body ?? {}
  const mode = normalizeMtMode(body?.mode)
  if (!Array.isArray(texts) || texts.some((t) => typeof t !== 'string')) {
    return errorResponse(400, 'bad_request', '`texts` must be an array of strings.')
  }
  if (texts.length === 0) {
    return json(200, {
      translations: [],
      engine: 'workers-ai',
      quality: emptyEngineQuality(),
    })
  }
  if (texts.length > MAX_TEXTS) {
    return errorResponse(400, 'too_many_texts', `At most ${MAX_TEXTS} texts per request.`)
  }
  const totalChars = texts.reduce((n, t) => n + t.length, 0)
  if (totalChars > MAX_TOTAL_CHARS) {
    return errorResponse(400, 'too_many_chars', `At most ${MAX_TOTAL_CHARS} characters per request.`)
  }
  // Own-key check (not `in`, which would accept prototype keys like "toString"
  // or an array that coerces to a valid key) + string-type guard.
  const isLang = (v: unknown): v is Lang =>
    typeof v === 'string' && Object.prototype.hasOwnProperty.call(LANG_CODES, v)
  if (!isLang(source) || !isLang(target) || source === target) {
    return errorResponse(400, 'unsupported_pair', 'source/target must be distinct codes among kr, en, ru, jp.')
  }

  // Owner gate: DeepL only for a request carrying the matching unlock token.
  const unlock = request.headers.get('x-dd-unlock')?.trim() || ''
  const useDeepL = !!env.DEEPL_API_KEY && !!env.DEEPL_UNLOCK && timingSafeEqual(unlock, env.DEEPL_UNLOCK)

  if (useDeepL) {
    const deepl = await callDeepL(env.DEEPL_API_KEY!, texts, source, target)
    if (deepl.ok && translationsPassCriticalGuards(deepl.translations, texts, source, target)) {
      return json(200, { translations: deepl.translations, engine: 'deepl' })
    }

    let reason: 'quota' | 'rate_limited' | 'error' = 'error'
    if (!deepl.ok) {
      reason = deepl.status === 456 ? 'quota' : deepl.status === 429 ? 'rate_limited' : 'error'
    }
    const ai = await callWorkersAI(env.AI, texts, source, target, mode)
    if (ai.ok) {
      return json(200, {
        translations: ai.translations,
        engine: 'workers-ai',
        fallback: { from: 'deepl', reason },
        quality: ai.quality,
      })
    }
    return respondAfterWorkersAiFailure(env, texts, source, target, mode, ai, { deeplFailed: true })
  }

  // Public path: Cloudflare Workers AI, then Groq if the on-platform ladder fails
  // (including widespread floor / engine_degraded — Groq keeps the job alive).
  // Limited floor use used to return 200 with quality.degraded=true and never
  // retry — the UI banner was the only signal. When Groq is configured, treat
  // degraded as a retry trigger (honest surface if Groq also misses).
  const ai = await callWorkersAI(env.AI, texts, source, target, mode)
  if (ai.ok) {
    if (ai.quality.degraded) {
      const groqKey = groqApiKey(env)
      const groq = await callGroq(groqKey.key, texts, source, target, mode)
      if (groq.ok) {
        return json(200, {
          translations: groq.translations,
          engine: 'groq',
          fallback: { from: 'workers-ai', reason: 'degraded' },
          quality: groq.quality,
          workersAi: { ok: true, degraded: true, quality: ai.quality },
        })
      }
    }
    return json(200, { translations: ai.translations, engine: 'workers-ai', quality: ai.quality })
  }
  return respondAfterWorkersAiFailure(env, texts, source, target, mode, ai)
}

/** After Workers AI refuses a batch, try Groq before failing closed.
 * Widespread floor use used to 503 immediately and skip Groq, which aborted
 * mid-document Free Hosted jobs that still had a working secondary path. */
async function respondAfterWorkersAiFailure(
  env: Env,
  texts: string[],
  source: Lang,
  target: Lang,
  mode: MtMode,
  ai: Extract<Awaited<ReturnType<typeof callWorkersAI>>, { ok: false }>,
  opts?: { deeplFailed?: boolean },
): Promise<Response> {
  const groqKey = groqApiKey(env)
  const groq = await callGroq(groqKey.key, texts, source, target, mode)
  if (groq.ok) {
    const reason =
      ai.reason === 'quota_exhausted' ? 'quota' : ai.reason === 'engine_degraded' ? 'degraded' : 'error'
    return json(200, {
      translations: groq.translations,
      engine: 'groq',
      fallback: { from: 'workers-ai', reason },
      quality: groq.quality,
      workersAi: { ok: false, reason: ai.reason, detail: ai.detail ?? null },
    })
  }
  if (ai.reason === 'engine_degraded') {
    return errorResponse(
      503,
      'engine_degraded',
      'The emergency translation model was needed too often. Try again later.',
    )
  }
  return json(502, {
    error: {
      code: ai.reason === 'quota_exhausted' ? 'workers_ai_quota' : 'all_engines_failed',
      message: opts?.deeplFailed
        ? 'Both DeepL and the fallback engine failed. Try again shortly.'
        : ai.reason === 'quota_exhausted'
          ? 'Cloudflare AI daily free limit is exhausted and the backup engine also failed. Try Local (Ollama) or try again after the daily reset.'
          : 'The translation engine is unavailable right now. Try again shortly.',
      detail: groqKey.status !== 'ok' ? `groq_${groqKey.status}` : `groq_${groq.reason}`,
      workersAi: { reason: ai.reason, detail: ai.detail ?? null },
    },
  })
}

// ---------- DeepL ----------

type DeepLResult = { ok: true; translations: string[] } | { ok: false; status: number }

async function callDeepL(key: string, texts: string[], source: Lang, target: Lang): Promise<DeepLResult> {
  const host = key.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com'
  let res: Response
  try {
    res = await fetch(`https://${host}/v2/translate`, {
      method: 'POST',
      headers: { authorization: `DeepL-Auth-Key ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        text: texts,
        source_lang: LANG_CODES[source].deeplSource,
        target_lang: LANG_CODES[target].deeplTarget,
        preserve_formatting: true,
      }),
    })
  } catch {
    return { ok: false, status: 0 }
  }
  if (!res.ok) {
    await res.body?.cancel()
    return { ok: false, status: res.status }
  }
  const data = (await res.json().catch(() => null)) as { translations?: Array<{ text?: string }> } | null
  const out = data?.translations?.map((t) => t.text ?? '')
  if (!out || out.length !== texts.length) return { ok: false, status: 0 }
  return { ok: true, translations: out }
}

// ---------- Cloudflare Workers AI (free in-platform engine) ----------

interface EngineQuality {
  primaryModel: string
  secondaryModel: string
  routes: { primary: number; secondary: number; floor: number }
  degraded: boolean
  /** Advisory meaning-flip check (negation/number/currency/boundary). Never
   * rejects or reroutes; the app shows a "Meaning check" line when flagged > 0. */
  review?: MeaningFlipReview
}

function withReview(texts: string[], out: string[], source: Lang, target: Lang, quality: EngineQuality, mode: MtMode) {
  if (mode !== 'fast') quality.review = meaningFlipReview(texts, out, source, target)
  return { ok: true as const, translations: out, quality }
}

type AiResult =
  | { ok: true; translations: string[]; quality: EngineQuality }
  | { ok: false; reason: 'all_engines_failed' | 'engine_degraded' | 'quota_exhausted'; detail?: string }

function emptyEngineQuality(): EngineQuality {
  return {
    primaryModel: PRIMARY_MODEL,
    secondaryModel: SECONDARY_MODEL,
    routes: { primary: 0, secondary: 0, floor: 0 },
    degraded: false,
  }
}


/** Split a long legal paragraph into sentence-ish units for a last-chance
 * per-sentence ladder when the whole paragraph failed every engine.
 * Protect digit.digit decimals (0.1%) so they are not treated as sentence ends. */
function splitSentenceUnits(text: string): string[] {
  const protectedDecimals = text.replace(/(\d)\.(\d)/g, '$1\uE000$2')
  const parts = protectedDecimals
    .split(/(?<=[.!?。！？])/u)
    .map((s) => s.replace(/\uE000/g, '.').trim())
    .filter((s) => s.length > 0)
  // Short instructions still carry meaning; never discard a nonempty piece.
  // Only useful when we actually get multiple pieces.
  if (parts.length < 2) return []
  return parts
}

/** Translate each paragraph through two independent prompted LLMs, then the
 * guarded m2m100 floor. Route totals are returned so degradation is visible.
 * Daily neuron exhaustion (3036) aborts the whole batch immediately so Groq
 * can run instead of burning every ladder rung per paragraph.
 * Fast mode: primary model only; miss → passthrough source (no Gemma / m2m100). */
async function callWorkersAI(
  ai: AiBinding | undefined,
  texts: string[],
  source: Lang,
  target: Lang,
  mode: MtMode = 'quality',
): Promise<AiResult> {
  if (!ai) return { ok: false, reason: 'all_engines_failed', detail: 'ai_binding_missing' }
  lastWorkersAiDetail = undefined
  const boundAi = ai
  const out = new Array<string>(texts.length)
  const quality = emptyEngineQuality()
  let next = 0
  let quotaHit = false
  let lastDetail: string | undefined
  async function worker() {
    while (true) {
      if (quotaHit) return
      const i = next++
      if (i >= texts.length) return
      const text = texts[i]
      if (!text.trim()) {
        out[i] = ''
        continue
      }
      let s: string | null
      try {
        s = await callLLM(boundAi, PRIMARY_MODEL, text, source, target, undefined, mode)
        if (s !== null) quality.routes.primary++
        if (mode === 'quality' && s === null) {
          s = await callLLM(boundAi, SECONDARY_MODEL, text, source, target, undefined, mode)
          if (s !== null) quality.routes.secondary++
        }
        if (mode === 'quality' && s === null) {
          const units =
            text.length >= SENTENCE_SPLIT_MIN_CHARS && !looksLikeBibleOrVerse(text)
              ? splitSentenceUnits(text)
              : []
          if (units.length >= 2) {
            const pieces: string[] = []
            let ok = true
            const unitFloorMs = Math.min(AI_ATTEMPT_MS.floor, SENTENCE_UNIT_FLOOR_MS)
            const unitPrimaryMs = Math.min(AI_ATTEMPT_MS.primary, SENTENCE_UNIT_PRIMARY_MS)
            for (const unit of units) {
              let u = await callM2M100(boundAi, unit, source, target, unitFloorMs)
              if (u === null) u = await callLLM(boundAi, PRIMARY_MODEL, unit, source, target, unitPrimaryMs, mode)
              if (u === null) {
                ok = false
                break
              }
              pieces.push(u)
            }
            const joined = pieces.join(' ')
            if (ok && joined.length >= text.length * 0.25) {
              const repairedJoin = applyFidelityRepairs(joined, text, target)
              if (!looksLikeFloorFailure(repairedJoin, text, source, target)) {
                s = repairedJoin
                quality.routes.floor++
                quality.degraded = true
              }
            }
          }
          if (s === null) {
            s = await callM2M100(boundAi, text, source, target)
            if (s !== null) quality.routes.floor++
          }
        }
      } catch (err) {
        if (isWorkersAiQuotaError(err)) {
          quotaHit = true
          lastDetail = sanitizeAiError(err)
          return
        }
        lastDetail = sanitizeAiError(err)
        throw err
      }
      if (s === null) {
        // Quality: never silently pass a LONG source through as a translation
        // (EN→KO row 4 left a full English paragraph in the Korean column with
        // routes totaling 7/8 and degraded=false). Short labels / table cells
        // may still pass through, counted as floor so degradation is visible.
        const short = text.trim().length < 40
        if (mode === 'fast' || short) {
          out[i] = text
          if (mode === 'quality' && text.trim()) {
            quality.routes.floor++
            quality.degraded = true
          }
        } else {
          out[i] = ''
          quality.degraded = true
        }
        if (!lastDetail) lastDetail = lastWorkersAiDetail ?? 'ladder_null'
        continue
      }
      out[i] = s
    }
  }
  await Promise.all(Array.from({ length: Math.min(AI_CONCURRENCY, texts.length) }, worker))
  if (quotaHit) return { ok: false, reason: 'quota_exhausted', detail: lastDetail ?? 'quota' }
  // Fast: passthrough-only batches still count as ok (no Groq thrash).
  if (mode === 'fast') {
    return withReview(texts, out, source, target, quality, mode)
  }
  const successes = quality.routes.primary + quality.routes.secondary + quality.routes.floor
  if (successes === 0 && texts.some((text) => text.trim())) {
    return { ok: false, reason: 'all_engines_failed', detail: lastDetail ?? lastWorkersAiDetail ?? 'ladder_empty' }
  }
  // Any empty slot after the ladder = a denied silent passthrough.
  const misses = texts.reduce((n, text, i) => n + (text.trim() && !(out[i] ?? '').trim() ? 1 : 0), 0)
  if (misses > 0) {
    return { ok: false, reason: 'all_engines_failed', detail: lastDetail ?? `ladder_miss_${misses}` }
  }
  const nonEmpty = texts.filter((text) => text.trim()).length
  const maxFloor = Math.max(1, Math.floor(nonEmpty * 0.25))
  if (quality.routes.floor > maxFloor) return { ok: false, reason: 'engine_degraded', detail: 'floor_over_cap' }
  quality.degraded = quality.routes.floor > 0
  return withReview(texts, out, source, target, quality, mode)
}

// ---------- Groq (off-platform failover when Workers AI is exhausted) ----------

type GroqResult =
  | { ok: true; translations: string[]; quality: EngineQuality }
  | { ok: false; reason: string }

function emptyGroqQuality(): EngineQuality {
  return {
    primaryModel: GROQ_MODEL,
    secondaryModel: GROQ_MODEL,
    routes: { primary: 0, secondary: 0, floor: 0 },
    degraded: false,
  }
}

/** Translate each paragraph via Groq chat completions. Missing key → skip. */
async function callGroq(
  key: string | undefined,
  texts: string[],
  source: Lang,
  target: Lang,
  mode: MtMode = 'quality',
): Promise<GroqResult> {
  if (!key) return { ok: false, reason: 'no_key' }
  const apiKey = key
  const out = new Array<string>(texts.length)
  const quality = emptyGroqQuality()
  let next = 0
  let failReason = 'partial'
  let httpStatus: number | undefined

  async function worker() {
    while (true) {
      const i = next++
      if (i >= texts.length) return
      const text = texts[i]
      if (!text.trim()) {
        out[i] = ''
        continue
      }
      const s = await callGroqParagraph(apiKey, text, source, target, mode)
      if (s.ok === false) {
        if (s.reason === 'http') {
          failReason = 'http'
          if (s.status) httpStatus = s.status
        } else if (s.reason === 'timeout' && failReason === 'partial') failReason = 'timeout'
        else if (s.reason === 'guard' && failReason === 'partial') failReason = 'guard'
        // Same isolate policy as Workers AI: do not fail the whole batch for one
        // bad paragraph (free-tier 429 / one guard miss). Empty success count still
        // fails closed below (Quality only).
        out[i] = text
        continue
      }
      quality.routes.primary++
      out[i] = s.text
    }
  }

  await Promise.all(Array.from({ length: Math.min(GROQ_CONCURRENCY, texts.length) }, worker))
  if (mode === 'fast') {
    return withReview(texts, out, source, target, quality, mode)
  }
  if (quality.routes.primary === 0 && texts.some((text) => text.trim())) {
    if (failReason === 'http' && httpStatus) return { ok: false, reason: `http_${httpStatus}` }
    return { ok: false, reason: failReason }
  }
  return withReview(texts, out, source, target, quality, mode)
}

type GroqParagraphResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'http' | 'timeout' | 'guard'; status?: number }

async function callGroqParagraph(
  key: string,
  text: string,
  source: Lang,
  target: Lang,
  mode: MtMode = 'quality',
): Promise<GroqParagraphResult> {
  const cap = Math.min(8192, Math.max(1024, text.length * 4))
  let last: GroqParagraphResult = { ok: false, reason: 'http' }
  for (const model of GROQ_MODELS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let res: Response
      try {
        res = await withTimeout(
          fetch(GROQ_CHAT_URL, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${key}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: buildSystemPrompt(source, target, text, mode) },
                { role: 'user', content: text },
              ],
              temperature: 0,
              max_tokens: cap,
              ...(model.startsWith('openai/gpt-oss')
                ? { reasoning_effort: 'low', include_reasoning: false }
                : {}),
            }),
          }),
          GROQ_ATTEMPT_MS,
          'groq_attempt_timeout',
        )
      } catch {
        last = { ok: false, reason: 'timeout' }
        break
      }
      if (!res.ok) {
        const status = res.status
        await res.body?.cancel()
        last = { ok: false, reason: 'http', status }
        if (status === 429) {
          await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
          continue
        }
        break
      }
      const data = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string }; finish_reason?: string }>
      } | null
      const choice = data?.choices?.[0]
      if (choice?.finish_reason === 'length') {
        last = { ok: false, reason: 'guard' }
        break
      }
      const cleaned = stripModelArtifacts(choice?.message?.content)
      if (!cleaned || looksLikeRefusal(cleaned, text)) {
        last = { ok: false, reason: 'guard' }
        break
      }
      if (mode === 'fast') return { ok: true, text: cleaned }
      const repaired = applyFidelityRepairs(cleaned, text, target)
      if (looksLikeCriticalFailure(repaired, text, source, target)) {
        last = { ok: false, reason: 'guard' }
        break
      }
      return { ok: true, text: repaired }
    }
  }
  return last
}

/** Canonical Korean / Russian Bible edition names used in LLM instructions. */

function isWorkersAiQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /3032|3036|4006|7008|daily free allocation|10,?000 neurons|neuron|quota|rate limit|capacity/i.test(msg)
}

/** Strip anything that might echo user text; keep error codes / model ids only. */
function sanitizeAiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/https?:\/\/\S+/g, '')
    .replace(/["'`].{40,}["'`]/g, '"…"')
    .slice(0, 180)
}

/** Last non-quota Workers AI failure in this isolate (ops detail only). */
let lastWorkersAiDetail: string | undefined

class WorkersAiQuotaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkersAiQuotaError'
  }
}

/** Translate one paragraph with a prompted LLM from the configured ladder. */
async function callLLM(
  ai: AiBinding,
  model: string,
  text: string,
  source: Lang,
  target: Lang,
  budgetMs?: number,
  mode: MtMode = 'quality',
): Promise<string | null> {
  // Generous output cap (only caps, doesn't bill): size for CJK→latin
  // expansion so long legal clauses are not truncated.
  const cap = Math.min(8192, Math.max(1024, text.length * 4))
  let result: Awaited<ReturnType<AiBinding['run']>>
  try {
    result = await withTimeout(
      ai.run(model, {
        messages: [
          { role: 'system', content: buildSystemPrompt(source, target, text, mode) },
          { role: 'user', content: text },
        ],
        temperature: 0,
        seed: 7,
        // Both spellings are accepted across Workers AI chat model families.
        // Pass both so the cap applies whichever the model
        // reads — the unused one is ignored. Without it, llama defaults to ~256
        // tokens and truncates long legal clauses.
        max_tokens: cap,
        max_completion_tokens: cap,
      }),
      budgetMs ?? attemptBudgetMs(model),
    )
  } catch (err) {
    if (isWorkersAiQuotaError(err)) throw new WorkersAiQuotaError(err instanceof Error ? err.message : String(err))
    lastWorkersAiDetail = `${model.split('/').pop()}:${sanitizeAiError(err)}`
    return null
  }
  const choice = result?.choices?.[0]
  if (choice?.finish_reason === 'length') {
    lastWorkersAiDetail = `${model.split('/').pop()}:truncated`
    return null
  }
  const cleaned = stripModelArtifacts(choice?.message?.content ?? result?.response)
  if (!cleaned) {
    lastWorkersAiDetail = `${model.split('/').pop()}:empty`
    return null
  }
  if (looksLikeRefusal(cleaned, text)) {
    lastWorkersAiDetail = `${model.split('/').pop()}:refusal`
    return null
  }
  if (mode === 'fast') return cleaned
  const repaired = applyFidelityRepairs(cleaned, text, target)
  if (looksLikeCriticalFailure(repaired, text, source, target)) {
    lastWorkersAiDetail = `${model.split('/').pop()}:guard`
    return null
  }
  return repaired
}

/** Translate ONE paragraph with the deterministic m2m100 floor. Returns the
 * string, or null if the call errored / came back empty / degenerated.
 * m2m100 is the model class that loops ("от Матфея" ×15) and truncates, so it
 * gets the same repetition guard as the LLM plus a severe-truncation floor. */
async function callM2M100(
  ai: AiBinding,
  text: string,
  source: Lang,
  target: Lang,
  budgetMs = AI_ATTEMPT_MS.floor,
): Promise<string | null> {
  // Retry only on timeout/empty — not on guard rejection — so a bad floor draft
  // does not burn a second 20s and breach the client proxy budget.
  for (let attempt = 0; attempt < 2; attempt++) {
    let out: string
    try {
      const r = await withTimeout(
        ai.run(FLOOR_MODEL, {
          text,
          source_lang: LANG_CODES[source].iso,
          target_lang: LANG_CODES[target].iso,
        }),
        budgetMs,
      )
      if (typeof r?.translated_text !== 'string' || !r.translated_text) continue
      out = r.translated_text
    } catch (err) {
      if (isWorkersAiQuotaError(err)) throw new WorkersAiQuotaError(err instanceof Error ? err.message : String(err))
      continue
    }
    const repaired = applyFidelityRepairs(out, text, target)
    if (looksLikeFloorFailure(repaired, text, source, target)) return null
    return repaired
  }
  return null
}

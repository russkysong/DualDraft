/**
 * DualDraft Local MT engine — Ollama-backed POST /api/translate.
 *
 * Opt-in experimental EN→KR: DUALDRAFT_EXPERIMENTAL_EN_KO_NMT=1 routes Local
 * en→kr through the pinned clean+plain@800 CTranslate2 child (never Qwen/cloud).
 *
 * Hard rule: never call Workers AI, Groq, DeepL, or dualdraft.pages.dev.
 * If the selected local engine is down, return a typed local_engine_unavailable.
 *
 * Usage: node --import tsx engine/server.mts
 * Or:    npm run engine:local
 */
import { existsSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { normalizeProtectedPlaceholders, translationFidelityFailures } from '../functions/lib/translation-review.ts'
import {
  type MtLang,
  type MtMode,
  normalizeMtMode,
  buildLocalSystemPrompt,
  finalizeModelOutput,
  looksLikeRefusal,
  looksLikeCriticalFailure,
  normalizeNumberGrouping,
} from '../functions/lib/mt-rules.ts'
import type { NmtChildClient } from './nmt/child.mts'

/** `engine/nmt/` is the private experimental EN→KR runtime and is not in the
 * public tree. Without it the engine serves Ollama only, and the experimental
 * path reports itself disabled instead of failing to start. */
const NMT_INSTALLED = existsSync(fileURLToPath(new URL('./nmt/pinned.mts', import.meta.url)))

class NmtNotInstalledError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'NmtChildError'
    this.code = code
  }
}

const NMT_ABSENT = {
  NmtChildError: NmtNotInstalledError,
  closeSharedNmtClient: () => {},
  getSharedNmtClient: (): NmtChildClient | null => null,
  PINNED_EXPERIMENT: 'not-installed',
  PINNED_MODEL_ID: 'not-installed',
  experimentalEnKoNmtEnabled: (_env?: NodeJS.ProcessEnv) => false,
  validatePinnedNmtIdentity: () => ({
    ok: false as const,
    code: 'nmt_not_installed',
    message: 'engine/nmt is not installed',
  }),
}

const {
  NmtChildError,
  closeSharedNmtClient,
  getSharedNmtClient,
  PINNED_EXPERIMENT,
  PINNED_MODEL_ID,
  experimentalEnKoNmtEnabled,
  validatePinnedNmtIdentity,
} = NMT_INSTALLED
  ? { ...(await import('./nmt/child.mts')), ...(await import('./nmt/pinned.mts')) }
  : NMT_ABSENT

/** Preferred listen port. IANA 23054–23271 is unassigned; stay under 32768. */
const PREFERRED_PORT = Number(process.env.DUALDRAFT_ENGINE_PORT || 23173)
const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '')
const OLLAMA_MODEL = process.env.DUALDRAFT_OLLAMA_MODEL || 'dualdraft-mt'
const MAX_TEXTS = 8
const MAX_TOTAL_CHARS = 25_000
/** Same pre-parse byte cap as the hosted proxy: widest UTF-8 expansion plus
 * JSON overhead. Larger bodies are refused before they are buffered. */
export const MAX_BODY_BYTES = MAX_TOTAL_CHARS * 4 + 4096
/** A short clause finishes in a few dozen tokens. Two tokens per source
 * character covers a denser translation; the ceiling stops a ramble well
 * inside the per-paragraph abort. */
const PREDICT_FLOOR = 64
const PREDICT_CEILING = 1024
const PARAGRAPH_ABORT_MS = 90_000

export function localPredictBudget(text: string): number {
  return Math.min(PREDICT_CEILING, Math.max(PREDICT_FLOOR, Math.ceil(text.length * 2)))
}

/** Several paragraphs share one Ollama call. A paragraph already at the
 * token ceiling stays alone so the reply is not cut off. */
export const LOCAL_GROUP_LIMIT = 4

export function groupLocalWork(texts: string[]): number[][] {
  const groups: number[][] = []
  let current: number[] = []
  const flush = () => {
    if (current.length === 0) return
    groups.push(current)
    current = []
  }
  const combinedLength = (indices: number[]) => indices.reduce((sum, index) => sum + texts[index].length, 0)
  for (let i = 0; i < texts.length; i++) {
    if (!texts[i].trim()) continue
    const aloneAtCap = localPredictBudget(texts[i]) >= PREDICT_CEILING
    if (current.length > 0) {
      const combinedAtCap = localPredictBudget('x'.repeat(combinedLength(current) + texts[i].length)) >= PREDICT_CEILING
      if (current.length >= LOCAL_GROUP_LIMIT || aloneAtCap || combinedAtCap) flush()
    }
    current.push(i)
    if (aloneAtCap) flush()
  }
  flush()
  return groups
}

/** Numbered paragraphs in, numbered translations out. A bad split returns null
 * so the caller can translate those paragraphs one by one. */
export function splitLocalParagraphs(raw: string, count: number): string[] | null {
  const found = [...raw.matchAll(/\[(\d+)\]\s*([\s\S]*?)(?=\n?\[\d+\]\s|$)/g)]
  if (found.length !== count) return null
  const parts = Array<string>(count).fill('')
  for (const match of found) {
    const index = Number(match[1]) - 1
    if (index < 0 || index >= count || parts[index]) return null
    parts[index] = match[2].trim()
  }
  if (parts.some((part) => !part)) return null
  return parts
}

/** Ollama itself is unreachable or returned 5xx. This is the only local
 * failure that becomes 502 local_engine_unavailable. */
export class LocalEngineDown extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalEngineDown'
  }
}

/** The model answered, but the text was refused, empty, or cut off by the
 * abort. The paragraph stays as source text and the batch still returns 200. */
export class LocalTranslateMiss extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalTranslateMiss'
  }
}

export async function settleLocalTranslations(
  texts: string[],
  translate: (text: string) => Promise<string>,
): Promise<
  | { status: 200; translations: string[]; floor: number; work: number }
  | { status: 502 }
> {
  const translations: string[] = []
  let floor = 0
  for (const text of texts) {
    if (!text.trim()) {
      translations.push(text)
      continue
    }
    try {
      translations.push(await translate(text))
    } catch (e) {
      if (e instanceof LocalEngineDown) return { status: 502 }
      translations.push(text)
      floor++
    }
  }
  const work = texts.filter((text) => text.trim()).length
  return { status: 200, translations, floor, work }
}

/** One Ollama call per group. A group that does not come back aligned falls
 * back to one paragraph at a time. Ollama being down still stops the batch. */
export async function settleLocalGroups(
  texts: string[],
  translateGroup: (parts: string[]) => Promise<string[]>,
): Promise<
  | { status: 200; translations: string[]; floor: number; work: number }
  | { status: 502 }
> {
  const translations = texts.slice()
  let floor = 0
  for (const indexes of groupLocalWork(texts)) {
    const parts = indexes.map((index) => texts[index])
    const placed = await placeLocalGroup(parts, translateGroup)
    if (placed === 'down') return { status: 502 }
    indexes.forEach((index, offset) => {
      translations[index] = placed.texts[offset]
      if (placed.floors[offset]) floor++
    })
  }
  const work = texts.filter((text) => text.trim()).length
  return { status: 200, translations, floor, work }
}

async function placeLocalGroup(
  parts: string[],
  translateGroup: (parts: string[]) => Promise<string[]>,
): Promise<'down' | { texts: string[]; floors: boolean[] }> {
  try {
    const out = await translateGroup(parts)
    if (out.length !== parts.length || out.some((text) => !text.trim())) throw new LocalTranslateMiss('split')
    return { texts: out, floors: parts.map(() => false) }
  } catch (error) {
    if (error instanceof LocalEngineDown) return 'down'
    if (parts.length === 1) return { texts: [parts[0]], floors: [true] }
    const texts: string[] = []
    const floors: boolean[] = []
    for (const part of parts) {
      try {
        const one = await translateGroup([part])
        if (one.length !== 1 || !one[0].trim()) throw new LocalTranslateMiss('split')
        texts.push(one[0])
        floors.push(false)
      } catch (nested) {
        if (nested instanceof LocalEngineDown) return 'down'
        texts.push(part)
        floors.push(true)
      }
    }
    return { texts, floors }
  }
}

/** Browser origins allowed to call this engine: the downloaded file:// app
 * (`Origin: null`) and loopback pages — the only places the app offers Local
 * (see `allowsLocalEngine` in src/app-environment.ts). A request with no
 * Origin header is a non-browser client on this machine. Any other website
 * is refused, so a page the user happens to have open cannot drive the model. */
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === 'null') return true
  try {
    const u = new URL(origin)
    return (
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
    )
  } catch {
    return false
  }
}

const CORS = {
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-dd-unlock',
  'access-control-max-age': '86400',
}

function json(res: http.ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    ...CORS,
  })
  res.end(payload)
}

function isLang(v: unknown): v is MtLang {
  return v === 'kr' || v === 'en' || v === 'ru' || v === 'jp'
}

async function ollamaChat(system: string, user: string, predict: number): Promise<string> {
  const controller = new AbortController()
  // num_predict bounds a ramble. 90s still covers a ceiling-length reply at
  // local 9B speed; the old 5-minute abort was waiting out uncapped generation.
  const timer = setTimeout(() => controller.abort(), PARAGRAPH_ABORT_MS)
  try {
    const res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        stream: false,
        // Qwen3.5 burns thousands of tokens on hidden CoT unless think=false
        // (top-level; options.think is ignored — same as Legaldoomscrolling).
        think: false,
        keep_alive: '20m',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        options: { temperature: 0.1, num_predict: predict },
      }),
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      const message = `ollama_http_${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`
      if (res.status >= 500) throw new LocalEngineDown(message)
      throw new LocalTranslateMiss(message)
    }
    const data = (await res.json()) as { message?: { content?: string } }
    return data.message?.content ?? ''
  } catch (e) {
    if (e instanceof LocalEngineDown || e instanceof LocalTranslateMiss) throw e
    if ((e as Error)?.name === 'AbortError') throw new LocalTranslateMiss('aborted')
    const message = e instanceof Error ? e.message : 'ollama_unreachable'
    throw new LocalEngineDown(message)
  } finally {
    clearTimeout(timer)
  }
}

function acceptTranslation(raw: string, text: string, source: MtLang, target: MtLang, mode: MtMode): string {
  const normalized = normalizeProtectedPlaceholders(raw, text)
  if (translationFidelityFailures(text, normalized, source, target).length) throw new LocalTranslateMiss('ollama_preservation_reject')
  const out = finalizeModelOutput(normalized, text, source, target, mode)
  if (!out.trim() || looksLikeRefusal(out, text)) {
    // Fast: passthrough source on miss (same contract as hosted Fast).
    if (mode === 'fast') return text
    throw new LocalTranslateMiss('ollama_guard_reject')
  }
  return out
}

async function ollamaTranslateGroup(
  parts: string[],
  source: MtLang,
  target: MtLang,
  mode: MtMode,
): Promise<string[]> {
  if (parts.length === 1) {
    const raw = await ollamaChat(
      buildLocalSystemPrompt(source, target, parts[0], mode),
      parts[0],
      localPredictBudget(parts[0]),
    )
    return [acceptTranslation(raw, parts[0], source, target, mode)]
  }
  const listed = parts.map((part, index) => `[${index + 1}] ${part}`).join('\n')
  const system = [
    buildLocalSystemPrompt(source, target, parts[0], mode),
    `- The user message lists ${parts.length} paragraphs as [1], [2], and so on. Return those same labels, in order, each followed by that paragraph's translation. Do not add a preamble.`,
  ].join('\n')
  const raw = await ollamaChat(system, listed, localPredictBudget(parts.join('')))
  const split = splitLocalParagraphs(raw, parts.length)
  if (!split) throw new LocalTranslateMiss('split')
  return split.map((piece, index) => acceptTranslation(piece, parts[index], source, target, mode))
}

class BodyTooLarge extends Error {}

async function readBody(req: http.IncomingMessage): Promise<string> {
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw new BodyTooLarge()
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buf.length
    if (bytes > MAX_BODY_BYTES) throw new BodyTooLarge()
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** True when this request should use pinned CT2 NMT (opt-in + en→kr only). */
export function usesExperimentalEnKoNmt(source: MtLang, target: MtLang, env = process.env): boolean {
  return experimentalEnKoNmtEnabled(env) && source === 'en' && target === 'kr'
}

function nmtPreservesLiterals(out: string, source: string): boolean {
  const placeholders = (text: string) => (text.match(/⟦\d+⟧/g) ?? []).sort().join('|')
  const ellipses = (text: string) => (text.match(/\.{3,}|…/g) ?? []).length
  if (placeholders(out) !== placeholders(source) || ellipses(out) !== ellipses(source)) return false
  // shortcut: require numeric literals; support spelled-out/localized equivalents only after a validated parser exists.
  const numbers = (text: string) => new Set(normalizeNumberGrouping(text).match(/\d+(?:\.\d+)?/g) ?? [])
  const translated = numbers(out)
  return [...numbers(source)].every(value => translated.has(value))
}

function hasNumericBrackets(text: string): boolean {
  return /\[\s*\p{Nd}+\s*\]/u.test(text.normalize('NFKC'))
}

function nmtInput(text: string): string {
  // The pinned tokenizer emits <unk> for the client's protected brackets.
  return hasNumericBrackets(text) ? text : text.replace(/⟦(\d+)⟧/g, '[$1]')
}

function rephraseStrictDuration(text: string): { body: string; thresholds: string[] } {
  const thresholds: string[] = []
  const body = text
    .replace(/\bdelayed by more than (\d+) (days?)\b/gi, (_, days, unit) => {
      thresholds.push(days)
      return `delayed by a period exceeding ${days} ${unit}`
    })
    .replace(/\bafter more than (\d+) (days?) of delay\b/gi, (_, days, unit) => {
      thresholds.push(days)
      return `after the delay has exceeded ${days} ${unit}`
    })
  return { body, thresholds }
}

function polishNmtKorean(draft: string, source: string, thresholds: string[]): string {
  // Apostrophes can be part of a word or a quotation delimiter.
  if (/['‘’]/.test(source) || /['‘’]/.test(draft)) return draft
  const quotes = /("(?:\\[\s\S]|[^"\\])*(?:"|$)|“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|〈[^〉]*(?:〉|$)|《[^》]*(?:》|$)|«[^»]*(?:»|$))/
  const sourceParts = source.split(quotes)
  const draftParts = draft.split(quotes)
  if (sourceParts.length !== draftParts.length) return draft

  const polished = draftParts.map((part, index) => {
    if (index % 2) return part
    let text = part
      .replace(/(⟦\d+⟧) (은|는|에게|으로|로)(?=[\s.,;:!?)]|$)/g, '$1$2')
      .replace(/(?<![\p{L}\p{N}_,./:])(\d+) (개월|년|월|일)(?=(?:이다|입니다|은|는|이|가|을|를|에|의|부터|까지(?:이다)?|간|마다)?(?:[\s.,;:!?)]|$))/gu, '$1$2')
    for (const days of thresholds) {
      text = text.replace(new RegExp(`(?<!\\d)${days}일을 초과하는 기간까지 지연(?=[되된될됨돼])`, 'g'), `${days}일을 초과해 지연`)
    }
    return text
  }).join('')

  if (sourceParts.length !== 1) return polished
  const sentenceBreak = /(?<=[.!?])( +)/
  const sourceSentences = source.split(sentenceBreak)
  const targetSentences = polished.split(sentenceBreak)
  if (sourceSentences.length !== targetSentences.length) return polished
  return targetSentences.map((sentence, index) => {
    const exact = sourceSentences[index].match(/^Exactly (\d+) days? is (excluded|permitted)\.$/i)
    if (!exact) return sentence
    const [, days, decision] = exact
    const excluded = decision.toLowerCase() === 'excluded'
    const sourceComparison = excluded ? '(?:delayed by|after) more than' : 'at least'
    const targetDay = `(?<!\\d)${days}일`
    const targetComparison = excluded
      ? `${targetDay}(?:을|이)?\\s*초과`
      : `최소\\s*${days}일|${targetDay}\\s*이상`
    if (!new RegExp(`\\b${sourceComparison} ${days} days?\\b`, 'i').test(sourceSentences[index - 2] ?? '')
      || !new RegExp(targetComparison).test(targetSentences[index - 2] ?? '')) return sentence
    const verb = excluded ? '제외' : '허용'
    return sentence.replace(new RegExp(`^정확히 ${days}일 동안(?:은)? (${verb}(?:됩니다|된다))\\.$`), `정확히 ${days}일인 경우는 $1.`)
  }).join('')
}

export async function translateViaNmt(
  texts: string[],
  source: MtLang,
  target: MtLang,
  mode: MtMode,
  client?: NmtChildClient | null,
): Promise<string[]> {
  const nmt = client ?? getSharedNmtClient()
  if (!nmt) {
    throw new NmtChildError('nmt_not_enabled', 'Experimental EN→KR NMT is not enabled')
  }
  const request = async (inputs: string[]) => {
    let raw: string[]
    try {
      raw = await nmt.translate(inputs.map(nmtInput))
    } catch (e) {
      if (e instanceof NmtChildError) throw e
      throw new NmtChildError(
        'nmt_translate_failed',
        e instanceof Error ? e.message : 'NMT translate failed',
      )
    }
    if (raw.length !== inputs.length) {
      throw new NmtChildError('nmt_length_mismatch', 'NMT batch length mismatch')
    }
    return raw
  }
  const reject = (): never => {
    throw new NmtChildError(
      'nmt_guard_reject',
      'NMT output failed fidelity checks; review the affected passage or use a smaller complete clause.',
    )
  }
  const normalize = (piece: string, text: string) =>
    hasNumericBrackets(text) ? piece.trim() : normalizeProtectedPlaceholders(piece.trim(), text)
  const acceptable = (out: string, text: string) => {
    if (/\bcounter[- ]?signed\b/i.test(text)
      && !/맞서명|연서|부서(?:한|된)|(?:추가|공동|쌍방|양측|양쪽|양\s*당사자).{0,12}서명/.test(out)) return false
    return !looksLikeRefusal(out, text) && !looksLikeCriticalFailure(out, text, source, target)
      && nmtPreservesLiterals(out, text)
  }
  const polish = (out: string, text: string, thresholds: string[] = []) => {
    const polished = polishNmtKorean(out, text, thresholds)
    return polished !== out && acceptable(polished, text) ? polished : out
  }
  const retries: Array<{ index: number; body: string; thresholds: string[] }> = []
  const raw = await request(texts)
  const translations = raw.map((piece, index) => {
    const text = texts[index]
    if (!text.trim()) return typeof piece === 'string' ? piece : ''
    const out = normalize(piece, text)
    if (acceptable(out, text)) return polish(out, text)
    if (mode === 'quality' && translationFidelityFailures(text, out, source, target).includes('strict threshold changed')) {
      const retry = rephraseStrictDuration(text)
      if (retry.thresholds.length) {
        retries.push({ index, ...retry })
        return ''
      }
    }
    return reject()
  })
  if (retries.length) {
    const drafts = await request(retries.map(({ body }) => body))
    retries.forEach(({ index, thresholds }, i) => {
      const text = texts[index]
      const out = normalize(drafts[i], text)
      const ambiguous = thresholds.some(days => {
        const day = `(?<!\\d)${days}\\s*일\\s*`
        // A strict marker in another clause cannot rescue a same-number reversal.
        return !new RegExp(`${day}(?:을|이)?\\s*초과`).test(out)
          || new RegExp(`${day}(?:이상|이내|이하|미만)|최소\\s*${days}\\s*일`).test(out)
      })
      if (!acceptable(out, text) || ambiguous) reject()
      translations[index] = polish(out, text, thresholds)
    })
  }
  return translations
}

async function nmtHealthPayload(): Promise<Record<string, unknown>> {
  const enabled = experimentalEnKoNmtEnabled()
  if (!enabled) {
    return {
      experimentalEnKoNmt: false,
      nmt: { enabled: false, ready: false, status: 'disabled' },
    }
  }
  const identity = validatePinnedNmtIdentity()
  if (!identity.ok) {
    return {
      experimentalEnKoNmt: true,
      nmt: {
        enabled: true,
        ready: false,
        status: 'identity_failed',
        code: identity.code,
        message: identity.message,
        expectedModelId: PINNED_MODEL_ID,
        experiment: PINNED_EXPERIMENT,
      },
    }
  }
  const nmt = getSharedNmtClient()
  try {
    await nmt!.ensureReady()
    return {
      experimentalEnKoNmt: true,
      nmt: {
        enabled: true,
        ready: true,
        status: 'ready',
        modelId: nmt!.modelId,
        modelDir: nmt!.modelDir,
        modelBinSha256: nmt!.modelBinSha256,
        experiment: PINNED_EXPERIMENT,
        experimental: true,
        note: 'Experimental draft route. Not a release.',
      },
    }
  } catch (e) {
    const code = e instanceof NmtChildError ? e.code : 'nmt_unavailable'
    const message = e instanceof Error ? e.message : String(e)
    return {
      experimentalEnKoNmt: true,
      nmt: {
        enabled: true,
        ready: false,
        status: 'unavailable',
        code,
        message,
        expectedModelId: PINNED_MODEL_ID,
        experiment: PINNED_EXPERIMENT,
      },
    }
  }
}

export const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin
  if (!isAllowedOrigin(origin)) {
    res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: { code: 'origin_not_allowed', message: 'This origin may not call the local engine.' } }))
    return
  }
  if (origin !== undefined) {
    res.setHeader('access-control-allow-origin', origin)
    res.setHeader('vary', 'Origin')
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS)
    res.end()
    return
  }

  const url = new URL(req.url || '/', 'http://127.0.0.1')
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    const nmtPart = await nmtHealthPayload()
    json(res, 200, {
      ok: true,
      engine: 'local',
      model: experimentalEnKoNmtEnabled() ? PINNED_MODEL_ID : OLLAMA_MODEL,
      ollama: {
        url: OLLAMA_URL,
        model: OLLAMA_MODEL,
        // Ollama readiness is independent; experimental EN→KR does not require it.
        requiredForEnKo: !experimentalEnKoNmtEnabled(),
      },
      note: 'Local mode never falls back to cloud.',
      ...nmtPart,
    })
    return
  }

  if (req.method !== 'POST' || url.pathname !== '/api/translate') {
    json(res, 404, { error: { code: 'not_found', message: 'POST /api/translate only.' } })
    return
  }

  let body: unknown
  try {
    body = JSON.parse(await readBody(req))
  } catch (err) {
    if (err instanceof BodyTooLarge) {
      // Stop reading: the rest of an oversized upload is never buffered.
      res.once('finish', () => req.destroy())
      res.setHeader('connection', 'close')
      json(res, 413, { error: { code: 'payload_too_large', message: 'Request body is too large.' } })
      return
    }
    json(res, 400, { error: { code: 'invalid_json', message: 'Request body must be JSON.' } })
    return
  }

  const texts = (body as { texts?: unknown }).texts
  const source = (body as { source?: unknown }).source
  const target = (body as { target?: unknown }).target
  const mode = normalizeMtMode((body as { mode?: unknown }).mode)
  if (!Array.isArray(texts) || !texts.every((t) => typeof t === 'string')) {
    json(res, 400, { error: { code: 'invalid_texts', message: 'texts must be a string array.' } })
    return
  }
  if (!isLang(source) || !isLang(target) || source === target) {
    json(res, 400, { error: { code: 'invalid_langs', message: 'source/target must be distinct kr|en|ru|jp.' } })
    return
  }
  if (texts.length === 0 || texts.length > MAX_TEXTS) {
    json(res, 400, { error: { code: 'too_many_texts', message: `At most ${MAX_TEXTS} texts per request.` } })
    return
  }
  const totalChars = texts.reduce((n, t) => n + t.length, 0)
  if (totalChars > MAX_TOTAL_CHARS) {
    json(res, 400, { error: { code: 'too_long', message: 'Batch exceeds character cap.' } })
    return
  }

  try {
    if (usesExperimentalEnKoNmt(source, target)) {
      const identity = validatePinnedNmtIdentity()
      if (!identity.ok) {
        json(res, 502, {
          error: {
            code: 'local_engine_unavailable',
            message: `Experimental EN→KR NMT identity failed: ${identity.message}`,
            detail: identity.code,
          },
        })
        return
      }
      const translations = await translateViaNmt(texts, source, target, mode)
      const work = texts.filter((t) => t.trim()).length
      json(res, 200, {
        translations,
        engine: 'local',
        quality: {
          primaryModel: identity.modelId,
          secondaryModel: identity.modelId,
          routes: { primary: work, secondary: 0, floor: 0 },
          degraded: false,
          experimental: true,
          experiment: PINNED_EXPERIMENT,
          note: 'Experimental NMT draft. Not a release.',
        },
      })
      return
    }

    const settled = await settleLocalGroups(texts, (parts) =>
      ollamaTranslateGroup(parts, source, target, mode),
    )
    if (settled.status === 502) {
      json(res, 502, {
        error: {
          code: 'local_engine_unavailable',
          message:
            'Local Ollama engine is unavailable. Start Ollama and `npm run engine:local`. Local mode never falls back to cloud.',
        },
      })
      return
    }
    if (mode === 'quality' && settled.floor > 0) {
      json(res, 422, { error: { code: 'local_fidelity_failed', message: 'The local engine could not preserve this passage. Completed translations are kept. Review or retry the affected passage.' } })
      return
    }
    json(res, 200, {
      translations: settled.translations,
      engine: 'local',
      quality: {
        primaryModel: OLLAMA_MODEL,
        secondaryModel: OLLAMA_MODEL,
        routes: { primary: settled.work - settled.floor, secondary: 0, floor: settled.floor },
        degraded: settled.floor > 0,
      },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const code = e instanceof NmtChildError ? e.code : 'local_engine_unavailable'
    const nmtPath = usesExperimentalEnKoNmt(source as MtLang, target as MtLang)
    if (nmtPath && (code === 'nmt_guard_reject' || code === 'nmt_translate_error')) {
      json(res, 422, {
        error: {
          code: 'local_fidelity_failed',
          message: 'The local engine could not preserve this passage. Completed translations are kept. Try a smaller complete passage or another engine.',
        },
      })
      return
    }
    json(res, 502, {
      error: {
        code: 'local_engine_unavailable',
        message: nmtPath
          ? `Experimental EN→KR NMT unavailable (${code}). Local mode never falls back to cloud or Ollama for this route.`
          : 'Local Ollama engine is unavailable. Start Ollama and `npm run engine:local`. Local mode never falls back to cloud.',
        detail: msg.slice(0, 240),
      },
    })
  }
})

function shutdown() {
  closeSharedNmtClient()
}

process.on('exit', shutdown)
process.on('SIGTERM', () => {
  shutdown()
  process.exit(0)
})
process.on('SIGINT', () => {
  shutdown()
  process.exit(0)
})

function announceBound(port: number) {
  const file = process.env.DUALDRAFT_ENGINE_PORT_FILE
  if (file) writeFileSync(file, String(port))
  const exp = experimentalEnKoNmtEnabled()
  console.error(
    `[dualdraft-local] http://127.0.0.1:${port}/api/translate model=${exp ? PINNED_MODEL_ID : OLLAMA_MODEL}`,
  )
  if (PREFERRED_PORT !== 0 && port !== PREFERRED_PORT) {
    console.error(`[dualdraft-local] ${PREFERRED_PORT} was in use; open the app with #engine=${port}`)
  }
  if (exp) {
    console.error(
      `[dualdraft-local] experimental EN→KR NMT enabled (${PINNED_EXPERIMENT}); other pairs still use Ollama when requested`,
    )
  }
  console.error('[dualdraft-local] never falls back to Workers AI / Groq / DeepL')
}

function listenLocal() {
  const onListening = () => {
    server.off('error', onBusy)
    const addr = server.address()
    announceBound(typeof addr === 'object' && addr ? addr.port : PREFERRED_PORT)
  }
  const onBusy = (err: NodeJS.ErrnoException) => {
    server.off('listening', onListening)
    if (err.code !== 'EADDRINUSE' || PREFERRED_PORT === 0) {
      console.error(`[dualdraft-local] listen_failed: ${err.message}`)
      process.exit(1)
    }
    console.error(`[dualdraft-local] ${PREFERRED_PORT} is in use; binding an OS-assigned port`)
    server.once('listening', onListening)
    server.listen(0, '127.0.0.1')
  }
  server.once('error', onBusy)
  server.once('listening', onListening)
  server.listen(PREFERRED_PORT, '127.0.0.1')
}

if (process.env.DUALDRAFT_ENGINE_NO_LISTEN !== '1') listenLocal()

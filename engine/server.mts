/**
 * DualDraft Local MT engine — Ollama-backed POST /api/translate.
 *
 * Hard rule: never call Workers AI, Groq, DeepL, or dualdraft.pages.dev.
 * If Ollama is down, return local_engine_unavailable.
 *
 * Usage: node --import tsx engine/server.mts
 * Or:    npm run engine:local
 */
import http from 'node:http'
import {
  type MtLang,
  type MtMode,
  normalizeMtMode,
  buildSystemPrompt,
  finalizeModelOutput,
  looksLikeContentDrop,
  looksLikeRefusal,
  meaningFlipReview,
  protectRedactionMarkers,
  restoreRedactionMarkers,
} from '../functions/lib/mt-rules.ts'

const PORT = Number(process.env.DUALDRAFT_ENGINE_PORT || 8787)
const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '')
const OLLAMA_MODEL = process.env.DUALDRAFT_OLLAMA_MODEL || 'dualdraft-mt'
const MAX_TEXTS = 8
const MAX_TOTAL_CHARS = 25_000

const CORS = {
  'access-control-allow-origin': '*',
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

/** One Ollama chat call for one text; throws on HTTP error, timeout, empty
 * output or refusal (quality). */
async function ollamaChat(
  text: string,
  source: MtLang,
  target: MtLang,
  mode: MtMode,
): Promise<string> {
  const controller = new AbortController()
  // Long merger/policy clauses routinely exceed 2 minutes on 9B Qwen; aborting
  // the whole HTTP batch used to 502 and kill a 600-row job. Five minutes per
  // paragraph; the client still has its own batch ceiling.
  const timer = setTimeout(() => controller.abort(), 300_000)
  // Opaque ⟦Rn⟧ stand-ins keep [***] from being dropped mid-clause; restored
  // after finalize. finalizeModelOutput also repairs any remaining count gap.
  const { body, markers } = protectRedactionMarkers(text)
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
        messages: [
          { role: 'system', content: buildSystemPrompt(source, target, body, mode) },
          { role: 'user', content: body },
        ],
        options: { temperature: 0.1 },
      }),
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`ollama_http_${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
    }
    const data = (await res.json()) as { message?: { content?: string } }
    const raw = data.message?.content ?? ''
    const restored = restoreRedactionMarkers(raw, markers)
    const out = finalizeModelOutput(restored, text, source, target, mode)
    if (!out.trim() || looksLikeRefusal(out, text)) {
      // Fast: passthrough source on miss (same contract as hosted Fast).
      if (mode === 'fast') return text
      throw new Error('ollama_guard_reject')
    }
    return out
  } finally {
    clearTimeout(timer)
  }
}

/** Sentence-sized units for the quality re-pass, split like the drop guards
 * count sentences (decimals, clause refs, U.S.C.-style acronyms, initials and
 * common abbreviations never end a unit). A piece with fewer than four words
 * (an outline number, a "| HIPAA ." heading, "[***].") rides with the next
 * unit so the model never translates a bare label on its own. */
const UNIT_ABBREVIATIONS =
  /\b(?:Inc|Ltd|Co|Corp|No|Nos|St|Rd|Ave|Blvd|Mr|Mrs|Ms|Dr|Jr|Sr|vs|etc|approx|Art|Sec|Sect|Fig|cf)\./gu
function sentenceUnits(text: string): string[] {
  const M = '\uE000'
  const masked = text
    .replace(/\.{2,}|…/gu, (x) => M.repeat(x.length))
    .replace(/(\d)\.(?=\d)/gu, `$1${M}`)
    .replace(/\b(?:[A-Za-z]\.){2,}/gu, (x) => x.replace(/\./g, M))
    .replace(UNIT_ABBREVIATIONS, (x) => x.replace(/\.$/, M))
    .replace(/(^|[\s(])([A-Za-z])\.(?=\s)/gu, `$1$2${M}`)
  const pieces = masked
    .split(/(?<=[.!?。！？]["'”’)\]」』]*)\s+/u)
    .map((x) => x.replaceAll(M, '.').trim())
    .filter(Boolean)
  const units: string[] = []
  let carry = ''
  for (const piece of pieces) {
    const joined = carry ? `${carry} ${piece}` : piece
    if ((joined.match(/[\p{L}\p{N}]+/gu) ?? []).length < 4) {
      carry = joined
      continue
    }
    units.push(joined)
    carry = ''
  }
  if (carry) {
    if (units.length) units[units.length - 1] = `${units[units.length - 1]} ${carry}`
    else units.push(carry)
  }
  return units
}

type Route = 'primary' | 'secondary' | 'degraded'

/**
 * Quality: whole paragraph first. A draft that trips a content-drop guard
 * (EN sentence drop, KO merge drop / proviso, lost [***]) is never shipped as
 * clean — the hosted ladder rejects it via looksLikeCriticalFailure, and the
 * local engine has no second model, so it re-does the paragraph sentence by
 * sentence with the same dualdraft-mt (reported as the `secondary` route).
 * If that re-pass also trips a guard (or a unit fails), the better-aligned
 * draft is returned and counted as floor with degraded=true, so the client
 * and the regression gate see it. Fast mode is unchanged.
 */
async function ollamaTranslate(
  text: string,
  source: MtLang,
  target: MtLang,
  mode: MtMode,
): Promise<{ text: string; route: Route }> {
  const whole = await ollamaChat(text, source, target, mode)
  if (mode === 'fast' || !looksLikeContentDrop(whole, text, source, target)) return { text: whole, route: 'primary' }
  const units = sentenceUnits(text)
  if (units.length < 2) return { text: whole, route: 'degraded' }
  let pieces: string[]
  try {
    pieces = []
    for (const unit of units) pieces.push(await ollamaChat(unit, source, target, mode))
  } catch {
    console.error(`[dualdraft-local] content-drop re-pass failed on a unit (${units.length} units); degraded`)
    return { text: whole, route: 'degraded' }
  }
  const joined = pieces.join(' ')
  const clean = !looksLikeContentDrop(joined, text, source, target)
  console.error(`[dualdraft-local] content-drop guard tripped; sentence re-pass (${units.length} units) ${clean ? 'clean' : 'still flagged; degraded'}`)
  return { text: joined, route: clean ? 'secondary' : 'degraded' }
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS)
    res.end()
    return
  }

  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`)
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    json(res, 200, {
      ok: true,
      engine: 'local',
      model: OLLAMA_MODEL,
      ollama: OLLAMA_URL,
      note: 'Local mode never falls back to cloud.',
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
  } catch {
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
    const translations: string[] = []
    let primary = 0
    let secondary = 0
    let floor = 0
    let failed = 0
    for (const text of texts) {
      if (!text.trim()) {
        translations.push(text)
        continue
      }
      try {
        const r = await ollamaTranslate(text, source, target, mode)
        translations.push(r.text)
        if (r.route === 'primary') primary++
        else if (r.route === 'secondary') secondary++
        else floor++
      } catch {
        // Isolate one bad/slow paragraph. A 502 here used to discard the rest
        // of the batch and abort the whole document (same retry-loop death as
        // hosted engine_unavailable).
        translations.push(text)
        floor++
        failed++
      }
    }
    const work = translations.filter((_, i) => texts[i]?.trim()).length
    if (work > 0 && failed === work) {
      json(res, 502, {
        error: {
          code: 'local_engine_unavailable',
          message:
            'Local Ollama engine is unavailable. Start Ollama and `npm run engine:local`. Local mode never falls back to cloud.',
        },
      })
      return
    }
    json(res, 200, {
      translations,
      engine: 'local',
      quality: {
        primaryModel: OLLAMA_MODEL,
        secondaryModel: OLLAMA_MODEL,
        routes: { primary, secondary, floor },
        degraded: floor > 0,
        ...(mode === 'fast' ? {} : { review: meaningFlipReview(texts, translations, source, target) }),
      },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    json(res, 502, {
      error: {
        code: 'local_engine_unavailable',
        message:
          'Local Ollama engine is unavailable. Start Ollama and `npm run engine:local`. Local mode never falls back to cloud.',
        detail: msg.slice(0, 240),
      },
    })
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.error(`[dualdraft-local] http://127.0.0.1:${PORT}/api/translate model=${OLLAMA_MODEL}`)
  console.error('[dualdraft-local] never falls back to Workers AI / Groq / DeepL')
})

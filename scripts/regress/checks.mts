/**
 * Pure checker logic for the fixed DualDraft regression set (no network).
 *
 * Used by the live runner (scripts/regress/run.mts) and by the offline
 * self-test (scripts/regress-contract.test.mts), so CI exercises exactly the
 * code that judges a live run.
 *
 * Checks, per row:
 *   1. returned   — the row came back: no HTTP/network error, no missing or
 *                   empty translation for a non-empty source.
 *   2. identical  — EN→KO only: the output is not identical to the English
 *                   source after normalize() (NFC, trim, collapse whitespace).
 *                   A row may be identical only if the fixture marks it with
 *                   `identicalAllowed: "<reason>"` (no blanket skips).
 *   3. sentences  — no dropped sentence after stripping inline clause
 *                   headings; KO→EN allows verified merges (see sentencesPass).
 *   4. engine     — no emergency-model / fallback flag in the /api/translate
 *                   response for the request that carried the row. The
 *                   response exposes (functions/api/translate.ts):
 *                     fallback: { from, reason }      fallback engine served it
 *                     quality.routes.floor > 0        m2m100 emergency floor
 *                                                     (local engine: source
 *                                                     passthrough on failure)
 *                     quality.degraded === true       same, as a boolean
 *                     routes total < texts sent       ladder returned nothing
 *                                                     and the source was passed
 *                                                     through silently
 *                   A 200 without `quality` is flagged (cannot prove clean).
 *                   Recorded rows carry no response metadata, so check 4 is
 *                   "not evaluated" offline; it is never assumed to pass.
 */
import { LEADING_STRUCTURAL_MARKER } from '../../src/markers.ts'

export type Lang = 'en' | 'kr' | 'ru' | 'jp'
export type CheckName = 'returned' | 'identical' | 'sentences' | 'engine'
export const CHECKS: readonly CheckName[] = ['returned', 'identical', 'sentences', 'engine']
export const CHECK_LABEL: Record<CheckName, string> = {
  returned: '1 every row returned',
  identical: '2 no output identical to EN source (EN→KO)',
  sentences: '3 no dropped sentence (out >= src)',
  engine: '4 no emergency-model / fallback flag',
}

export interface FixtureRow {
  id: number
  source: string
  /** Output of the 2026-10-03 public run for this row (offline input). */
  recorded: string
  /** Output of the 2026-10-05 public regress run (judge inputs), when curated. */
  recordedPublic2026_10_05?: string
  /** 2026-10-04 local dualdraft-mt fill, present on the known-fail rows only. */
  localFill2026_10_04?: string
  /** Reason this row may legitimately come back identical to its source. */
  identicalAllowed?: string
  /**
   * Judge class for the 2026-10-05 public draft on this row (sentence check).
   * real_drop / identical → must FAIL offline; splitter_noise → must PASS.
   */
  judgeClass?: 'real_drop' | 'identical' | 'splitter_noise'
}

export interface Fixture {
  fixtureId: string
  direction: string
  source: Lang
  target: Lang
  knownFailures: Array<{ id: number; check: CheckName; note: string }>
  rows: FixtureRow[]
}

export interface EngineQuality {
  primaryModel?: string
  secondaryModel?: string
  routes?: { primary?: number; secondary?: number; floor?: number }
  degraded?: boolean
}

/** What the response for the row's request exposed. */
export interface ResponseMeta {
  engine?: string
  fallback?: { from?: string; reason?: string } | null
  quality?: EngineQuality | null
  /** Non-empty texts in the request that carried this row. */
  textsSent: number
  /** Row ids that rode in the same request (flags are per request). */
  requestRows?: number[]
}

export interface RowObservation {
  id: number
  /** Translation as the app would display it (marker re-attached), or null. */
  output: string | null
  error?: string
  /** undefined = not recorded (offline); 'passthrough' = app sends no request. */
  meta?: ResponseMeta | 'passthrough'
}

export type CheckStatus = 'pass' | 'fail' | 'n/a' | 'not_evaluated'

export interface RowResult {
  id: number
  checks: Record<CheckName, { status: CheckStatus; detail?: string }>
}

export interface CheckSummary {
  status: 'PASS' | 'FAIL' | 'INCOMPLETE' | 'N/A' | 'NOT EVALUATED'
  failingIds: number[]
  evaluated: number
  notEvaluated: number
}

export interface Report {
  fixtureId: string
  direction: string
  rows: RowResult[]
  summary: Record<CheckName, CheckSummary>
  allowedIdentical: Array<{ id: number; reason: string }>
  verdict: 'PASS' | 'FAIL'
}

/** Normalization for the identical check: Unicode NFC, trim, collapse runs of
 * whitespace to one space. Nothing else (case and punctuation are kept). */
export function normalize(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim()
}

const ABBREVIATIONS = [
  'Inc', 'Ltd', 'Co', 'Corp', 'No', 'Nos', 'St', 'Rd', 'Ave', 'Blvd', 'Mr', 'Mrs', 'Ms', 'Dr',
  'Jr', 'Sr', 'vs', 'etc', 'approx', 'Art', 'Sec', 'Sect', 'Fig', 'cf',
]
const MASK = '\uE000'

/**
 * Sentence splitter (Korean-aware), stated so results are reproducible:
 *   a. normalize(); strip one leading outline marker with the app's own
 *      LEADING_STRUCTURAL_MARKER ("1.12.", "6.3.2.1.", "제1조", "가.") and a
 *      leading table-cell bar "|".
 *   b. mask periods that do not end a sentence: digit.digit (decimals, clause
 *      refs like 6.3.2), dotted acronyms (U.S., e.g., i.e.), the abbreviations
 *      above, single-letter initials before a space (Philip P. Moussally,
 *      "(i. e." as a broken round-trip of i.e.), and
 *      ellipses (... / …).
 *   c. split after a terminator . ! ? 。 ！ ？ (plus any closing quote or
 *      bracket ” ’ " ' ) ] 」 』) when followed by whitespace or end of text.
 *      Korean declaratives end in "다." / "요." etc. and split on the same
 *      rule; no space is needed before Hangul in practice but "다.본" (no
 *      space) is also split.
 *   d. count pieces containing at least one letter or digit (so "[***]." or a
 *      stray "." is not a sentence).
 * Korean sentences without any terminal punctuation are counted as one
 * sentence with what follows; that is a known limit of punctuation splitting.
 */
export function splitSentences(text: string): string[] {
  let t = normalize(text)
  const m = t.match(LEADING_STRUCTURAL_MARKER)
  if (m) t = t.slice(m[0].length).trim()
  t = t.replace(/^\|\s*/u, '')
  t = t.replace(/\.{2,}|…/gu, (s) => MASK.repeat(s.length))
  t = t.replace(/(\d)\.(?=\d)/gu, `$1${MASK}`)
  t = t.replace(/\b(?:[A-Za-z]\.){2,}/gu, (s) => s.replace(/\./g, MASK))
  const abbr = new RegExp(`\\b(${ABBREVIATIONS.join('|')})\\.`, 'gu')
  t = t.replace(abbr, `$1${MASK}`)
  t = t.replace(/(^|[\s(])([A-Za-z])\.(?=\s)/gu, `$1$2${MASK}`)
  const pieces = t
    .split(/(?<=[.!?。！？]["'”’)\]」』]*)(?:\s+|(?=[가-힣]))/u)
    .map((s) => s.replaceAll(MASK, '.').trim())
  return pieces.filter((s) => /[\p{L}\p{N}]/u.test(s))
}

export function countSentences(text: string): number {
  return splitSentences(text).length
}

/** Short Title-Case / Korean noun-phrase clause heading ("Term .", "해결."). */
export function isInlineHeading(s: string): boolean {
  const t = normalize(s)
  if (!/[.。]$/u.test(t)) return false
  const body = t.replace(/[.。]+$/u, '').trim()
  if (!body) return false
  if (/^\(?[ivxlcdmIVXLCDM0-9]{1,4}\)?$/u.test(body)) return false
  const words = body.split(/\s+/).filter(Boolean)
  const hangul = (body.match(/[가-힣]/g) ?? []).length
  const latin = (body.match(/[A-Za-z]/g) ?? []).length
  const bare = body.replace(/\s+/g, '')
  // Full clauses (any script mix) are never headings.
  if (hangul > 0 && /(?:습니다|ㅂ니다|입니다|합니다|한다|된다|이다|였다|했다|세요|까요|구나|는데)$/u.test(bare)) {
    return false
  }
  if (hangul >= bare.length * 0.7) {
    // Source-side Korean headings are noun phrases (no polite/declarative endings).
    if (/(?:습니다|ㅂ니다|입니다|한다|된다|이다|였다|했다|세요|까요|구나|는데)$/u.test(bare)) return false
    if (/(?:다|요|까)$/u.test(bare) && bare.length > 6) return false
    return bare.length <= 20 && words.length <= 5
  }
  if (latin > 0 && hangul === 0) {
    if (body.length > 60 || words.length > 8) return false
    const connectors = new Set(['by', 'of', 'and', 'for', 'the', 'a', 'an', 'or', 'to', 'in', 'on', 'with'])
    return words.every((w) => /^[A-Z0-9(]/.test(w) || connectors.has(w.toLowerCase()) || /-/u.test(w))
  }
  if (body.length <= 40 && words.length <= 6) {
    const connectors = new Set(['by', 'of', 'and', 'for', 'the', 'a', 'an', 'or', 'to', 'in', 'on', 'with'])
    return words.every((w) => /^[A-Z0-9(가-힣]/.test(w) || connectors.has(w.toLowerCase()))
  }
  return false
}

/** Draft companion to a source heading (may be a short polite title translation).
 * Kept narrow so a real body sentence is never stripped as a "heading". */
export function isDraftHeadingCompanion(s: string): boolean {
  if (isInlineHeading(s)) return true
  const t = normalize(s)
  if (!/[.。!?！？]$/u.test(t)) return false
  const body = t.replace(/[.。!?！？]+$/u, '').trim()
  if (body.length === 0 || body.length > 45) return false
  if (/[,，;；]/.test(body)) return false
  const hangul = (body.match(/[가-힣]/g) ?? []).length
  if (hangul >= body.replace(/\s/g, '').length * 0.5) {
    // Typical EN heading calque: "…에 의해 수행되었습니다."
    if (/에\s*의해/.test(body) && body.length <= 40) return true
    // Very short noun-ish label without topic/object particles.
    if (body.length <= 18 && !/[은는을를]/.test(body)) return true
    return false
  }
  // Latin: short Title-Case / no comma already checked.
  const words = body.split(/\s+/).filter(Boolean)
  if (words.length <= 8 && words.every((w) => /^[A-Z0-9(]/.test(w) || /^(?:by|of|and|for|the|a|an|or|to|in|on|with)$/i.test(w))) {
    return true
  }
  return false
}

/**
 * Drop a leading inline heading from the source. When the draft kept a separate
 * heading sentence, drop that companion too; when the draft absorbed the
 * heading into the body, leave the draft sentences alone (never erase the only
 * body sentence).
 */
export function bodySentencesPair(source: string, output: string): { src: string[]; out: string[] } {
  const srcAll = splitSentences(source)
  const outAll = splitSentences(output)
  if (srcAll.length >= 2 && isInlineHeading(srcAll[0]!)) {
    const src = srcAll.slice(1)
    if (outAll.length >= 2 && isDraftHeadingCompanion(outAll[0]!)) return { src, out: outAll.slice(1) }
    return { src, out: outAll }
  }
  return { src: srcAll, out: outAll }
}

/** Translation-invariant anchors: redaction markers, 3+ digit runs, (i)/(a)/…. */
export function strongAnchors(s: string): string[] {
  const t = normalize(s)
  const out = new Set<string>()
  for (const _ of t.matchAll(/\[?\*{3}\]?/g)) out.add('***')
  for (const m of t.matchAll(/\d{3,}(?:[.,]\d+)*/g)) out.add(m[0]!.replace(/,/g, ''))
  for (const m of t.matchAll(/\(([ivxIVX]+|[a-zA-Z]|[IVX]{1,4}|\d+)\)/g)) out.add(`(${m[1]!.toLowerCase()})`)
  return [...out]
}

const PROVISO_START =
  /^(?:다만|단\s*,|단\.|명확히|즉\s*,|단서|provided\s+that|provided,|except\s+that|clearly\s+stated)/iu

/** Source obligation → draft evidence. Fail under a count deficit only when the
 * source has the obligation and the draft lacks the paired evidence. */
const MUST_RETAIN_PAIRS: Array<[RegExp, RegExp]> = [
  [/전자적\s*(?:전달|배송|교부)|electronic\s+deliver/iu, /electronic/iu],
  [/서면\s*동의|동의를\s*거부|written\s+consent/iu, /written\s+consent|not\s+unreasonably\s+withheld|consent[^.]*withheld/iu],
  [/포함하지\s*않|does\s+not\s+include/iu, /does\s+not\s+include|do\s+not\s+include|shall\s+not\s+include|exclud(?:e|es|ed|ing)/iu],
  [/하위\s*계약|subcontract/iu, /subcontract/iu],
  [/제\s*3\s*자|third[- ]part/iu, /third[- ]part/iu],
]

/**
 * Sentence-retention check (no blanket count tolerance):
 *   1. Strip a leading inline clause heading from the source (and its draft
 *      companion when the draft kept it as its own sentence).
 *   2. If body out_count >= body src_count → pass.
 *   3. EN (and other non-KO) sources: a remaining count deficit is a FAIL.
 *      Judged EN→KO noise was heading absorption only; real EN→KO drops keep
 *      the deficit after heading strip.
 *   4. KO sources (KO→EN merges are common): a deficit alone is not a FAIL.
 *      FAIL only with positive evidence — missing strong exclusive anchors
 *      (redaction markers, 3+ digit runs, parentheticals), a leading proviso (다만/명확히/…), or a must-retain
 *      obligation whose draft evidence is absent. Legitimate merges (row 2,
 *      23, 97) therefore pass; real drops (27, 32, 94, 120, 158) still fail.
 */
export function sentencesPass(
  source: string,
  output: string,
  sourceLang: Lang,
): { pass: boolean; srcN: number; outN: number; detail?: string } {
  const { src, out } = bodySentencesPair(source, output)
  if (out.length >= src.length) return { pass: true, srcN: src.length, outN: out.length }
  if (sourceLang !== 'kr') {
    return {
      pass: false,
      srcN: src.length,
      outN: out.length,
      detail: `source ${src.length} sentences, output ${out.length}`,
    }
  }
  const outText = normalize(output)
  const fails: string[] = []
  for (let i = 0; i < src.length; i++) {
    const s = src[i]!
    const siblings = new Set<string>()
    for (let j = 0; j < src.length; j++) {
      if (j === i) continue
      for (const a of strongAnchors(src[j]!)) siblings.add(a)
    }
    const exclusive = strongAnchors(s).filter((a) => !siblings.has(a) || a === '***')
    if (exclusive.length) {
      const miss = exclusive.filter((a) => !outText.toLowerCase().includes(a.toLowerCase()))
      if (miss.length) fails.push(`#${i + 1} missing ${miss.join(',')}`)
      continue
    }
    if (PROVISO_START.test(s)) {
      fails.push(`#${i + 1} proviso dropped`)
      continue
    }
    for (const [srcRe, outRe] of MUST_RETAIN_PAIRS) {
      if (srcRe.test(s) && !outRe.test(outText)) {
        fails.push(`#${i + 1} must-retain missing in draft`)
        break
      }
    }
  }
  if (!fails.length) {
    return { pass: true, srcN: src.length, outN: out.length, detail: `merged ${src.length}->${out.length}` }
  }
  return {
    pass: false,
    srcN: src.length,
    outN: out.length,
    detail: `source ${src.length} sentences, output ${out.length}; ${fails.join('; ')}`,
  }
}

/** Engine-flag reasons for one response, [] when clean. */
export function engineFlags(meta: ResponseMeta): string[] {
  const out: string[] = []
  if (meta.fallback) out.push(`fallback=${JSON.stringify(meta.fallback)}`)
  if (meta.engine === 'groq') out.push('engine=groq (off-platform fallback hop)')
  const q = meta.quality
  if (!q || !q.routes) {
    out.push('quality metadata missing')
    return out
  }
  const floor = q.routes.floor ?? 0
  if (floor > 0) out.push(`quality.routes.floor=${floor}`)
  if (q.degraded === true) out.push('quality.degraded=true')
  const total = (q.routes.primary ?? 0) + (q.routes.secondary ?? 0) + floor
  if (total < meta.textsSent) out.push(`routes total ${total} < ${meta.textsSent} texts sent (silent passthrough)`)
  return out
}

export function checkRow(fixture: Fixture, row: FixtureRow, obs: RowObservation): RowResult {
  const checks = {} as RowResult['checks']
  const sourceEmpty = !row.source.trim()
  const returned = obs.error === undefined && obs.output !== null && (sourceEmpty || obs.output.trim() !== '')
  checks.returned = returned
    ? { status: 'pass' }
    : { status: 'fail', detail: obs.error ?? (obs.output === null ? 'missing row' : 'empty translation') }

  const output = obs.output ?? ''
  if (fixture.source !== 'en' || fixture.target !== 'kr') {
    checks.identical = { status: 'n/a' }
  } else if (!returned) {
    checks.identical = { status: 'not_evaluated', detail: 'row did not return' }
  } else if (normalize(output) === normalize(row.source)) {
    checks.identical = row.identicalAllowed
      ? { status: 'pass', detail: `identical, allowed: ${row.identicalAllowed}` }
      : { status: 'fail', detail: 'output identical to English source' }
  } else {
    checks.identical = { status: 'pass' }
  }

  if (!returned) {
    checks.sentences = { status: 'not_evaluated', detail: 'row did not return' }
  } else {
    const sent = sentencesPass(row.source, output, fixture.source)
    checks.sentences = sent.pass
      ? { status: 'pass', detail: sent.detail }
      : { status: 'fail', detail: sent.detail ?? `source ${sent.srcN} sentences, output ${sent.outN}` }
  }

  if (obs.meta === undefined) {
    checks.engine = { status: 'not_evaluated', detail: 'no response metadata recorded' }
  } else if (obs.meta === 'passthrough') {
    checks.engine = { status: 'n/a', detail: 'app sends no request for this row' }
  } else if (!returned && obs.meta.textsSent === 0) {
    checks.engine = { status: 'not_evaluated', detail: 'no response' }
  } else {
    const flags = engineFlags(obs.meta)
    const rows = obs.meta.requestRows && obs.meta.requestRows.length > 1 ? ` [request rows ${obs.meta.requestRows.join(',')}]` : ''
    checks.engine = flags.length ? { status: 'fail', detail: flags.join('; ') + rows } : { status: 'pass' }
  }
  return { id: row.id, checks }
}

export function buildReport(fixture: Fixture, observations: Map<number, RowObservation>): Report {
  const rows = fixture.rows.map((row) =>
    checkRow(fixture, row, observations.get(row.id) ?? { id: row.id, output: null, error: 'row missing from run' }),
  )
  const summary = {} as Report['summary']
  for (const name of CHECKS) {
    const failingIds = rows.filter((r) => r.checks[name].status === 'fail').map((r) => r.id)
    const evaluated = rows.filter((r) => ['pass', 'fail'].includes(r.checks[name].status)).length
    const notEvaluated = rows.filter((r) => r.checks[name].status === 'not_evaluated').length
    const status: CheckSummary['status'] = failingIds.length
      ? 'FAIL'
      : evaluated === 0
        ? notEvaluated > 0
          ? 'NOT EVALUATED'
          : 'N/A'
        : notEvaluated > 0
          ? 'INCOMPLETE'
          : 'PASS'
    summary[name] = { status, failingIds, evaluated, notEvaluated }
  }
  const allowedIdentical = rows
    .filter((r) => r.checks.identical.detail?.startsWith('identical, allowed'))
    .map((r) => ({ id: r.id, reason: fixture.rows.find((x) => x.id === r.id)!.identicalAllowed! }))
  // PASS only when every check is PASS (or N/A for this direction). FAIL,
  // INCOMPLETE and NOT EVALUATED all keep the verdict at FAIL.
  const verdict = CHECKS.every((c) => summary[c].status === 'PASS' || summary[c].status === 'N/A') ? 'PASS' : 'FAIL'
  return { fixtureId: fixture.fixtureId, direction: fixture.direction, rows, summary, allowedIdentical, verdict }
}

/** "1,2,3,5" -> "1-3, 5" for readable failing-row lists. */
export function formatIds(ids: number[]): string {
  const out: string[] = []
  for (let i = 0; i < ids.length; i++) {
    let j = i
    while (j + 1 < ids.length && ids[j + 1] === ids[j] + 1) j++
    out.push(j - i >= 2 ? `${ids[i]}-${ids[j]}` : ids.slice(i, j + 1).join(', '))
    i = j
  }
  return out.join(', ')
}

export function formatReport(report: Report, label: string): string {
  const lines = [`-- ${label} (${report.rows.length} rows) --`]
  for (const name of CHECKS) {
    const s = report.summary[name]
    const ids = s.failingIds.length ? ` failing rows: ${formatIds(s.failingIds)}` : ''
    const ne = s.notEvaluated ? ` (${s.notEvaluated} rows not evaluated)` : ''
    lines.push(`  [${s.status}] ${CHECK_LABEL[name]}${ids}${ne}`)
  }
  // One line per failing row and check; rows sharing the exact same detail
  // (e.g. every row of an unreachable endpoint) are grouped onto one line.
  const groups = new Map<string, number[]>()
  for (const name of CHECKS) {
    for (const r of report.rows) {
      const c = r.checks[name]
      if (c.status !== 'fail') continue
      const key = `${name}: ${c.detail ?? ''}`
      groups.set(key, [...(groups.get(key) ?? []), r.id])
    }
  }
  for (const [key, ids] of groups) {
    lines.push(`    ${ids.length === 1 ? 'row' : 'rows'} ${formatIds(ids)} ${key}`)
  }
  if (report.allowedIdentical.length) {
    lines.push(`  identical-but-allowed rows: ${report.allowedIdentical.map((a) => a.id).join(', ')}`)
  }
  lines.push(`  direction verdict: ${report.verdict}`)
  return lines.join('\n')
}

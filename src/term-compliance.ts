/**
 * Glossary (locked-term) compliance for a source/target segment pair.
 *
 * Ported from TransLens packages/engine/src/term-compliance.ts (Apache-2.0)
 * @6797eaa. Licensed under the Apache License, Version 2.0; the full text is
 * in LICENSES/Apache-2.0.txt (also http://www.apache.org/licenses/LICENSE-2.0).
 * Changes from the original:
 * matching returns character spans so findings can point at a location, and
 * term detection covers DualDraft's four languages (Korean, English, Russian,
 * Japanese) instead of Korean and English only.
 *
 * A locked term is "applicable" when its source phrase appears in the source
 * text; "applied" when its required target rendering appears in the output;
 * "missing" when applicable but absent. A "violation" is an applicable term
 * whose output contains a forbidden rendering (`avoid`): presence of the right
 * rendering is not enough, a known-wrong rendering must also be caught.
 *
 * Source matching is whole-token (letter/number boundaries) and tolerant of an
 * Oxford comma / whitespace variation, so "right, title and interest" matches a
 * source written "right, title, and interest". A hyphen between words matches a
 * space and vice versa ("force-majeure" / "force majeure"). When two terms
 * overlap in the source, the longer occurrence wins ("force majeure" over
 * "majeure").
 */

export type LockedTerm = {
  source: string
  target: string
  note?: string
  /** Known-wrong renderings to forbid in the output (false friends, etc.). */
  avoid?: string[]
}

/** A half-open character range [start, end) in the text that was searched. */
export type TermSpan = { start: number; end: number }

const HANGUL = /[가-힣]/u
const KANA_OR_HAN = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u
const CYRILLIC = /\p{Script=Cyrillic}/u

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Drop an Oxford comma before and/or and collapse whitespace, so list-variant
 *  phrasings of the same term match. */
function normalizeForMatch(s: string): string {
  return (s ?? '')
    .replace(/,\s*(and|or)\b/gi, ' $1')
    .replace(/(?<=\p{L})\s*[-\u2010-\u2013]\s*(?=\p{L})/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Between two words of a phrase: whitespace or a hyphen or dash (hyphen-minus,
 *  U+2010 hyphen, U+2011 non-breaking hyphen, U+2012 figure dash, U+2013 en dash). */
const WORD_GAP = '(?:\\s*[-\\u2010-\\u2013]\\s*|\\s+)'
const LETTER_HYPHEN = /(?<=\p{L})[-\u2010-\u2013](?=\p{L})/gu

/**
 * Normalized spellings of a phrase: itself, plus the closed-up form when it
 * hyphenates two letters, so a glossary "e-mail" also finds "email".
 */
function spellings(phrase: string): string[] {
  const out = [normalizeForMatch(phrase)]
  if (new RegExp(LETTER_HYPHEN.source, 'u').test(phrase ?? '')) {
    const joined = normalizeForMatch((phrase ?? '').replace(LETTER_HYPHEN, ''))
    if (joined && !out.includes(joined)) out.push(joined)
  }
  return out.filter(Boolean)
}

/** One regex body matching any spelling. */
function spellingsBody(phrase: string, body: (normalized: string) => string): string {
  const all = spellings(phrase)
  return all.length === 1 ? body(all[0]) : `(?:${all.map(body).join('|')})`
}

/**
 * Regex body for a normalized phrase that matches it in RAW text: whitespace
 * runs, hyphens and an optional Oxford comma are tolerated in place, so the match
 * offsets are offsets into the original string (the original matched against
 * a normalized copy, which loses positions).
 */
function phraseBody(normalized: string, word: (w: string, last: boolean) => string = escapeRegExp): string {
  const words = normalized.split(' ')
  return words
    .map((w, i) => {
      const body = word(w, i === words.length - 1)
      return i > 0 && /^(and|or)$/i.test(w) ? `,?\\s+${body}` : (i > 0 ? WORD_GAP : '') + body
    })
    .join('')
}

function firstMatch(text: string, re: RegExp): TermSpan | null {
  const m = re.exec(text)
  return m ? { start: m.index, end: m.index + m[0].length } : null
}

const BOUNDED = (body: string, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, flags)

function sourceRegExp(source: string, flags: string): RegExp | null {
  const s = normalizeForMatch(source)
  if (!s) return null
  if (HANGUL.test(s) || KANA_OR_HAN.test(s)) return new RegExp(spellingsBody(source, (n) => phraseBody(n)), flags.replace('i', ''))
  // Russian source terms inflect in running text just like target renderings.
  if (CYRILLIC.test(s)) return BOUNDED(spellingsBody(source, (n) => phraseBody(n, russianWordIn(source))), flags)
  return BOUNDED(spellingsBody(source, (n) => phraseBody(n)), flags)
}

/** Every occurrence of a glossary source phrase in the source text. */
export function findAllSource(text: string, source: string): TermSpan[] {
  const re = sourceRegExp(source, 'giu')
  if (!re) return []
  return [...(text ?? '').matchAll(re)].filter((m) => m[0]).map((m) => ({ start: m.index, end: m.index + m[0].length }))
}

/**
 * Where a glossary source phrase occurs in the source text, or null.
 * Latin and Cyrillic: whole-token, so "any" does NOT match comp·any·
 * (Cyrillic also accepts case endings, see RU_ENDING below).
 * Korean and Japanese have no word spacing to anchor on (particles attach in
 * Korean, Japanese is unspaced), so a substring match is the convention.
 */
export function findSource(text: string, source: string): TermSpan | null {
  const re = sourceRegExp(source, 'iu')
  return re ? firstMatch(text ?? '', re) : null
}

/**
 * Source occurrences per term after overlapping terms are resolved: an
 * occurrence lying inside a longer occurrence of another term is dropped, so
 * "majeure" does not apply where the text says "force majeure", and of two
 * occurrences that cross, the later-starting one is dropped. A term with no
 * occurrence left does not apply.
 */
function sourceOccurrences(text: string, terms: readonly LockedTerm[]): TermSpan[][] {
  const all = terms.map((t) => findAllSource(text, (t?.source ?? '').trim()))
  const len = (sp: TermSpan) => sp.end - sp.start
  return all.map((spans, i) =>
    spans.filter((o) =>
      !all.some((other, j) =>
        j !== i &&
        normalizeForMatch(terms[j]?.source ?? '').toLowerCase() !== normalizeForMatch(terms[i]?.source ?? '').toLowerCase() &&
        other.some(
          (p) =>
            (p.start <= o.start && o.end <= p.end && len(p) > len(o)) ||
            // Crossing terms ("service level" / "level agreement" over
            // "service level agreement"): the one that starts first wins.
            (p.start < o.start && o.start < p.end && p.end < o.end),
        ),
      ),
    ),
  )
}

export function sourceOccurs(text: string, source: string): boolean {
  return findSource(text, source) !== null
}

/** Korean nominal particles/endings that may attach to a locked term in the
 *  output. Closed list: extend it if a legitimate ending is missed. */
const KO_PARTICLE =
  /^(은|는|이|가|을|를|에서|에게|에|의|로서|로써|으로서|으로써|으로|로|와|과|도|만|까지|부터|보다|처럼|마다|조차|마저|밖에|이나|나|이라도|라도|이라고|라고|이며|며|이고|고)/u

/**
 * Russian case endings that may replace a word's final vowel / soft sign or
 * follow a consonant stem ("договор" → "договора", "сторона" → "стороны",
 * "коммерческая тайна" → "коммерческой тайны"). Closed list, same spirit as
 * KO_PARTICLE: a heuristic, not a morphological analyzer.
 */
const RU_ENDING =
  '(?:ами|ями|ого|его|ому|ему|ыми|ими|ой|ей|ою|ею|ам|ям|ах|ях|ом|ем|ов|ев|ий|ый|ая|яя|ое|ее|ую|юю|ые|ие|ых|их|ым|им|а|я|о|е|у|ю|ы|и|ь|й)?'
const RU_STEM_TAIL = /[аяоеёуюыиьй]+$/iu
/** Nouns in -ия/-ие/-ий keep the и in every case ("информация" →
 *  "информации", "информацию", "информацией"; "уведомление" → "уведомлением"). */
const RU_I_NOUN = /и[яеий]$/iu
/** Adjective made from a noun with -н- ("форс-мажор" → "форс-мажорных обстоятельств"). */
const RU_ADJ_N = '(?:н(?:ый|ая|ое|ые|ого|ой|ому|ым|ом|ую|ых|ыми|ою))?'

/** Russian word pattern with case endings. Hyphenated phrases reach here one
 *  part at a time ("форс-мажор" → "форс", "мажор"), so each part inflects.
 *  `adjective` lets a consonant-final word also take the -н- adjective form. */
function russianWord(w: string, adjective = false): string {
  if (!CYRILLIC.test(w) || !/^\p{L}+$/u.test(w)) return escapeRegExp(w)
  const stem = w.replace(RU_STEM_TAIL, '') || w
  const forms = [escapeRegExp(stem) + RU_ENDING]
  if (RU_I_NOUN.test(w)) forms.push(escapeRegExp(w.slice(0, -1)) + RU_ENDING)
  if (adjective && stem === w) forms.push(escapeRegExp(w) + RU_ADJ_N)
  return forms.length === 1 ? forms[0] : `(?:${forms.join('|')})`
}

/** Word builder for one phrase: only the last part of a hyphenated term
 *  ("форс-мажор") may turn into an adjective. */
function russianWordIn(phrase: string): (w: string, last: boolean) => string {
  const hyphenated = /(?<=\p{L})[-\u2010-\u2013](?=\p{L})/u.test(phrase ?? '')
  return (w, last) => russianWord(w, hyphenated && last)
}

/**
 * Where a required/forbidden rendering occurs in the output, or null.
 * Latin: whole-word (locked "law" is not satisfied by "lawful").
 * Korean: substring gated by a particle/ending suffix, so locked "법" matches
 * "법을 / 법은 / 법." but not a different compound such as "법인".
 * Russian: whole-word with a closed list of case endings per word.
 * Japanese: substring (unspaced script, no reliable boundary).
 */
export function findRendered(text: string, phrase: string): TermSpan | null {
  const s = normalizeForMatch(phrase)
  if (!s) return null
  const t = text ?? ''
  if (HANGUL.test(s)) {
    const re = new RegExp(spellingsBody(phrase, (n) => phraseBody(n)), 'gu')
    for (let m = re.exec(t); m; m = re.exec(t)) {
      const after = t.slice(m.index + m[0].length)
      const next = after[0]
      if (!next || !HANGUL.test(next) || KO_PARTICLE.test(after)) {
        return { start: m.index, end: m.index + m[0].length }
      }
      re.lastIndex = m.index + 1
    }
    return null
  }
  if (KANA_OR_HAN.test(s)) return firstMatch(t, new RegExp(spellingsBody(phrase, (n) => phraseBody(n)), 'u'))
  if (CYRILLIC.test(s)) return firstMatch(t, BOUNDED(spellingsBody(phrase, (n) => phraseBody(n, russianWordIn(phrase)))))
  return firstMatch(t, BOUNDED(spellingsBody(phrase, (n) => phraseBody(n))))
}

export function renderedOccurs(text: string, phrase: string): boolean {
  return findRendered(text, phrase) !== null
}

/** Terms whose source phrase occurs in the source text (deduped). */
export function applicableTerms(sourceText: string, terms: LockedTerm[]): LockedTerm[] {
  const seen = new Set<string>()
  const out: LockedTerm[] = []
  const occurrences = sourceOccurrences(sourceText, terms ?? [])
  for (const [i, t] of (terms ?? []).entries()) {
    const source = (t?.source ?? '').trim()
    const target = (t?.target ?? '').trim()
    const hasAvoid = !!(t?.avoid && t.avoid.length > 0)
    if (!source || (!target && !hasAvoid)) continue // need a target OR a forbidden list
    const key = `${source.toLowerCase()} ${target.toLowerCase()}`
    if (seen.has(key)) continue
    if (occurrences[i].length === 0) continue
    seen.add(key)
    out.push(t)
  }
  return out
}

export type TermViolation = { source: string; target: string; found: string; at: TermSpan; sourceAt: TermSpan }
export type TermMissing = { term: LockedTerm; sourceAt: TermSpan }

export type TermComplianceResult = {
  /** Locked terms whose source phrase occurs in the source text. */
  applicable: LockedTerm[]
  /** Applicable terms whose required rendering is present in the output. */
  applied: LockedTerm[]
  /** Applicable terms whose required rendering is missing from the output. */
  missing: LockedTerm[]
  /** Same as `missing`, with where the source phrase sits. */
  missingAt: TermMissing[]
  /** Applicable terms whose output contains a forbidden (`avoid`) rendering. */
  violations: TermViolation[]
}

export function checkTermCompliance(
  sourceText: string,
  outputText: string,
  terms: LockedTerm[],
): TermComplianceResult {
  const rawOut = outputText ?? ''
  const applicable: LockedTerm[] = []
  const applied: LockedTerm[] = []
  const missing: LockedTerm[] = []
  const missingAt: TermMissing[] = []
  const violations: TermViolation[] = []

  const seen = new Set<string>()
  const occurrences = sourceOccurrences(sourceText, terms ?? [])
  for (const [i, t] of (terms ?? []).entries()) {
    const source = (t?.source ?? '').trim()
    const target = (t?.target ?? '').trim()
    const hasAvoid = !!(t?.avoid && t.avoid.length > 0)
    if (!source || (!target && !hasAvoid)) continue
    const key = `${source.toLowerCase()} ${target.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)

    const sourceAt = occurrences[i][0]
    if (!sourceAt) continue // not applicable here
    applicable.push(t)
    if (target) {
      if (renderedOccurs(rawOut, target)) applied.push(t)
      else {
        missing.push(t)
        missingAt.push({ term: t, sourceAt })
      }
    }
    for (const bad of t.avoid ?? []) {
      const b = (bad ?? '').trim()
      const at = b ? findRendered(rawOut, b) : null
      if (at) violations.push({ source, target, found: b, at, sourceAt })
    }
  }

  return { applicable, applied, missing, missingAt, violations }
}

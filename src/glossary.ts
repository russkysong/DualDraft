import type { Lang } from './langs'

/**
 * Defined-term glossary for one document (browser session only; never stored).
 *
 * A defined term is a quoted source phrase (“Order Form”, «Заказчик», 「秘密情報」)
 * used in at least MIN_UNITS units, or in MIN_DEFINED_UNITS when the document
 * defines it in parentheses: (the “MOU”), (hereinafter “Newco”), (이하 “갑”). Its rendering is read from the translation
 * of a unit that quotes it: when source and translation hold the same number of
 * quoted phrases, the k-th quote maps to the k-th quote. The first rendering
 * found wins and is sent with later requests whose texts use the term.
 */
export interface GlossaryEntry { source: string; target: string }

export const MAX_GLOSSARY_ENTRIES = 20
export const MAX_GLOSSARY_CHARS = 80
const MIN_UNITS = 3
const MIN_DEFINED_UNITS = 2
/** A quote inside parentheses with at most a few words around it. */
const PAREN_DEFINITION = /[(（][^()（）\n]{0,40}?[“"«「『]([^“”"«»「」『』\n]{2,60})[”"»」』][^()（）\n]{0,12}[)）]/gu
const QUOTED = /[“"«「『]([^“”"«»「」『』\n]{2,60})[”"»」』]/gu

function quoted(text: string): string[] {
  return [...text.matchAll(QUOTED)].map(m => m[1]!.trim())
}

/** Quoted phrases that look like defined terms and recur in the document. */
export function definedTerms(texts: string[], lang: Lang): string[] {
  const candidates = new Set<string>()
  const defined = new Set(texts.flatMap(text => [...text.matchAll(PAREN_DEFINITION)].map(m => m[1]!.trim())))
  for (const text of texts) {
    for (const term of quoted(text)) {
      // English defined terms are capitalized and short; skip quoted sentences.
      if (lang === 'en' && (!/^[A-Z]/.test(term) || term.split(/\s+/).length > 4)) continue
      if (/[.,;:!?]$/.test(term) || /^\d/.test(term) || term.length > MAX_GLOSSARY_CHARS) continue
      candidates.add(term)
    }
  }
  const uses = [...candidates].map(term => ({ term, units: texts.filter(text => text.includes(term)).length }))
  return uses.filter(u => u.units >= (defined.has(u.term) ? MIN_DEFINED_UNITS : MIN_UNITS))
    .sort((a, b) => b.units - a.units || a.term.localeCompare(b.term))
    .slice(0, MAX_GLOSSARY_ENTRIES)
    .map(u => u.term)
}

/** True when the text quotes one of the terms (a definition or a heading for it). */
export function quotesTerm(text: string, terms: readonly string[]): boolean {
  return quoted(text).some(phrase => terms.includes(phrase))
}

/** Add renderings found in one translated unit; existing entries are kept. */
export function learnRenderings(source: string, translation: string, terms: readonly string[], glossary: Map<string, string>): void {
  const from = quoted(source)
  const to = quoted(translation)
  if (!from.length || from.length !== to.length) return
  from.forEach((phrase, k) => {
    const rendering = to[k]!
    if (!terms.includes(phrase) || glossary.has(phrase)) return
    if (!rendering || rendering.length > MAX_GLOSSARY_CHARS || rendering === phrase) return
    glossary.set(phrase, rendering)
  })
}

/** Entries whose source term occurs in these texts, so most requests carry none. */
export function glossaryFor(texts: readonly string[], glossary: ReadonlyMap<string, string>): GlossaryEntry[] {
  const out: GlossaryEntry[] = []
  for (const [source, target] of glossary) {
    if (texts.some(text => text.includes(source))) out.push({ source, target })
  }
  return out.slice(0, MAX_GLOSSARY_ENTRIES)
}

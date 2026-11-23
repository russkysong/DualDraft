/**
 * Offline defined-term consistency for saved QA translations (no MT, no quota).
 *
 * Input: the `*-translations.json` that `scripts/format-qa-run.mts` writes next
 * to each DOCX: `{ pair: { source, target }, source: string[], target: string[] }`
 * with one entry per translated unit.
 *
 * A defined term is a quoted source phrase (“Order Form”, "Downtime Minutes",
 * 「秘密情報」, “기술자료”) used in at least MIN_UNITS units. Its main rendering is the
 * stemmed target word sequence most specific to those units (frequent there,
 * rare elsewhere); every other unit is "off" (a different rendering or none). Russian is matched by stem, so
 * case forms ("форма заказа", "формы заказа", "форме заказа") count as one.
 *
 * Usage: npx tsx scripts/eval/term-consistency.mts <translations.json>... [--terms]
 * Prints counts only; --terms adds the term names (document text) for the owner.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export interface SavedTranslations {
  pair: { source: string; target: string }
  source: string[]
  target: string[]
}
export interface TermResult { term: string; units: number; off: number }
export interface ConsistencyReport {
  terms: TermResult[]
  units: number
  off: number
  quoteStyles: Record<string, number>
}

const MIN_UNITS = 3
const MAX_TERMS = 40
const QUOTED = /[“"«「『]([^“”"«»「」『』\n]{2,60})[”"»」』]/gu

/** Quoted source phrases that look like defined terms. */
export function definedTerms(sources: string[], lang: string): string[] {
  const seen = new Set<string>()
  for (const text of sources) {
    for (const m of text.matchAll(QUOTED)) {
      const term = m[1]!.trim()
      // English defined terms are capitalized and short; skip quoted sentences.
      if (lang === 'en' && (!/^[A-Z]/.test(term) || term.split(/\s+/).length > 4)) continue
      if (/[.,;:]$/.test(term) || /^\d/.test(term)) continue
      seen.add(term)
    }
  }
  return [...seen]
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Units whose source uses the term as a word ("Order Form", "Order Forms"). */
function unitsWith(term: string, sources: string[], lang: string): number[] {
  const pattern = lang === 'en'
    ? new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?:s|es)?(?![\\p{L}\\p{N}])`, 'u')
    : new RegExp(escape(term), 'u')
  return sources.flatMap((text, i) => (pattern.test(text) ? [i] : []))
}

const RU_ENDINGS = ['ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ой', 'ей', 'ий', 'ый', 'ая', 'яя',
  'ое', 'ее', 'ые', 'ие', 'ую', 'юю', 'ом', 'ем', 'ам', 'ям', 'ах', 'ях', 'ов', 'ев',
  'а', 'я', 'о', 'е', 'ы', 'и', 'у', 'ю', 'ь', 'й']
const KR_PARTICLES = ['에서는', '에서', '으로', '에게', '까지', '부터', '은', '는', '이', '가', '을', '를', '의', '에', '로',
  '과', '와', '도', '만']

/** Word stems of a target text, for matching a rendering across grammatical forms. */
export function stems(text: string, lang: string): string[] {
  const words = text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []
  return words.map(word => {
    if (lang === 'ru') {
      const ending = RU_ENDINGS.find(e => word.endsWith(e) && word.length - e.length >= 3)
      return ending ? word.slice(0, -ending.length) : word
    }
    if (lang === 'kr') {
      const particle = KR_PARTICLES.find(p => word.endsWith(p) && word.length - p.length >= 2)
      return particle ? word.slice(0, -particle.length) : word
    }
    if (lang === 'en') return word.replace(/(?:es|s)$/, '')
    return word
  })
}

/** Stemmed word sequences of minWords to maxWords words in a target unit. Korean
 * keys drop the spaces, since spacing of compounds varies ("비밀 정보" = "비밀정보"). */
function grams(text: string, lang: string, minWords: number, maxWords: number): Set<string> {
  const list = stems(text, lang)
  const out = new Set<string>()
  for (let n = minWords; n <= maxWords; n++) {
    for (let i = 0; i + n <= list.length; i++) out.add(list.slice(i, i + n).join(lang === 'kr' ? '' : ' '))
  }
  return out
}

/** Quote pairs used in the targets, by style. */
export function quoteStyles(targets: string[]): Record<string, number> {
  const styles: Record<string, RegExp> = { '«»': /«[^«»\n]+»/g, '“”': /“[^“”\n]+”/g, '""': /"[^"\n]+"/g,
    '「」': /「[^「」\n]+」/g, '『』': /『[^『』\n]+』/g }
  const counts: Record<string, number> = {}
  for (const [style, pattern] of Object.entries(styles)) {
    const n = targets.reduce((sum, text) => sum + (text.match(pattern)?.length ?? 0), 0)
    if (n) counts[style] = n
  }
  return counts
}

export function termConsistency(saved: SavedTranslations): ConsistencyReport {
  const { source, target } = saved
  const sourceLang = saved.pair.source
  const targetLang = saved.pair.target
  const results: TermResult[] = []
  for (const term of definedTerms(source, sourceLang)) {
    const units = unitsWith(term, source, sourceLang)
    if (units.length < MIN_UNITS) continue
    // Japanese has no spaces to cut words on; it is not measured yet.
    if (targetLang === 'jp') continue
    // A two-word term is two words or more in Russian or English ("форма заказа"),
    // so one shared word ("форма") is not a rendering; Korean compounds may be one.
    const words = Math.min(3, term.split(/\s+/).length)
    const minWords = targetLang === 'kr' ? 1 : words
    const all = target.map(text => grams(text, targetLang, minWords, words + 1))
    const inTerm = new Map<string, number>()
    for (const i of units) for (const gram of all[i]!) inTerm.set(gram, (inTerm.get(gram) ?? 0) + 1)
    // The main rendering is the word sequence most specific to the term's units:
    // frequent there and rare elsewhere, so "в" or "this Agreement" do not win.
    let best = 0
    let bestScore = 0
    for (const [gram, count] of inTerm) {
      if (count < 2) continue
      const everywhere = all.reduce((sum, set) => sum + (set.has(gram) ? 1 : 0), 0)
      const score = count * count / everywhere
      if (score > bestScore || (score === bestScore && count > best)) { best = count; bestScore = score }
    }
    results.push({ term, units: units.length, off: units.length - best })
  }
  results.sort((a, b) => b.units - a.units || a.term.localeCompare(b.term))
  const terms = results.slice(0, MAX_TERMS)
  return {
    terms,
    units: terms.reduce((sum, t) => sum + t.units, 0),
    off: terms.reduce((sum, t) => sum + t.off, 0),
    quoteStyles: quoteStyles(target),
  }
}

export function readSaved(path: string): SavedTranslations {
  const saved = JSON.parse(readFileSync(path, 'utf8')) as SavedTranslations
  if (!Array.isArray(saved.source) || !Array.isArray(saved.target) || saved.source.length !== saved.target.length) {
    throw new Error(`${path}: source and target must be arrays of the same length`)
  }
  return saved
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const showTerms = args.includes('--terms')
  const files = args.filter(a => a !== '--terms')
  if (!files.length) {
    console.error('Usage: npx tsx scripts/eval/term-consistency.mts <translations.json>... [--terms]')
    process.exit(2)
  }
  for (const file of files) {
    const saved = readSaved(file)
    const report = termConsistency(saved)
    const inconsistent = report.terms.filter(t => t.off).length
    console.log(`${file.split('/').pop()}: ${saved.pair.source}→${saved.pair.target}, ${report.terms.length} terms in ${report.units} units, `
      + `${inconsistent} inconsistent, ${report.off} units off the main rendering, quotes ${JSON.stringify(report.quoteStyles)}`)
    if (showTerms) for (const t of report.terms) console.log(`  ${t.term}: ${t.units} units, ${t.off} off`)
  }
}

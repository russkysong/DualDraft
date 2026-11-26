import type { Lang } from './langs'

/**
 * Put a translation's double quotes in its own language's style:
 * English “…”, Russian «…», Japanese 「…」, Korean “…”.
 *
 * Only whole, balanced pairs on one line are changed. Straight quotes count
 * only when they open after a space or bracket and close before one, so inch
 * marks (5" × 7") stay as written. Korean keeps 「…」, which Korean legal text
 * uses for statute names (「민법」).
 */
const STYLE: Record<Lang, { open: string; close: string; from: readonly ('curly' | 'guillemet' | 'corner' | 'straight')[] }> = {
  en: { open: '“', close: '”', from: ['guillemet', 'corner', 'straight'] },
  kr: { open: '“', close: '”', from: ['guillemet', 'straight'] },
  ru: { open: '«', close: '»', from: ['curly', 'corner', 'straight'] },
  jp: { open: '「', close: '」', from: ['curly', 'guillemet', 'straight'] },
}

const INNER = '[^“”«»「」"\\n]{1,200}?'
const PATTERNS = {
  curly: new RegExp(`“(${INNER})”`, 'gu'),
  guillemet: new RegExp(`«(${INNER})»`, 'gu'),
  corner: new RegExp(`「(${INNER})」`, 'gu'),
  straight: new RegExp(`(?<=^|[\\s(\\[（—–-])"(?=\\S)(${INNER})(?<=\\S)"(?=$|[\\s.,;:!?)\\]）—–-])`, 'gu'),
} as const

export function localizeQuotes(text: string, lang: Lang): string {
  const { open, close, from } = STYLE[lang]
  let out = text
  for (const kind of from) out = out.replace(PATTERNS[kind], (_, inner: string) => `${open}${inner}${close}`)
  return out
}

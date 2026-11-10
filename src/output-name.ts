import type { LangPair } from './langs'

export type OutputKind = 'translation' | 'skeleton' | 'fast'
export type OutputFormat = 'docx' | 'html'

/** Turn an imported or previously generated filename into a safe editable base.
 * Aggressively strips stacked format / pair / mode suffixes so recovered names
 * never become `….docx.docx` or `….en-kr.en-kr.docx`. */
export function initialOutputBase(fileName: string): string {
  let name = fileName.trim()
  let prev = ''
  while (name !== prev) {
    prev = name
    name = name
      .replace(/\.(docx|hwpx|pdf|txt|html?|markdown|md)$/i, '')
      .replace(/\.bilingual$/i, '')
      .replace(/\.(fast|skeleton)$/i, '')
      .replace(/\.[a-z]{2}-[a-z]{2}$/i, '')
  }
  const safe = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
  return safe || 'translated-document'
}

/** Final portable output filename; UI labels may use an arrow, files use ISO
 * codes. `format` picks the extension (.docx default, .html for the web copy).
 * Extension is always last: `Name.en-kr.docx`, `Name.en-kr.fast.docx`,
 * `Name.en-kr.skeleton.docx`. */
export function outputFileName(
  base: string,
  pair: LangPair,
  kind: OutputKind = 'translation',
  format: OutputFormat = 'docx',
): string {
  const safe = initialOutputBase(base)
  const suffix = kind === 'skeleton' ? '.skeleton' : kind === 'fast' ? '.fast' : ''
  return `${safe}.${pair.source}-${pair.target}${suffix}.${format}`
}

/** Map MT mode to download kind (skeleton stays separate). */
export function translationOutputKind(mode: 'fast' | 'quality'): OutputKind {
  return mode === 'fast' ? 'fast' : 'translation'
}

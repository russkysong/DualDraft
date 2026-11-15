// @dualdraft-public-stub: public example version; the hosted build overlays the private one.
/**
 * Example outline-marker recognition for the public DualDraft tree.
 * The hosted app loads the private marker set over this file via
 * `scripts/pull-rules.sh` before a full build or deploy.
 *
 * Markers are positional labels, not words. The engine strips a leading
 * marker before translation and re-attaches it afterwards.
 */

/** Generic Latin / digit list labels only. */
const MARKER_ALTERNATIVES: string[] = [
  String.raw`\(\s*[a-zA-Z0-9]{1,4}\s*\)`, // (a) (ii) (1)
  String.raw`\d{1,3}(?:\.\d{1,3}){1,3}\.?|\d{1,3}\.`, // 1. 1.2 1.2.3
  String.raw`\d{1,3}\)`, // 1) 2)
  String.raw`[A-Z]\.`, // A. B.
  String.raw`[a-z]\)`, // a) b)
  String.raw`(?=[ivxlcdm])m{0,3}(?:c[md]|d?c{0,3})(?:x[cl]|l?x{0,3})(?:i[xv]|v?i{0,3})\.`,
  String.raw`(?=[IVXLCDM])M{0,3}(?:C[MD]|D?C{0,3})(?:X[CL]|L?X{0,3})(?:I[XV]|V?I{0,3})\.`,
]

export const OUTLINE_MARKER_SRC = `(?:${MARKER_ALTERNATIVES.join('|')})`
export const OUTLINE_MARKER_ONLY = new RegExp(`^\\s*${OUTLINE_MARKER_SRC}\\s*$`)
export const LEADING_OUTLINE_MARKER = new RegExp(`^\\s*${OUTLINE_MARKER_SRC}`)

export const PARAGRAPH_START_WORD_SRC = String.raw`(?:Article|Section|Chapter|Clause)\b`

/** Public stub: no language-specific press-briefing openers. */
export const PRESS_BRIEFING_LINE_START_SRC = String.raw`(?!)`
export const PRESS_BRIEFING_LINE_AT_START = new RegExp(
  `^\\s*(?:${PRESS_BRIEFING_LINE_START_SRC})`,
)

export const PDF_PARAGRAPH_START_AT_START = new RegExp(
  `^\\s*(?:${PARAGRAPH_START_WORD_SRC}|${OUTLINE_MARKER_SRC})(?:\\s|[A-Za-z])`,
)

export const LEADING_STRUCTURAL_MARKER = new RegExp(
  `^\\s*(?:${OUTLINE_MARKER_SRC}|\\[\\s*\\]\\s*|[☐▢⬜]\\s*)`,
)

/**
 * Black-Bar redaction labels (label mode). Pinned to upstream
 * `blackbar/src/redactor/service.py` `_ALIAS_PREFIX` (English only).
 */
export const BLACKBAR_ALIAS_PREFIXES = [
  'Person',
  'Organization',
  'Address',
  'Phone',
  'Email',
  'Amount',
  'Date',
  'ID',
  'SSN',
  'Card',
  'Bank Account',
  'Gov ID',
  'IP',
  'URL',
  'Wallet',
  'Jurisdiction',
  'Term',
] as const

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const PREFIX_ALT = [...BLACKBAR_ALIAS_PREFIXES]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join('|')

export const REDACTION_LABEL_SRC =
  String.raw`(?:\[(?:${PREFIX_ALT}) \d{1,3}\]|\b(?:${PREFIX_ALT}) \d{1,3}\b)`
export const REDACTION_LABEL = new RegExp(REDACTION_LABEL_SRC, 'g')
export const REDACTION_LABELS_ONLY = new RegExp(
  String.raw`^\s*(?:${REDACTION_LABEL_SRC}\s*)+$`,
)

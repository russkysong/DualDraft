// @dualdraft-public-stub: public example version; the hosted build overlays the private one.
/**
 * The four supported languages and everything per-language the app needs:
 * display labels, DOCX typography, and script detection.
 *
 * Product / filename / DualDraft API codes are `kr` | `en` | `ru` | `jp`.
 * Vendor wire codes (DeepL, m2m100) stay ISO `ko` / `ja` — mapped only inside
 * the translate proxy. Adding a language means extending this table.
 */

export type Lang = 'kr' | 'en' | 'ru' | 'jp'

/** A directed translation pair. Source renders in the left DOCX column,
 * target in the right — there is no implicit "English side" anymore. */
export interface LangPair {
  source: Lang
  target: Lang
}

export interface LangConfig {
  /** English display name, used in the UI pickers. */
  label: string
  /** Native-script name shown next to the English one. */
  nativeLabel: string
  /** DOCX typography for this language's column. `eastAsia: true` routes the
   * font through the eastAsia slot so Word picks it for CJK runs. Sizes are
   * half-points (22 = 11 pt). Public tree uses a generic serif; the hosted
   * app overlays the product typography. */
  docx: { font: string; eastAsia: boolean; sizeHalfPoints: number }
  /** Global regex matching this language's script characters, for detection
   * and "is the output actually in the target language" checks. */
  scriptRe: RegExp
}

export const LANG_IDS: readonly Lang[] = Object.freeze(['kr', 'en', 'ru', 'jp'])

export const LANGS: Record<Lang, LangConfig> = {
  kr: {
    label: 'Korean',
    nativeLabel: '한국어',
    docx: { font: 'serif', eastAsia: true, sizeHalfPoints: 22 },
    scriptRe: /[가-힣ᄀ-ᇿ㄰-㆏]/g,
  },
  en: {
    label: 'English',
    nativeLabel: 'English',
    docx: { font: 'serif', eastAsia: false, sizeHalfPoints: 22 },
    scriptRe: /[A-Za-z]/g,
  },
  ru: {
    label: 'Russian',
    nativeLabel: 'Русский',
    docx: { font: 'serif', eastAsia: false, sizeHalfPoints: 22 },
    scriptRe: /[Ѐ-ӿ]/g,
  },
  jp: {
    label: 'Japanese',
    nativeLabel: '日本語',
    docx: { font: 'serif', eastAsia: true, sizeHalfPoints: 22 },
    // Hiragana + Katakana (incl. phonetic extensions) + unified CJK
    // ideographs. Kanji counts toward Japanese because Chinese isn't a
    // supported language — see detectLang for the Korean disambiguation.
    scriptRe: /[぀-ゟ゠-ヿㇰ-ㇿ一-鿿]/g,
  },
}

export function isLang(v: unknown): v is Lang {
  return typeof v === 'string' && (LANG_IDS as readonly string[]).includes(v)
}

/** Map stored / imported codes onto product Lang ids. Accepts legacy ISO
 * `ko` / `ja` from older DualDraft downloads and localStorage. */
export function normalizeLang(v: unknown): Lang | null {
  if (v === 'ko') return 'kr'
  if (v === 'ja') return 'jp'
  return isLang(v) ? v : null
}

/**
 * Detect the dominant language of a text sample by script frequency.
 *
 * Academic and mixed-language PDFs often open with an English title or
 * abstract, then continue in Korean (or Russian/Japanese). Counting only the
 * first 2 KB calls those documents English. Use a wider head+tail window so
 * the body and closing get a vote; Latin loanwords still lose when Hangul,
 * Cyrillic, or kana/kanji dominate the window.
 *
 * Disambiguation notes:
 *   - Hangul is unique to Korean; modern Korean documents use Hanja rarely
 *     enough that Hangul always dominates.
 *   - Kana is unique to Japanese; Kanji-only counts toward Japanese too
 *     since Chinese isn't supported. A Korean doc with scattered Hanja
 *     still detects as Korean because Hangul outnumbers them.
 *   - English text embedded in CJK/Cyrillic documents (loanwords, defined
 *     terms) loses the majority vote to the dominant script. Hangul/kana/kanji
 *     are weighted against per-letter Latin and Cyrillic so a defined term
 *     cannot outvote a Korean clause.
 */
export const DETECT_SAMPLE_CHARS = 32_768

/** One Hangul/kana/kanji character ≈ one Latin word (~3 letters). */
const CJK_DETECT_WEIGHT = 3

function detectWindow(sample: string): string {
  if (sample.length <= DETECT_SAMPLE_CHARS) return sample
  const half = DETECT_SAMPLE_CHARS / 2
  return sample.slice(0, half) + sample.slice(-half)
}

export function detectLang(sample: string): Lang | null {
  const head = detectWindow(sample)
  let best: Lang | null = null
  let bestScore = 0
  let bestCount = 0
  for (const id of LANG_IDS) {
    const count = (head.match(LANGS[id].scriptRe) ?? []).length
    const score = id === 'kr' || id === 'jp' ? count * CJK_DETECT_WEIGHT : count
    if (score > bestScore) {
      best = id
      bestScore = score
      bestCount = count
    }
  }
  // Demand a minimum of real script evidence before claiming a detection.
  return bestCount >= 10 ? best : null
}

/** "Korean → English" — for badges and progress headers. */
export function pairLabel(pair: LangPair): string {
  return `${LANGS[pair.source].label} → ${LANGS[pair.target].label}`
}

/** Characters treated as CJK for script-run splitting. Single-char test (no `g`). */
const CJK_RE =
  /[ᄀ-ᇿ　-〿぀-ゟ゠-ヿ㄰-㆏ㇰ-ㇿ一-鿿가-힣豈-﫿＀-￯]/

/** Split text into consecutive runs by script. Whitespace attaches to the
 * current run so CJK phrases don't fragment at every space. */
export function segmentByScript(text: string): { cjk: boolean; text: string }[] {
  const out: { cjk: boolean; text: string }[] = []
  let kind: boolean | null = null
  let buf = ''
  for (const ch of text) {
    const k = /\s/.test(ch) ? null : CJK_RE.test(ch) // null = whitespace (neutral)
    if (k === null) {
      buf += ch
    } else if (kind === null || k === kind) {
      kind = k
      buf += ch
    } else {
      out.push({ cjk: kind, text: buf })
      kind = k
      buf = ch
    }
  }
  if (buf) out.push({ cjk: kind ?? false, text: buf }) // all-whitespace → Latin
  return out
}

/** Resolve the effective directed pair for a source pick (or 'auto' + detected
 * language) and the user's target pick. A target that collides with the source
 * falls back to Korean for English sources, else English. */
export function resolvePair(sourceChoice: 'auto' | Lang, detected: Lang | null, targetChoice: Lang): LangPair {
  const source: Lang = sourceChoice === 'auto' ? (detected ?? 'kr') : sourceChoice
  const target: Lang = targetChoice !== source ? targetChoice : source === 'en' ? 'kr' : 'en'
  return { source, target }
}

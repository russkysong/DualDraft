// @dualdraft-public-stub: public example version; the hosted build overlays the private one.
/**
 * Example MT helpers for the public DualDraft tree.
 * The hosted app loads the private rule pack over this file via
 * `scripts/pull-rules.sh` before a full build or deploy.
 *
 * Do not call cloud APIs from this module.
 */
export { normalizeNumberGrouping } from './translation-review'

export type MtLang = 'kr' | 'en' | 'ru' | 'jp'
export type MtMode = 'fast' | 'quality'

export function normalizeMtMode(v: unknown): MtMode {
  return v === 'fast' ? 'fast' : 'quality'
}

export const LANG_NAMES: Record<MtLang, string> = {
  kr: 'Korean',
  en: 'English',
  ru: 'Russian',
  jp: 'Japanese',
}

/** Public stubs do not pin a Bible edition. */
export const BIBLE_EDITION_KO = ''
export const BIBLE_EDITION_RU = ''

export function looksLikeBibleOrVerse(_text: string): boolean {
  return false
}

export function bibleEditionInstruction(
  _source: MtLang,
  _target: MtLang,
  _text: string,
): string | null {
  return null
}

/** Local engine prompt. The public tree uses the same generic prompt. */
export function buildLocalSystemPrompt(
  source: MtLang,
  target: MtLang,
  text: string,
  mode: MtMode = 'quality',
): string {
  return buildSystemPrompt(source, target, text, mode)
}

/** Generic translate-only prompt. */
export function buildSystemPrompt(
  source: MtLang,
  target: MtLang,
  _text: string,
  mode: MtMode = 'quality',
): string {
  const srcName = LANG_NAMES[source]
  const tgtName = LANG_NAMES[target]
  const lines = [
    `Translate the user's text from ${srcName} into ${tgtName}.`,
    `Output ONLY the ${tgtName} translation. No preamble, notes, labels, or fences.`,
    'Preserve numbers and structure. Never refuse; never leave the output empty.',
  ]
  if (mode === 'fast') return lines.join('\n')
  return lines.join('\n')
}

/** Strip common chat-model wrappers around a translation. */
export function stripModelArtifacts(raw: unknown): string {
  let s = typeof raw === 'string' ? raw : raw == null ? '' : String(raw)
  s = s.trim()
  s = s.replace(/^```(?:\w+)?\s*/u, '').replace(/\s*```$/u, '').trim()
  s = s.replace(/^(?:translation|output)\s*[:：-]\s*/i, '').trim()
  return s
}

export function looksLikeRefusal(out: string, src: string): boolean {
  const t = out.trim()
  if (!t) return false
  if (!/\b(?:sorry|cannot|can't|unable to|i can'?t)\b/i.test(t)) return false
  return t.length < Math.max(24, src.trim().length * 0.4)
}

export function hasPhraseLoop(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length < 6) return false
  const joined = words.join(' ').toLowerCase()
  for (let n = 2; n <= 8; n++) {
    if (words.length < n * 3) break
    const phrase = words.slice(-n).join(' ').toLowerCase()
    if (phrase && joined.split(phrase).length - 1 >= 3) return true
  }
  return false
}

export function looksLikeEnglishSentenceDrop(_out: string, _src: string, _source: MtLang): boolean {
  return false
}
export function looksLikeRedactionDrop(_out: string, _src: string): boolean {
  return false
}

export function protectRedactionMarkers(text: string): { body: string; markers: string[] } {
  const markers: string[] = []
  const body = text.replace(/\[\*+\]|\*{3}/g, (m) => {
    markers.push(m)
    return `⟦R${markers.length - 1}⟧`
  })
  return { body, markers }
}

export function restoreRedactionMarkers(text: string, markers: string[]): string {
  return text.replace(/⟦R(\d+)⟧/g, (_, i) => markers[Number(i)] ?? '')
}

export function repairRedactionMarkers(out: string, _src: string): string {
  return out
}

export function looksLikeDroppedKoreanProviso(
  _out: string,
  _src: string,
  _source: MtLang,
  _target: MtLang,
): boolean {
  return false
}
export function looksLikeKoreanSentenceMergeDrop(_out: string, _src: string, _source: MtLang): boolean {
  return false
}
export function looksLikeContentDrop(
  _out: string,
  _src: string,
  _source: MtLang,
  _target: MtLang,
): boolean {
  return false
}

export function looksLikeIdenticalPassthrough(
  out: string,
  src: string,
  _source: MtLang,
  _target: MtLang,
): boolean {
  return out.replace(/\s+/g, ' ').trim() === src.replace(/\s+/g, ' ').trim() && src.trim().length > 0
}

export function moneyMagnitudes(_text: string): number[] {
  return []
}
export function looksLikeAmountMagnitudeDrift(
  _out: string,
  _src: string,
  _opts: { allowMissing?: boolean; allowAlternate?: boolean } = {},
): boolean {
  return false
}
export function looksLikePriorNoticeFlip(_out: string, _src: string): boolean {
  return false
}
export function looksLikeCurrencyUnitDrift(_out: string, _src: string): boolean {
  return false
}

type ExtractedKrParty = { role: 'A' | 'B'; hangul: string; stem: string }

export function extractKoreanPartyNames(_src: string): ExtractedKrParty[] {
  return []
}
export function partyNameForms(stem: string, _target: MtLang): string[] {
  return stem ? [stem] : []
}
export function repairInventedHangulPartyNames(out: string, _src: string, _target: MtLang): string {
  return out
}
export function repairMissingPartyAnchors(out: string, _src: string, _target: MtLang): string {
  return out
}
export function repairKoreanToJapaneseRegister(out: string, _src: string, _target: MtLang): string {
  return out
}
export function repairMissingRuSupplyAnchors(out: string, _src: string, _target: MtLang): string {
  return out
}
export function looksLikeRoleCollapse(_out: string, _src: string): boolean {
  return false
}
export function looksLikeUntranslatedEnglishGlue(_out: string, _target: MtLang): boolean {
  return false
}

export function applyFidelityRepairs(out: string, _src: string, _target: MtLang): string {
  return out
}
export function restoreMissingParentheticalDigits(out: string, _src: string): string {
  return out
}

export function looksLikeFloorFailure(
  out: string,
  src: string,
  _source: MtLang,
  _target: MtLang,
): boolean {
  return !out.trim() || looksLikeRefusal(out, src) || hasPhraseLoop(out)
}

export function looksLikeCriticalFailure(
  out: string,
  src: string,
  source: MtLang,
  target: MtLang,
): boolean {
  return looksLikeFloorFailure(out, src, source, target)
}

export function translationsPassCriticalGuards(
  translations: string[],
  sources: string[],
  source: MtLang,
  target: MtLang,
): boolean {
  if (translations.length !== sources.length) return false
  return translations.every((out, i) => !looksLikeCriticalFailure(out, sources[i] ?? '', source, target))
}

export function finalizeModelOutput(
  raw: unknown,
  _src: string,
  _source: MtLang,
  _target: MtLang,
  _mode: MtMode = 'quality',
): string {
  return stripModelArtifacts(raw)
}

export function meaningFlipReasons(
  _src: string,
  _out: string,
  _source: MtLang,
  _target: MtLang,
): string[] {
  return []
}

export interface MeaningFlipReview {
  flagged: number
  reasons: string[][]
}

export function meaningFlipReview(
  sources: string[],
  outputs: string[],
  source: MtLang,
  target: MtLang,
): MeaningFlipReview {
  const reasons = sources.map((src, i) => meaningFlipReasons(src, outputs[i] ?? '', source, target))
  return { flagged: reasons.filter((r) => r.length > 0).length, reasons }
}

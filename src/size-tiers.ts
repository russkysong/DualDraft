/**
 * Upload / extract size tiers — must stay in sync with `_config/qa-size-tiers.md`.
 *
 * Free Hosted: tight caps so public Workers AI / Groq stay usable.
 * Elevated (DeepL unlock or Local Ollama): browser-safe high ceiling.
 */
export type SizeEntitlement = 'free_hosted' | 'elevated'

/** Free Hosted file size (Workers AI / Groq, no unlock). */
export const FREE_HOSTED_MAX_BYTES = 5 * 1024 * 1024
/** DeepL unlock + Local: near-unlimited browser-safe ceiling. */
export const ELEVATED_MAX_BYTES = 100 * 1024 * 1024

export const FREE_HOSTED_MAX_PDF_PAGES = 20
export const ELEVATED_MAX_PDF_PAGES = 500

export const FREE_HOSTED_MAX_PARAGRAPHS = 2_000
export const ELEVATED_MAX_PARAGRAPHS = 10_000

/** @deprecated Prefer maxImportBytes(); kept as elevated ceiling for callers. */
export const MAX_IMPORT_BYTES = ELEVATED_MAX_BYTES

let activeEntitlement: SizeEntitlement = 'free_hosted'

export function setSizeEntitlement(entitlement: SizeEntitlement): void {
  activeEntitlement = entitlement === 'elevated' ? 'elevated' : 'free_hosted'
}

export function getSizeEntitlement(): SizeEntitlement {
  return activeEntitlement
}

export function sizeEntitlementFor(opts: { local: boolean; unlocked: boolean }): SizeEntitlement {
  return opts.local || opts.unlocked ? 'elevated' : 'free_hosted'
}

export function maxImportBytes(entitlement: SizeEntitlement = activeEntitlement): number {
  return entitlement === 'elevated' ? ELEVATED_MAX_BYTES : FREE_HOSTED_MAX_BYTES
}

export function maxPdfPages(entitlement: SizeEntitlement = activeEntitlement): number {
  return entitlement === 'elevated' ? ELEVATED_MAX_PDF_PAGES : FREE_HOSTED_MAX_PDF_PAGES
}

export function maxExtractParagraphs(entitlement: SizeEntitlement = activeEntitlement): number {
  return entitlement === 'elevated' ? ELEVATED_MAX_PARAGRAPHS : FREE_HOSTED_MAX_PARAGRAPHS
}

export function freeHostedOverCapMessage(kind: 'file' | 'pdf_pages' | 'paragraphs', cap: number): string {
  if (kind === 'file') {
    return `Free Hosted is limited to ${formatMb(cap)} files. Choose a smaller file or split this document into parts.`
  }
  if (kind === 'pdf_pages') {
    return `Free Hosted is limited to ${cap} PDF pages. Split this PDF into smaller parts and try again.`
  }
  return `Free Hosted is limited to ${cap.toLocaleString()} paragraphs. Split this document into smaller parts and try again.`
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`
}

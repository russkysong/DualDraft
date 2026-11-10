import {
  type SizeEntitlement,
  freeHostedOverCapMessage,
  getSizeEntitlement,
  maxImportBytes,
  MAX_IMPORT_BYTES as ELEVATED_IMPORT_BYTES,
} from './size-tiers'

export type Ext = 'docx' | 'hwpx' | 'pdf' | 'txt' | 'html' | 'md'

/** Elevated (unlock / Local) ceiling — free Hosted uses maxImportBytes('free_hosted'). */
export const MAX_IMPORT_BYTES = ELEVATED_IMPORT_BYTES
export const MAX_IMPORT_FILES = 10

export function detectExt(name: string): Ext | null {
  const m = name.match(/\.([a-z0-9]+)$/i)
  const ext = m?.[1]?.toLowerCase()
  if (ext === 'docx' || ext === 'hwpx' || ext === 'pdf' || ext === 'txt') return ext
  if (ext === 'html' || ext === 'htm') return 'html'
  if (ext === 'md' || ext === 'markdown') return 'md'
  return null
}

export type ImportFileLike = { name: string; size: number }
export type ImportValidation = { ok: true; ext: Ext } | { ok: false; message: string }

export function validateImportFile(
  file: ImportFileLike,
  entitlement: SizeEntitlement = getSizeEntitlement(),
): ImportValidation {
  const ext = detectExt(file.name)
  if (!ext) {
    return {
      ok: false,
      message: 'Only .docx, .hwpx, .pdf, .txt, .html, and .md files are supported.',
    }
  }
  const cap = maxImportBytes(entitlement)
  if (file.size > cap) {
    if (entitlement === 'free_hosted') {
      return { ok: false, message: freeHostedOverCapMessage('file', cap) }
    }
    return { ok: false, message: `Files must be ${formatBytes(cap)} or smaller.` }
  }
  return { ok: true, ext }
}

export function validateImportFileCount(count: number): { ok: true } | { ok: false; message: string } {
  if (count > MAX_IMPORT_FILES) return { ok: false, message: `Drop ${MAX_IMPORT_FILES} files or fewer at a time.` }
  return { ok: true }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(1)} ${units[i]}`
}

/** Client-side import budgets — reject zip/XML expansion before heavy parsing. */

import {
  freeHostedOverCapMessage,
  getSizeEntitlement,
  maxExtractParagraphs,
  type SizeEntitlement,
} from './size-tiers'

export const MAX_ZIP_ENTRIES = 500
export const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
export const MAX_HWPX_SECTIONS = 100
export const MAX_IMPORT_XML_CHARS = 10 * 1024 * 1024
/** Elevated paragraph ceiling; free Hosted uses maxExtractParagraphs('free_hosted'). */
export const MAX_EXTRACT_PARAGRAPHS = 10_000

interface ZipEntryLike {
  dir: boolean
  _data?: { uncompressedSize?: number }
}

interface ZipLike {
  forEach(cb: (relativePath: string, file: ZipEntryLike) => void): void
}

export function assertZipBudget(zip: ZipLike): void {
  let entries = 0
  let uncompressed = 0
  let missingSize = false
  zip.forEach((_path, file) => {
    if (file.dir) return
    entries += 1
    const size = file._data?.uncompressedSize
    // Fail closed: an entry with no declared uncompressed size can't be
    // budgeted, so refuse it rather than count it as zero bytes (a forged
    // zip-bomb central directory can omit the field to slip past the cap).
    if (typeof size === 'number' && Number.isFinite(size)) uncompressed += size
    else missingSize = true
  })
  if (entries > MAX_ZIP_ENTRIES) {
    throw new Error(`Archive has too many entries (max ${MAX_ZIP_ENTRIES}).`)
  }
  if (missingSize || uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
    throw new Error(`Archive expands to too much data (max ${formatMb(MAX_ZIP_UNCOMPRESSED_BYTES)}).`)
  }
}

export function assertHwpxSectionBudget(sectionCount: number): void {
  if (sectionCount > MAX_HWPX_SECTIONS) {
    throw new Error(`HWPX has too many sections (max ${MAX_HWPX_SECTIONS}).`)
  }
}

export function assertImportXmlBudget(chars: number): void {
  if (chars > MAX_IMPORT_XML_CHARS) {
    throw new Error(`Document XML is too large (max ${formatMb(MAX_IMPORT_XML_CHARS)}).`)
  }
}

export function assertExtractParagraphBudget(
  count: number,
  entitlement: SizeEntitlement = getSizeEntitlement(),
): void {
  const cap = maxExtractParagraphs(entitlement)
  if (count > cap) {
    if (entitlement === 'free_hosted') {
      throw new Error(freeHostedOverCapMessage('paragraphs', cap))
    }
    throw new Error(`Document has too many paragraphs (max ${cap}).`)
  }
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`
}

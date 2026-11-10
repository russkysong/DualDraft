import {
  freeHostedOverCapMessage,
  getSizeEntitlement,
  maxPdfPages,
  type SizeEntitlement,
} from './size-tiers'

/** Elevated page ceiling; free Hosted uses maxPdfPages('free_hosted'). */
export const MAX_PDF_PAGES = 500
export const MAX_PDF_TEXT_ITEMS = 100_000
export const MAX_PDF_BLOCKS = 20_000
/** Image-heavy / OCR PDFs can stall forever inside pdfjs getTextContent. */
export const PDF_PAGE_TEXT_TIMEOUT_MS = 20_000
/** getDocument on a large scanned PDF can stall before numPages is known. */
export const PDF_DOCUMENT_OPEN_TIMEOUT_MS = 30_000

export function assertPdfWorkBudget(
  work: { pages: number; textItems: number; blocks: number },
  entitlement: SizeEntitlement = getSizeEntitlement(),
): void {
  const pageCap = maxPdfPages(entitlement)
  if (work.pages > pageCap) {
    if (entitlement === 'free_hosted') {
      throw new Error(freeHostedOverCapMessage('pdf_pages', pageCap))
    }
    throw new Error(`PDF has too many pages (max ${pageCap}).`)
  }
  if (work.textItems > MAX_PDF_TEXT_ITEMS) throw new Error(`PDF has too much text (max ${MAX_PDF_TEXT_ITEMS} items).`)
  if (work.blocks > MAX_PDF_BLOCKS) throw new Error(`PDF produced too many blocks (max ${MAX_PDF_BLOCKS}).`)
}

export async function raceWithTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * PDF → block array, browser-side via PDF.js.
 *
 * Two kinds of blocks are emitted in reading order:
 *   - paragraph: prose reconstructed from wrapped lines
 *   - table:     a 2D cell matrix recovered from the text item positions
 *
 * ## Paragraph reconstruction
 *
 * PDF.js hands back positioned text runs per page — it does NOT give you
 * paragraphs. Naively joining every line with a newline would give you one
 * visual line per "paragraph", which is wrong for translation: a sentence
 * that wraps across three lines becomes three disconnected fragments,
 * The MT engine translates each fragment in isolation, and context is lost.
 *
 * Our reconstruction rule is the inverse: assume lines are CONTINUATIONS of
 * the same paragraph unless we have positive evidence of a paragraph break.
 * Evidence for a paragraph break:
 *   1. A vertical gap between the previous line and the next line that is
 *      noticeably larger than the typical inter-line spacing for that page.
 *   2. The next line starts with a numbering prefix ("1.", "1.2", "(a)",
 *      "(i)", "Article 3", etc.) — ubiquitous in legal / contract prose.
 *   3. The previous line ends with a sentence-terminating punctuation
 *      ("." "?" "!" "。" — optionally followed by a closing quote) AND the
 *      next line starts like a sentence in any supported script (capital
 *      Latin/Cyrillic letter, Hangul, kana, or kanji).
 *   4. The joined buffer would exceed 800 characters. Menu/flyer PDFs often
 *      have identical line spacing and no periods, so 1–3 never fire and a
 *      whole page becomes one MT unit.
 *   5. Join wrapped visual lines first, then classify the flushed group.
 *      Outline-only cells attach to the following body on the same row
 *      (so `1.` is not deleted as a page number). A gutter row is columns
 *      only when the next visual row also has a gutter, or a continuation
 *      (one cell, or word fragments without a gutter) lines up under a
 *      non-leftmost cell. A sparse stretched row plus a leftmost continuation
 *      is wrap. A leftward jump alone is wrap (indent or a wide word-space).
 *      Latin inside a sentence stays one unit. Clause punctuation stays on
 *      Hangul; digits may include `.` `:`.
 *
 * Anything else gets joined with a single space.
 *
 * ## Table detection
 *
 * PDF.js items carry absolute x/y coordinates, so a table — text placed in
 * a grid — is visible as a cluster of rows whose items break into the same
 * N vertical columns. The detector is intentionally conservative: we'd
 * rather emit a false negative (table-as-prose) than a false positive
 * (prose-as-table), because the latter mangles translation output.
 *
 * Rules that must all hold for a region to become a table:
 *   - ≥ 3 consecutive rows, each with ≥ 2 "cells" (items separated by
 *     large x-gaps within the row).
 *   - Cell x-starts cluster into ≥ 2 consistent columns with ≥ 20-point
 *     gaps between columns.
 *   - ≥ 80% of the rows in the region have every cell snap cleanly to one
 *     of those column clusters, in left-to-right order.
 *
 * Multi-line cells and horizontally merged cells are rendered best-effort:
 * each PDF text line becomes one table row, so a wrapped cell shows up as
 * two rows with blanks in the other columns; a cell spanning two columns
 * lands in the first column it aligns with. Tables that cross a page break
 * are stitched back together when the adjacent pages' boundary blocks are
 * both tables with matching column counts.
 *
 * ## Scanned PDFs
 *
 * Image-only PDFs return ~nothing from PDF.js. We detect that and throw a
 * clear error rather than handing the translator 30 empty paragraphs.
 */

// Import from the package root so we pick up the bundled type declarations.
import * as pdfjsLib from 'pdfjs-dist'
import type { SourceBlock } from './document-extract'
import { assertPdfWorkBudget, PDF_DOCUMENT_OPEN_TIMEOUT_MS, PDF_PAGE_TEXT_TIMEOUT_MS, raceWithTimeout } from './pdf-limits'
import { joinLinesIntoParagraphs, type PdfLine } from './pdf-paragraphs'

const viteMode = import.meta.env?.MODE
const runningInNode = typeof document === 'undefined'

if (runningInNode && typeof (Promise as PromiseConstructor & { try?: unknown }).try !== 'function') {
  // pdfjs-dist 6 calls Promise.try; some Node 22 builds (this one included) lack it.
  Object.defineProperty(Promise, 'try', {
    configurable: true,
    writable: true,
    value: <T>(fn: (...args: unknown[]) => T, ...args: unknown[]) => {
      try {
        return Promise.resolve(fn(...args))
      } catch (err) {
        return Promise.reject(err)
      }
    },
  })
}

if (runningInNode && typeof (Uint8Array.prototype as Uint8Array & { toHex?: unknown }).toHex !== 'function') {
  // pdfjs fingerprints call Uint8Array#toHex (Node 24 / recent 22).
  Object.defineProperty(Uint8Array.prototype, 'toHex', {
    configurable: true,
    writable: true,
    value: function toHex(this: Uint8Array) {
      return Array.from(this, (b) => b.toString(16).padStart(2, '0')).join('')
    },
  })
}

if (
  runningInNode &&
  typeof (Math as Math & { sumPrecise?: unknown }).sumPrecise !== 'function'
) {
  // pdfjs 6 font/layout math calls Math.sumPrecise; Node 22.22 lacks it, and
  // disableWorker means the worker's core-js polyfill never runs.
  Object.defineProperty(Math, 'sumPrecise', {
    configurable: true,
    writable: true,
    value: (items: Iterable<number>) => {
      let sum = 0
      for (const n of items) sum += n
      return sum
    },
  })
}

if (
  runningInNode &&
  typeof (Map.prototype as Map<unknown, unknown> & { getOrInsertComputed?: unknown }).getOrInsertComputed !==
    'function'
) {
  // pdfjs 6 cipher/object caches call Map#getOrInsertComputed (newer than Node 22.22).
  Object.defineProperty(Map.prototype, 'getOrInsertComputed', {
    configurable: true,
    writable: true,
    value: function getOrInsertComputed<K, V>(this: Map<K, V>, key: K, compute: (key: K) => V): V {
      if (this.has(key)) return this.get(key) as V
      const value = compute(key)
      this.set(key, value)
      return value
    },
  })
}

// Single-file builds need the PDF worker embedded; hosted builds can load it as
// a separate asset, keeping the lazy PDF chunk much smaller. Node has no
// `document` and cannot resolve Vite `?url` / `?worker` queries — parse on the
// main thread instead (pdfjs 6's worker also expects Promise.try).
if (viteMode === 'singlefile') {
  const { default: PdfWorker } = await import('pdfjs-dist/build/pdf.worker.mjs?worker&inline')
  pdfjsLib.GlobalWorkerOptions.workerPort = new PdfWorker()
} else if (!runningInNode) {
  const { default: pdfWorkerSrc } = await import('pdfjs-dist/build/pdf.worker.mjs?url')
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerSrc
}

const nodePdfOpts: Record<string, unknown> = runningInNode
  ? { disableWorker: true, useWasm: false, cMapPacked: true }
  : { cMapPacked: true }

if (runningInNode) {
  // NodeBinaryDataFactory calls fs.readFile(url). file:// URLs with %20 (this
  // repo lives under "02 tools") 404; pass a real filesystem path instead.
  const { dirname, join } = await import('node:path')
  const { createRequire } = await import('node:module')
  const req = createRequire(import.meta.url)
  const pdfjsRoot = dirname(req.resolve('pdfjs-dist/package.json'))
  nodePdfOpts.cMapUrl = join(pdfjsRoot, 'cmaps') + '/'
  nodePdfOpts.standardFontDataUrl = join(pdfjsRoot, 'standard_fonts') + '/'
} else {
  // Hosted app: Vite/Pages serve these from the site root. Downloaded file://
  // HTML cannot, so it uses the same hosted origin as apiBase().
  const origin =
    typeof location !== 'undefined' && location.protocol === 'file:'
      ? 'https://dualdraft.pages.dev'
      : ''
  nodePdfOpts.cMapUrl = `${origin}/cmaps/`
  nodePdfOpts.standardFontDataUrl = `${origin}/standard_fonts/`
}

function openPdf(data: Uint8Array) {
  return pdfjsLib.getDocument({ data, ...nodePdfOpts })
}

/** A block of extracted content in reading order. Either a reconstructed
 * prose paragraph, or a detected table as a 2D cell matrix. */
export type PdfBlock = SourceBlock

/** Recognized numbering prefixes — if a line starts with one of these, treat
 * it as the start of a new paragraph, not a continuation of the previous.
 *
 * Korean legal/government documents use a deeper outline hierarchy than
 * Western numbered lists. The full conventional order (e.g. in 의안 docs) is:
 *
 *   제1편    제1장    제1절    제1관    제1조    제1항
 *   1.       1)       (1)
 *   가.      나.      다.      …
 *   (가)     (나)     (다)
 *   ㉠       ㉡       ㉢       ㉠ ~ ㉯
 *   ①       ②       ③       ① ~ ⑳
 *   ⑴       ⑵       ⑶       ⑴ ~ ⒇  (parenthesized digits)
 *
 * Without explicit recognition, an outline like
 *
 *     가. 첫번째 항목
 *     나. 두번째 항목
 *     다. 세번째 항목
 *
 * gets treated as one continuous paragraph (none of the lines start with a
 * recognized prefix), and the translator emits a mangled rendering — e.g.
 * "가. 가. 가." in the bilingual rows because each cell is translated in
 * isolation.
 *
 * The marker regexes live in markers.ts (shared with the engine layer's
 * skip/fix-up logic) and cover all four supported languages: the Korean
 * outline hierarchy (제1조, 가., ㉠, ①…), Japanese structural markers
 * (第1条, 一、), Russian list forms (а), §1), and Latin/digit patterns.
 * Word-based prefixes ("Article", "Статья") count as paragraph starts here
 * but remain translatable text, so they're composed in separately from the
 * verbatim-preserved marker set. Korean press-briefing openers (⇒, □, -, *)
 * are in markers.ts as PRESS_BRIEFING_LINE_START_SRC.
 */

/** Patterns for standalone page-number paragraphs that legal/technical PDFs
 * sprinkle at the top or bottom of each page. We strip these from the output
 * so they don't become translatable "paragraphs".
 *
 *   "3"                  →  bare number
 *   "Page 3"             →  Page-prefixed
 *   "Page 3 of 45"       →  Page X of Y
 *   "- 3 -"              →  dash-wrapped
 *   "3 / 45"             →  slash-separated
 *   "3."                 →  trailing-dot number (ambiguous with list items,
 *                            but safe at the top/bottom-of-page boundary
 *                            since list items are never alone on a line)
 */
const PAGE_NUMBER_PATTERNS: RegExp[] = [
  /^\d{1,4}$/,
  /^Page\s+\d+(?:\s*(?:of|\/)\s*\d+)?$/i,
  /^-\s*\d+\s*-$/,
  /^\d+\s*\/\s*\d+$/,
  /^\d+\s*\.$/,
]

function looksLikePageNumber(s: string): boolean {
  const t = s.trim()
  if (!t || t.length > 24) return false
  return PAGE_NUMBER_PATTERNS.some((re) => re.test(t))
}

/** Drop page-number (and running header/footer) paragraphs at the page edge.
 * Shared by live extraction and item-based tests so marker loss is visible. */
function filterEdgeParagraphs(
  blocks: PdfBlock[],
  runningTops: Set<string>,
  runningBottoms: Set<string>,
): PdfBlock[] {
  const kept: PdfBlock[] = []
  for (let j = 0; j < blocks.length; j++) {
    const b = blocks[j]
    if (b.kind !== 'paragraph') {
      kept.push(b)
      continue
    }
    const isTop = j === 0
    const isBottom = j === blocks.length - 1 && blocks.length > 1
    if ((isTop || isBottom) && looksLikePageNumber(b.text)) continue
    const nk = normalizeForRunningMatch(b.text)
    if (isTop && runningTops.has(nk)) continue
    if (isBottom && runningBottoms.has(nk)) continue
    kept.push(b)
  }
  return kept
}

/** Collapse digits to `#` so "Page 3" and "Page 12" hash to the same
 * template, which is how we detect a running header/footer that changes
 * only in the page number. */
function normalizeForRunningMatch(s: string): string {
  return s.replace(/\d+/g, '#').trim()
}

// ---------- Positional types ----------

/** One text run from PDF.js, with its page-absolute position. */
interface PdfItem {
  text: string
  x: number
  y: number
  width: number
  height: number
  hasEOL: boolean
}

/** A cell within a row: one or more text items that are close together in
 * x, bounded by a large x-gap from neighboring cells. */
interface PdfCell {
  text: string
  xStart: number
  xEnd: number
}

/** One horizontal row of the page, broken into cells by large x-gaps.
 * A row with one cell is a normal line of prose; a row with ≥ 2 cells is
 * a table-row candidate. */
interface PdfRow {
  y: number
  height: number
  cells: PdfCell[]
}

// ---------- Detection constants ----------

/** Two items in the same row separated by more than this many points in x
 * are treated as different table cells (not part of the same phrase). */
const CELL_GAP_POINTS = 10

/** Same-row epsilon in points: two items are considered on the same line
 * if their y-coordinates differ by less than this. */
const SAME_ROW_Y_EPS = 2

/** Column-cluster tolerance in points: cell x-starts that fall within this
 * distance of each other belong to the same column cluster. */
const COLUMN_CLUSTER_TOL = 8

/** A table must have at least this many columns with this much spacing
 * between adjacent columns — prevents bullet-indented lists from being
 * misdetected as 2-column tables. */
const MIN_TABLE_COLUMNS = 2
const MIN_COLUMN_GAP = 20

/** Minimum consecutive rows of ≥2 cells that also snap cleanly to a
 * consistent column structure. Fewer than this = treat as prose. */
const MIN_TABLE_ROWS = 3

/** At least this fraction of rows in a candidate region must have every
 * cell land cleanly in the detected column clusters. */
const MIN_ALIGNED_ROW_RATIO = 0.8

// ---------- Row/cell construction ----------

/** Group PDF.js text items into horizontal rows, then split each row into
 * cells using x-gap analysis. Returns rows in top-to-bottom reading order. */
function buildRows(items: PdfItem[]): PdfRow[] {
  if (items.length === 0) return []
  // Sort top-to-bottom (PDF y increases upward), then left-to-right within
  // a row. Using the same-row epsilon for the y-compare keeps the sort
  // stable across tiny baseline jitter.
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) > SAME_ROW_Y_EPS) return b.y - a.y
    return a.x - b.x
  })

  // Bucket into rows by y.
  const buckets: PdfItem[][] = []
  for (const it of sorted) {
    const last = buckets[buckets.length - 1]
    if (last && Math.abs(last[0].y - it.y) <= SAME_ROW_Y_EPS && !last[last.length - 1].hasEOL) {
      last.push(it)
    } else {
      buckets.push([it])
    }
  }

  // Convert each bucket into cells by splitting on large x-gaps.
  const rows: PdfRow[] = []
  for (const bucket of buckets) {
    bucket.sort((a, b) => a.x - b.x)
    const cells: PdfCell[] = []
    let cur: PdfCell | null = null
    for (const it of bucket) {
      if (!it.text) continue
      const itxEnd = it.x + (it.width || 0)
      if (cur && it.x - cur.xEnd > CELL_GAP_POINTS) {
        cells.push(cur)
        cur = null
      }
      if (cur) {
        const needSpace =
          cur.text.length > 0 && !/\s$/.test(cur.text) && !/^\s/.test(it.text) && it.x - cur.xEnd > 1
        cur.text += (needSpace ? ' ' : '') + it.text
        cur.xEnd = Math.max(cur.xEnd, itxEnd)
      } else {
        cur = { text: it.text, xStart: it.x, xEnd: itxEnd }
      }
    }
    if (cur) cells.push(cur)
    const normalized = cells
      .map((c) => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() }))
      .filter((c) => c.text.length > 0)
    if (normalized.length === 0) continue
    const y = bucket[0].y
    const height = bucket.reduce((h, it) => Math.max(h, it.height || 0), 0)
    rows.push({ y, height, cells: normalized })
  }
  return rows
}

/** Flatten a prose row into paragraph-reconstructor lines. Each cell keeps
 * its x-range so same-row flyer cells are not concatenated before classify. */
function rowToLines(row: PdfRow): PdfLine[] {
  return row.cells.map((c) => ({
    text: c.text,
    y: row.y,
    height: row.height,
    x: c.xStart,
    xEnd: c.xEnd,
  }))
}

// ---------- Table detection ----------

/** A confirmed table region expressed as a row-index range and the column
 * x-start centers its rows snap to. */
interface TableRegion {
  startIdx: number
  endIdx: number // inclusive
  columnStarts: number[] // sorted ascending
}

/** Scan the row list for regions that look like tables under the rules in
 * the file header. Returns them in reading order; regions never overlap. */
function detectTableRegions(rows: PdfRow[]): TableRegion[] {
  const regions: TableRegion[] = []
  let i = 0
  while (i < rows.length) {
    if (rows[i].cells.length < MIN_TABLE_COLUMNS) {
      i++
      continue
    }
    // Extend as long as rows stay multi-cell AND stay close vertically so
    // we don't glue together two unrelated tables separated by a big gap.
    let j = i + 1
    while (j < rows.length && rows[j].cells.length >= MIN_TABLE_COLUMNS) {
      const dy = rows[j - 1].y - rows[j].y
      const lineH = Math.max(rows[j].height, rows[j - 1].height, 1)
      if (dy > lineH * 3) break
      j++
    }
    const region = rows.slice(i, j)
    if (region.length >= MIN_TABLE_ROWS) {
      const columnStarts = clusterColumns(region)
      if (
        columnStarts.length >= MIN_TABLE_COLUMNS &&
        hasMinColumnGap(columnStarts, MIN_COLUMN_GAP) &&
        rowsAlignToColumns(region, columnStarts)
      ) {
        regions.push({ startIdx: i, endIdx: j - 1, columnStarts })
        i = j
        continue
      }
    }
    i++
  }
  return regions
}

/** Cluster the set of cell x-starts across a region into column centers.
 * A cluster must be supported by at least half the rows (or 2, whichever is
 * larger) to count — this filters out stray cells at unusual positions. */
function clusterColumns(region: PdfRow[]): number[] {
  const xs: number[] = []
  for (const r of region) for (const c of r.cells) xs.push(c.xStart)
  xs.sort((a, b) => a - b)

  const clusters: number[][] = []
  for (const x of xs) {
    const last = clusters[clusters.length - 1]
    if (last && x - last[last.length - 1] <= COLUMN_CLUSTER_TOL) last.push(x)
    else clusters.push([x])
  }

  const minSupport = Math.max(2, Math.floor(region.length * 0.5))
  return clusters
    .filter((c) => c.length >= minSupport)
    .map((c) => c.reduce((s, v) => s + v, 0) / c.length)
    .sort((a, b) => a - b)
}

function hasMinColumnGap(columnStarts: number[], minGap: number): boolean {
  for (let i = 1; i < columnStarts.length; i++) {
    if (columnStarts[i] - columnStarts[i - 1] < minGap) return false
  }
  return true
}

/** For each row, check that every cell's xStart lands within tolerance of
 * one of the column centers, and the cells appear in strict column order.
 * A region is accepted only if most rows (≥ MIN_ALIGNED_ROW_RATIO) pass. */
function rowsAlignToColumns(region: PdfRow[], columnStarts: number[]): boolean {
  let good = 0
  for (const r of region) {
    const assignments = r.cells.map((c) => nearestColumn(c.xStart, columnStarts))
    if (assignments.every((a) => a >= 0) && isStrictlyIncreasing(assignments)) good++
  }
  return good / region.length >= MIN_ALIGNED_ROW_RATIO
}

function nearestColumn(x: number, columnStarts: number[]): number {
  let best = -1
  let bestDist = COLUMN_CLUSTER_TOL + 1
  for (let i = 0; i < columnStarts.length; i++) {
    const d = Math.abs(x - columnStarts[i])
    if (d <= COLUMN_CLUSTER_TOL && d < bestDist) {
      bestDist = d
      best = i
    }
  }
  return best
}

function isStrictlyIncreasing(a: number[]): boolean {
  for (let i = 1; i < a.length; i++) if (a[i] <= a[i - 1]) return false
  return true
}

/** Project a table region onto its column clusters to produce a rectangular
 * cell matrix. Cells whose xStart doesn't match any column are dropped (we
 * already filtered to aligned regions, so this is just a safety net).
 * A horizontally merged cell lands in the first column it aligns with. */
function buildTableMatrix(region: PdfRow[], columnStarts: number[]): string[][] {
  const nCols = columnStarts.length
  const matrix: string[][] = []
  for (const r of region) {
    const rowOut = new Array<string>(nCols).fill('')
    for (const cell of r.cells) {
      const col = nearestColumn(cell.xStart, columnStarts)
      if (col < 0) continue
      rowOut[col] = rowOut[col] ? rowOut[col] + ' ' + cell.text : cell.text
    }
    matrix.push(rowOut)
  }
  return matrix
}

// ---------- Per-page assembly ----------

/** Extract the blocks for one page in reading order: paragraph blocks are
 * emitted between detected table regions, with page boundaries forcing a
 * paragraph break (tables that cross a page get stitched later). */
function buildPageBlocks(rows: PdfRow[]): PdfBlock[] {
  const regions = detectTableRegions(rows)
  const blocks: PdfBlock[] = []
  let cursor = 0
  let pending: PdfLine[] = []

  const flush = () => {
    if (pending.length === 0) return
    for (const p of joinLinesIntoParagraphs(pending)) blocks.push({ kind: 'paragraph', text: p })
    pending = []
  }

  for (const region of regions) {
    while (cursor < region.startIdx) {
      pending.push(...rowToLines(rows[cursor]))
      cursor++
    }
    flush()
    const tableRows = rows.slice(region.startIdx, region.endIdx + 1)
    blocks.push({ kind: 'table', rows: buildTableMatrix(tableRows, region.columnStarts) })
    cursor = region.endIdx + 1
  }
  while (cursor < rows.length) {
    pending.push(...rowToLines(rows[cursor]))
    cursor++
  }
  flush()
  return blocks
}

// ---------- Public entry ----------

/** Assemble blocks from already-positioned PDF.js-style items (no document open).
 * Used to keep cell x-gaps through the prose path in tests. */
export function blocksFromPdfItems(
  items: Array<{
    text: string
    x: number
    y: number
    width: number
    height: number
    hasEOL?: boolean
  }>,
): PdfBlock[] {
  return buildPageBlocks(
    buildRows(
      items.map((it) => ({
        text: it.text,
        x: it.x,
        y: it.y,
        width: it.width,
        height: it.height,
        hasEOL: it.hasEOL ?? false,
      })),
    ),
  )
}

/** Item path plus the same page-edge paragraph filter a one-page PDF uses. */
export function extractPdfBlocksFromItems(
  items: Array<{
    text: string
    x: number
    y: number
    width: number
    height: number
    hasEOL?: boolean
  }>,
): PdfBlock[] {
  return filterEdgeParagraphs(blocksFromPdfItems(items), new Set(), new Set())
}

export async function extractParagraphsFromPdf(
  buf: ArrayBuffer,
  onPage?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<PdfBlock[]> {
  // Checked per page: without it, cancelling during a large PDF leaves the
  // extraction running to completion in the background.
  const throwIfAborted = () => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  }
  throwIfAborted()
  const pdf = await raceWithTimeout(
    openPdf(new Uint8Array(buf)).promise,
    PDF_DOCUMENT_OPEN_TIMEOUT_MS,
    'This PDF is taking too long to open — often a large scanned file. Try a text-based PDF or .docx.',
  )
  let textItems = 0
  let blockCount = 0

  try {
    assertPdfWorkBudget({ pages: pdf.numPages, textItems, blocks: blockCount })

    // Extract blocks per page first so we can detect running headers /
    // footers by looking for short paragraphs that appear at the top (or
    // bottom) of most pages, then stitch page-spanning tables.
    const pagesBlocks: PdfBlock[][] = []
    for (let p = 1; p <= pdf.numPages; p++) {
      throwIfAborted()
      const content = await raceWithTimeout(
        pdf.getPage(p).then((page) => page.getTextContent()),
        PDF_PAGE_TEXT_TIMEOUT_MS,
        'This PDF page is taking too long to read — often a scanned or image-heavy file. Try a text-based PDF or .docx.',
      )
      const rawItems = content.items as Array<{
        str: string
        transform: number[]
        width?: number
        height?: number
        hasEOL?: boolean
      }>
      textItems += rawItems.length
      assertPdfWorkBudget({ pages: pdf.numPages, textItems, blocks: blockCount })
      const items: PdfItem[] = rawItems
        .filter((it) => it && typeof it.str === 'string' && it.str.length > 0)
        .map((it) => ({
          text: it.str,
          x: it.transform[4],
          y: it.transform[5],
          width: it.width ?? 0,
          height: it.height ?? 0,
          hasEOL: !!it.hasEOL,
        }))
      const rows = buildRows(items)
      const blocks = buildPageBlocks(rows)
      blockCount += blocks.length
      assertPdfWorkBudget({ pages: pdf.numPages, textItems, blocks: blockCount })
      pagesBlocks.push(blocks)
      onPage?.(p, pdf.numPages)
    }

  // Running header / footer detection.
  //
  // Heuristic: if a short paragraph (<= 80 chars) appears as the *first*
  // paragraph on many pages — or as the *last* paragraph on many pages —
  // it's almost certainly a running element (e.g. document title at the
  // top, page number at the bottom). We compare by digit-normalized form
  // so "Page 3" and "Page 12" count as the same running element.
  //
  // Tables are never running elements; we index only paragraph blocks for
  // this check, and skip pages whose top / bottom is a table.
  //
  // Threshold: appears on >= 40% of pages, with a minimum of 2 pages.
  // Below this we play it safe and keep the text.
    const SHORT_RUNNING_LIMIT = 80
    const topCounts = new Map<string, number>()
    const bottomCounts = new Map<string, number>()
    for (const blocks of pagesBlocks) {
    if (blocks.length === 0) continue
    const first = blocks[0]
    const top = first.kind === 'paragraph' ? first.text : null
    if (top && top.length <= SHORT_RUNNING_LIMIT) {
      topCounts.set(normalizeForRunningMatch(top), (topCounts.get(normalizeForRunningMatch(top)) ?? 0) + 1)
    }
    const lastBlock = blocks[blocks.length - 1]
    const bottom = lastBlock.kind === 'paragraph' ? lastBlock.text : null
    if (bottom && bottom !== top && bottom.length <= SHORT_RUNNING_LIMIT) {
      const k = normalizeForRunningMatch(bottom)
      bottomCounts.set(k, (bottomCounts.get(k) ?? 0) + 1)
    }
  }
    const minPagesForRunning = Math.max(2, Math.ceil(pdf.numPages * 0.4))
    const runningTops = new Set<string>(
      [...topCounts.entries()].filter(([, n]) => n >= minPagesForRunning).map(([k]) => k),
    )
    const runningBottoms = new Set<string>(
      [...bottomCounts.entries()].filter(([, n]) => n >= minPagesForRunning).map(([k]) => k),
    )

  // Flatten pages with:
  //   - page-number and running-element suppression (paragraph blocks only)
  //   - page-break table stitching: if page N ends with a table and page
  //     N+1 starts with one of the same column count, merge them.
    const all: PdfBlock[] = []
    for (const blocks of pagesBlocks) {
    const kept = filterEdgeParagraphs(blocks, runningTops, runningBottoms)
    if (kept.length === 0) continue

    // Stitch page-spanning tables.
    const last = all[all.length - 1]
    const first = kept[0]
    if (
      last &&
      last.kind === 'table' &&
      first.kind === 'table' &&
      (last.rows[0]?.length ?? 0) > 0 &&
      last.rows[0].length === (first.rows[0]?.length ?? -1)
    ) {
      last.rows.push(...first.rows)
      for (let i = 1; i < kept.length; i++) all.push(kept[i])
    } else {
      all.push(...kept)
    }
  }

  // Sanity check: a "normal" text PDF yields at least some prose. If we
  // extracted <20 characters total across all blocks, the PDF is almost
  // certainly scanned images and needs OCR elsewhere first.
    let totalChars = 0
    for (const b of all) {
    if (b.kind === 'paragraph') totalChars += b.text.length
    else for (const row of b.rows) for (const cell of row) totalChars += cell.length
  }
    if (totalChars < 20) {
    throw new Error(
      'This PDF appears to be scanned (image-only) — almost no text was extracted. ' +
        'Run OCR on it first (Adobe Acrobat, Preview > Export As, or an online service), ' +
        'then save the result as a text-based PDF or .docx and try again.',
    )
  }

    return all
  } finally {
    await pdf.cleanup()
  }
}

/** Render page 1 of a PDF File to a small PNG data URL for the upload proof card.
 * Scales so the longest side is ≈ maxPx. Returns null on any failure. */
export async function renderPdfThumb(file: File, maxPx = 160): Promise<string | null> {
  // Hold the document handle outside the try so finally can always cleanup().
  // The multi-file lane view renders N thumbnails; without cleanup() the pdfjs
  // worker accumulates one open document per file and never releases them.
  let pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | null = null
  try {
    const buf = await file.arrayBuffer()
    pdf = await raceWithTimeout(
      openPdf(new Uint8Array(buf)).promise,
      PDF_DOCUMENT_OPEN_TIMEOUT_MS,
      'thumb-open-timeout',
    )
    const page = await raceWithTimeout(pdf.getPage(1), PDF_PAGE_TEXT_TIMEOUT_MS, 'thumb-page-timeout')
    const vp = page.getViewport({ scale: 1 })
    const scale = maxPx / Math.max(vp.width, vp.height)
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    await page.render({ canvasContext: ctx, viewport, canvas }).promise
    return canvas.toDataURL('image/png')
  } catch {
    return null
  } finally {
    await pdf?.cleanup()
  }
}

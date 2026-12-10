import type { SourceBlock } from './document-extract'

export type ReviewFilter = 'all' | 'edited' | 'reviewed' | 'needs-review' | 'issues'

export interface ReviewQuery {
  source: SourceBlock[]
  draft: SourceBlock[]
  original: SourceBlock[]
  reviewed: ReadonlySet<number>
  query: string
  filter: ReviewFilter
  /** Blocks with a review warning. Used by the issues filter. */
  issueBlocks?: ReadonlySet<number>
}

export function cloneBlocks(blocks: SourceBlock[]): SourceBlock[] {
  return blocks.map((block) =>
    block.kind === 'paragraph'
      ? { ...block, ...(block.runs ? { runs: block.runs.map((run) => ({ ...run })) } : {}), ...(block.paragraphIndent ? { paragraphIndent: { ...block.paragraphIndent } } : {}) }
      : { kind: 'table', rows: block.rows.map((row) => [...row]) },
  )
}

export function reviewText(block: SourceBlock): string {
  return block.kind === 'paragraph' ? block.text : block.rows.flat().join('\n')
}

export function isReviewableBlock(source: SourceBlock, draft: SourceBlock): boolean {
  if (source.kind !== draft.kind) return false
  if (source.kind === 'table') return true
  return source.text.trim().length > 0 || (draft.kind === 'paragraph' && draft.text.trim().length > 0)
}

export function isBlockEdited(draft: SourceBlock, original: SourceBlock): boolean {
  if (draft.kind !== original.kind) return true
  if (draft.kind === 'paragraph' && original.kind === 'paragraph') return draft.text !== original.text
  if (draft.kind === 'table' && original.kind === 'table') {
    return draft.rows.some((row, r) => row.some((cell, c) => cell !== original.rows[r]?.[c]))
  }
  return true
}

export function visibleReviewIndices(args: ReviewQuery): number[] {
  const needle = args.query.trim().toLocaleLowerCase()
  const out: number[] = []
  for (let i = 0; i < args.source.length; i += 1) {
    const source = args.source[i]
    const draft = args.draft[i]
    const original = args.original[i]
    if (!source || !draft || !original || !isReviewableBlock(source, draft)) continue
    const edited = isBlockEdited(draft, original)
    const reviewed = args.reviewed.has(i)
    if (args.filter === 'edited' && !edited) continue
    if (args.filter === 'reviewed' && !reviewed) continue
    if (args.filter === 'needs-review' && reviewed) continue
    if (args.filter === 'issues' && !args.issueBlocks?.has(i)) continue
    if (needle && !`${reviewText(source)}\n${reviewText(draft)}`.toLocaleLowerCase().includes(needle)) continue
    out.push(i)
  }
  return out
}

export function replaceParagraphText(blocks: SourceBlock[], blockIndex: number, value: string): SourceBlock[] {
  const next = cloneBlocks(blocks)
  const block = next[blockIndex]
  if (!block || block.kind !== 'paragraph') throw new Error('Expected paragraph review block')
  block.text = value
  return next
}

export function replaceTableCell(
  blocks: SourceBlock[],
  blockIndex: number,
  rowIndex: number,
  cellIndex: number,
  value: string,
): SourceBlock[] {
  const next = cloneBlocks(blocks)
  const block = next[blockIndex]
  if (!block || block.kind !== 'table' || block.rows[rowIndex]?.[cellIndex] === undefined) {
    throw new Error('Expected table review cell')
  }
  block.rows[rowIndex][cellIndex] = value
  return next
}

export function revertBlock(blocks: SourceBlock[], original: SourceBlock[], blockIndex: number): SourceBlock[] {
  const next = cloneBlocks(blocks)
  const source = original[blockIndex]
  if (!source) throw new Error('Missing original review block')
  next[blockIndex] = cloneBlocks([source])[0]
  return next
}

/** Put a fresh machine draft into one row. It replaces both the working draft
 * and that row's original, so the row reads as an unedited machine draft and
 * "revert row" returns to the new draft, not the one it replaced. */
export function applyRowRetranslation(
  blocks: SourceBlock[],
  original: SourceBlock[],
  blockIndex: number,
  fresh: SourceBlock,
): { draft: SourceBlock[]; original: SourceBlock[] } {
  const current = blocks[blockIndex]
  if (!current || !original[blockIndex]) throw new Error('Missing review block')
  if (current.kind !== fresh.kind) throw new Error('Re-translated block changed kind')
  const draft = cloneBlocks(blocks)
  const nextOriginal = cloneBlocks(original)
  draft[blockIndex] = cloneBlocks([fresh])[0]
  nextOriginal[blockIndex] = cloneBlocks([fresh])[0]
  return { draft, original: nextOriginal }
}

export function revertTableCell(
  blocks: SourceBlock[],
  original: SourceBlock[],
  blockIndex: number,
  rowIndex: number,
  cellIndex: number,
): SourceBlock[] {
  const originalBlock = original[blockIndex]
  if (!originalBlock || originalBlock.kind !== 'table' || originalBlock.rows[rowIndex]?.[cellIndex] === undefined) {
    throw new Error('Missing original table review cell')
  }
  return replaceTableCell(blocks, blockIndex, rowIndex, cellIndex, originalBlock.rows[rowIndex][cellIndex])
}

import type { Ext } from './file-meta'
import type { SourceBlock } from './document-extract'
import type { LangPair } from './langs'

/** Proof-card rows include passthroughs; progress counts engine work only. */
export function countTranslatables(blocks: SourceBlock[]): number {
  return blocks.reduce((n, block) => n + (block.kind === 'paragraph' ? 1 : block.rows.reduce((m, row) => m + row.length, 0)), 0)
}

export type JobStatus =
  | 'parsing' | 'ready' | 'translating' | 'paused-offline' | 'error' | 'done'

export interface Job {
  id: string
  file: File
  /** User-editable document name without the language-pair suffix or extension. */
  outputBase: string
  ext: Ext
  sizeBytes: number
  thumb: string | null
  status: JobStatus
  blocks: SourceBlock[] | null
  pair: LangPair | null
  progress: { done: number; total: number }
  /** flat-index → translation; accumulates from engine onItem, replayed on resume */
  translated: Map<number, string>
  error: string | null
}

export const MAX_CONCURRENT = 2

export function createQueue(max: number, worker: (job: Job) => Promise<void>) {
  const pending: Job[] = []
  let active = 0
  const pump = () => {
    while (active < max && pending.length) {
      const job = pending.shift()!
      active++
      // each worker catches its own failure so a sibling can never be blocked
      Promise.resolve(worker(job)).catch(() => {}).finally(() => {
        active--
        pump()
      })
    }
  }
  return {
    add(job: Job) { pending.push(job); pump() },
    activeCount() { return active },
  }
}

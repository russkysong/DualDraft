import type { SourceBlock } from './document-extract'
import { normalizeLang, type LangPair } from './langs'
import { cloneBlocks } from './review-model'
import type { MtModeChoice } from './storage'
import type { IndentationMode } from './indentation'

const DB_NAME = 'dualdraft-review'
const STORE_NAME = 'active-review'
const ACTIVE_KEY = 'active'

export const RECOVERY_TTL_MS = 86_400_000

export interface ReviewRecoveryInput {
  fileName: string
  outputBase: string
  pair: LangPair
  sourceBlocks: SourceBlock[]
  draftBlocks: SourceBlock[]
  originalDraftBlocks: SourceBlock[]
  reviewed: number[]
  /** Optional for compatibility with existing version-1 recovery records. */
  mtMode?: MtModeChoice
  indentation?: IndentationMode
}

export interface ReviewRecoveryRecord extends ReviewRecoveryInput {
  version: 1
  createdAt: number
  expiresAt: number
}

export function newRecoveryRecord(input: ReviewRecoveryInput, now = Date.now()): ReviewRecoveryRecord {
  return {
    version: 1,
    createdAt: now,
    expiresAt: now + RECOVERY_TTL_MS,
    fileName: input.fileName,
    outputBase: input.outputBase,
    mtMode: input.mtMode ?? 'quality',
    indentation: input.indentation ?? 'original',
    pair: { ...input.pair },
    sourceBlocks: cloneBlocks(input.sourceBlocks),
    draftBlocks: cloneBlocks(input.draftBlocks),
    originalDraftBlocks: cloneBlocks(input.originalDraftBlocks),
    reviewed: [...input.reviewed],
  }
}

export function isRecoveryExpired(record: ReviewRecoveryRecord, now = Date.now()): boolean {
  return now >= record.expiresAt
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'))
  })
}

function openReviewDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'))
  })
}

function isRecoveryRecord(value: unknown): value is ReviewRecoveryRecord {
  if (!value || typeof value !== 'object') return false
  const record = value as Partial<ReviewRecoveryRecord>
  return record.version === 1
    && typeof record.createdAt === 'number'
    && typeof record.expiresAt === 'number'
    && typeof record.fileName === 'string'
    && typeof record.outputBase === 'string'
    && (record.mtMode === undefined || record.mtMode === 'fast' || record.mtMode === 'quality')
    && (record.indentation === undefined || record.indentation === 'original' || record.indentation === 'none')
    && !!record.pair
    && normalizeLang(record.pair.source) !== null
    && normalizeLang(record.pair.target) !== null
    && Array.isArray(record.sourceBlocks)
    && Array.isArray(record.draftBlocks)
    && Array.isArray(record.originalDraftBlocks)
    && Array.isArray(record.reviewed)
    && record.reviewed.every(Number.isInteger)
}

export async function saveReviewRecovery(record: ReviewRecoveryRecord): Promise<'saved' | 'unavailable'> {
  if (typeof indexedDB === 'undefined') return 'unavailable'
  let db: IDBDatabase | null = null
  try {
    db = await openReviewDb()
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).put(record, ACTIVE_KEY)
    await transactionDone(transaction)
    return 'saved'
  } catch {
    return 'unavailable'
  } finally {
    db?.close()
  }
}

export async function loadReviewRecovery(now = Date.now()): Promise<ReviewRecoveryRecord | null> {
  if (typeof indexedDB === 'undefined') return null
  let db: IDBDatabase | null = null
  try {
    db = await openReviewDb()
    const transaction = db.transaction(STORE_NAME, 'readonly')
    const value = await requestResult(transaction.objectStore(STORE_NAME).get(ACTIVE_KEY))
    await transactionDone(transaction)
    if (!isRecoveryRecord(value)) return null
    if (isRecoveryExpired(value, now)) {
      db.close()
      db = null
      await clearReviewRecovery()
      return null
    }
    const source = normalizeLang(value.pair.source)
    const target = normalizeLang(value.pair.target)
    if (!source || !target) return null
    return { ...value, pair: { source, target } }
  } catch {
    return null
  } finally {
    db?.close()
  }
}

export async function clearReviewRecovery(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  let db: IDBDatabase | null = null
  try {
    db = await openReviewDb()
    const transaction = db.transaction(STORE_NAME, 'readwrite')
    transaction.objectStore(STORE_NAME).delete(ACTIVE_KEY)
    await transactionDone(transaction)
  } catch {
    /* Recovery is optional; clearing failure never blocks the app. */
  } finally {
    db?.close()
  }
}

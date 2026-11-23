import assert from 'node:assert/strict'
import test from 'node:test'
import { isRecoveryExpired, newRecoveryRecord, RECOVERY_TTL_MS } from '../../src/review-storage.ts'

test('new recovery records expire exactly 24 hours after creation', () => {
  const now = Date.UTC(2026, 6, 10, 12)
  const record = newRecoveryRecord({
    fileName: 'contract.txt',
    outputBase: 'contract',
    pair: { source: 'kr', target: 'en' },
    sourceBlocks: [{ kind: 'paragraph', text: '원문' }],
    draftBlocks: [{ kind: 'paragraph', text: 'draft' }],
    originalDraftBlocks: [{ kind: 'paragraph', text: 'draft' }],
    reviewed: [0],
  }, now)
  assert.equal(record.version, 1)
  assert.equal(record.expiresAt, now + RECOVERY_TTL_MS)
  assert.equal(isRecoveryExpired(record, record.expiresAt - 1), false)
  assert.equal(isRecoveryExpired(record, record.expiresAt), true)
})

test('recovery retains Fast provenance independently of later settings changes', () => {
  const record = newRecoveryRecord({
    fileName: 'draft.txt', outputBase: 'draft', pair: { source: 'en', target: 'kr' },
    sourceBlocks: [{ kind: 'paragraph', text: 'Source' }],
    draftBlocks: [{ kind: 'paragraph', text: '초안' }],
    originalDraftBlocks: [{ kind: 'paragraph', text: '초안' }],
    reviewed: [], mtMode: 'fast',
  })
  assert.equal(record.mtMode, 'fast')
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { assertPdfWorkBudget, raceWithTimeout } from '../../src/pdf-limits.ts'
import { setSizeEntitlement } from '../../src/size-tiers.ts'

test('raceWithTimeout returns a resolved value', async () => {
  assert.equal(await raceWithTimeout(Promise.resolve(7), 50, 'slow'), 7)
})

test('raceWithTimeout rejects a hanging promise', async () => {
  await assert.rejects(
    () => raceWithTimeout(new Promise(() => {}), 20, 'PDF page text timed out'),
    /PDF page text timed out/,
  )
})

test('PDF page budget rejects over Free Hosted cap', () => {
  setSizeEntitlement('free_hosted')
  assert.throws(
    () => assertPdfWorkBudget({ pages: 21, textItems: 0, blocks: 0 }),
    /Free Hosted.*PDF pages/,
  )
})

test('PDF page budget rejects over elevated cap', () => {
  setSizeEntitlement('elevated')
  assert.throws(
    () => assertPdfWorkBudget({ pages: 501, textItems: 0, blocks: 0 }),
    /too many pages/,
  )
})

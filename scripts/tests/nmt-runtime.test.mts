import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { needsNmt } from '../fixtures/private-parts.mts'

test('NMT runtime preserves context and rejects incomplete inference', needsNmt, () => {
  const result = spawnSync('python3', [fileURLToPath(new URL('../devtools/nmt_runtime_check.py', import.meta.url))],
    { encoding: 'utf8', timeout: 15_000 })
  assert.equal(result.status, 0, result.stdout + result.stderr)
})

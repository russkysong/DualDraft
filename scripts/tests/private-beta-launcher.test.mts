import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { needsPackaging } from '../fixtures/private-parts.mts'

test('beta launcher and archive safety regressions', needsPackaging, () => {
  const path = join(dirname(fileURLToPath(import.meta.url)), '../devtools/private_beta_launcher_check.py')
  const result = spawnSync('python3', ['-B', path], { encoding: 'utf8', timeout: 30_000 })
  assert.equal(result.status, 0, result.stderr || result.stdout)
})

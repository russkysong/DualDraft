import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  baseModelInstalled,
  ollamaNames,
  rewriteModelfile,
} from '../../engine/setup.mjs'

const root = dirname(fileURLToPath(import.meta.url))

test('rewriteModelfile replaces the FROM line and leaves the rest', () => {
  const source = 'FROM qwen3.5:9b\nSYSTEM stay\n'
  assert.equal(rewriteModelfile(source, 'qwen3.5:9b-custom'), 'FROM qwen3.5:9b-custom\nSYSTEM stay\n')
})

test('base model match accepts the tag and rejects a different suffix', () => {
  const names = ollamaNames('NAME ID SIZE\nqwen3.5:9b abc 5GB\nqwen3.5:9b-mlx def 8GB\n')
  assert.equal(baseModelInstalled(names, 'qwen3.5:9b'), true)
  assert.equal(baseModelInstalled(names, 'qwen3.5:9b-mlx'), true)
  assert.equal(baseModelInstalled(['qwen3.5:9b:latest'], 'qwen3.5:9b'), true)
  assert.equal(baseModelInstalled(['qwen3.5:9b-mlx'], 'qwen3.5:9b'), false)
})

test('bash setup still delegates to node', () => {
  const text = readFileSync(join(root, '../../engine/setup.sh'), 'utf8')
  assert.match(text, /exec node/)
  assert.match(text, /setup\.mjs/)
})

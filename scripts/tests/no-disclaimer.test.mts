/**
 * Owner rule (AGENTS.md, 2026-10-13): disclaimer-type safeguards are banned in
 * every file, surface and output. This guard fails if one comes back.
 *
 * It reads the working-tree copy of every tracked file, so a local run also
 * covers the private overlay versions. Skipped: the AGENTS.md files that state
 * the rule, legal-source fixtures (real document text), and this file.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const BANNED: RegExp[] = [
  /not\s+legal\s+advice/i,
  /(educational|study)\s+(use|purposes?)\s+only/i,
  /for\s+study\s+only/i,
  /study\s+aid\s+only/i,
  /(consult|ask|see|route\s+to)\s+(a|an|your)\s+(licensed\s+|qualified\s+)?(attorney|lawyer)/i,
  /not\s+a\s+substitute\s+for\s+(a\s+)?(lawyer|professor|attorney)/i,
  /always\s+verify/i,
  /\bunverified\b/i,
  /attorney[-\s](approved|review|sign[-\s]?off)/i,
  /review\s+before\s+use/i,
]

const SKIP = [/(^|\/)AGENTS\.md$/, /^scripts\/fixtures\//, /^scripts\/no-disclaimer\.test\.mts$/]
const TEXT = /\.(ts|mts|js|mjs|svelte|html|css|md|json|toml|yml|yaml|sh|txt)$|(^|\/)(LICENSE|NOTICE|Modelfile)$/

test('no banned disclaimer wording in tracked files', () => {
  const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && TEXT.test(f) && !SKIP.some((s) => s.test(f)) && existsSync(f))
  const hits: string[] = []
  for (const f of files) {
    const lines = readFileSync(f, 'utf8').split('\n')
    lines.forEach((line, i) => {
      for (const re of BANNED) if (re.test(line)) hits.push(`${f}:${i + 1}: ${re.source}`)
    })
  }
  assert.deepEqual(hits, [], `banned disclaimer wording found:\n${hits.join('\n')}`)
})

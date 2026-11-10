import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { describeLocation, plural } from '../src/qa-checks.ts'

const workspace = readFileSync(new URL('../src/ReviewWorkspace.svelte', import.meta.url), 'utf8')

test('location text counts rows, columns and characters from one', () => {
  assert.equal(
    describeLocation({ blockIndex: 12, cell: { row: 1, col: 2 }, side: 'target', start: 0, end: 5 }),
    'table row 2, column 3 · draft, character 1',
  )
  assert.equal(
    describeLocation({ blockIndex: 0, side: 'source', start: 4, end: 17 }),
    'source, character 5',
  )
  assert.match(workspace, /return describeLocation\(issue\.location\)/)
})

test('counts use the singular for one', () => {
  assert.equal(plural(1, 'error'), '1 error')
  assert.equal(plural(0, 'error'), '0 errors')
  assert.equal(plural(2, 'note'), '2 notes')
  assert.match(workspace, /\{plural\(severityCounts\.error, 'error'\)\}/)
  assert.doesNotMatch(workspace, /\{severityCounts\.error\} errors/)
})

test('count changes go to a polite live region outside the collapsed panel', () => {
  const live = workspace.indexOf('role="status" aria-live="polite" aria-atomic="true">{announcedCounts}</p>')
  assert.ok(live > workspace.indexOf('</details>'), 'live region sits after </details>')
  assert.match(workspace, /announcedCounts = `Checks: \$\{next\}`/)
})

test('config errors are settled and keyed, so a kept error is not announced again', () => {
  assert.match(workspace, /\{#each shownGlossaryErrors as error \(errorKey\(error\)\)\}/)
  assert.match(workspace, /\{#each shownPatternErrors as error \(errorKey\(error\)\)\}/)
  assert.doesNotMatch(workspace, /\{#each glossary\.errors as error\}/)
  assert.match(workspace, /aria-describedby=\{shownGlossaryErrors\.length > 0 \? 'qa-glossary-errors' : undefined\}/)
  assert.match(workspace, /aria-describedby=\{shownPatternErrors\.length > 0 \? 'qa-pattern-errors' : undefined\}/)
})

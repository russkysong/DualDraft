import assert from 'node:assert/strict'
import test from 'node:test'
import { sourceRunStyle } from '../../src/source-format.ts'
import { buildBilingualHtml } from '../../src/bilingual-html.ts'
import type { SourceBlock } from '../../src/document-extract.ts'
import { needsRules } from '../fixtures/private-parts.mts'

const pair = { source: 'en', target: 'kr' } as const
test('safe source run styles retain emphasis without allowing arbitrary CSS', () => {
  const style = sourceRunStyle({ text: 'Important', b: true, i: true, u: true, strike: true, highlight: 'yellow', color: '112233', vert: 'super' })
  for (const value of ['font-weight:700', 'font-style:italic', 'underline line-through', 'background-color:#FFFF00', 'color:#112233', 'vertical-align:super']) assert.ok(style.includes(value))
  assert.equal(sourceRunStyle({ text: 'x', color: 'red;background:url(https://bad.invalid)', highlight: 'url(javascript:bad)' }), '')
  assert.equal(sourceRunStyle({ text: 'x', highlight: 'constructor' }), '')
})

test('HTML keeps source emphasis, alignment, markers and hard line breaks; ambiguous target highlight stays off', needsRules, () => {
  const source: SourceBlock[] = [{ kind: 'paragraph', text: 'First\nSecond', marker: '2.', align: 'center', runs: [{ text: 'First\n', b: true, highlight: 'yellow' }, { text: 'Second', i: true }] }]
  const target: SourceBlock[] = [{ kind: 'paragraph', text: '첫째\n둘째' }]
  const html = buildBilingualHtml(source, pair, target)
  const left = html.match(/<td class="src">([\s\S]*?)<\/td>/)![1]
  const right = html.match(/<td class="tgt">([\s\S]*?)<\/td>/)![1]
  assert.match(left, /text-align:center/)
  assert.match(left, /font-weight:700/)
  assert.match(left, /background-color:#FFFF00/)
  assert.match(left, /First<br>/)
  assert.match(right, /text-align:center/)
  assert.match(right, /첫째<br>둘째/)
  assert.doesNotMatch(right, /font-weight:700|background-color/)
  assert.equal((html.match(/2\. /g) ?? []).length, 2)
})

test('paired HTML tables pad ragged rows and blank skeleton targets without losing source cells', needsRules, () => {
  const source: SourceBlock[] = [{ kind: 'table', rows: [['A', 'B'], ['End-904217']] }]
  const html = buildBilingualHtml(source, pair)
  const rows = [...html.matchAll(/<tr data-paired-row="\d+">([\s\S]*?)<\/tr>/g)]
  assert.equal(rows.length, 2)
  for (const row of rows) assert.equal((row[1].match(/<td\b/g) ?? []).length, 5)
  assert.match(rows[1][1], /End-904217/)
  assert.match(html, /overflow-wrap:\s*anywhere/)
  assert.match(html, /table-layout:\s*fixed/)
})

test('HTML pins all three outer columns even when the first block is a table', needsRules, () => {
  const html = buildBilingualHtml([{ kind: 'table', rows: [['First table']] }, { kind: 'paragraph', text: 'Later paragraph' }], pair)
  const cols = html.match(/<table class="bilingual"><colgroup>([\s\S]*?)<\/colgroup>/)?.[1] ?? ''
  assert.equal((cols.match(/<col\b/g) ?? []).length, 3)
  assert.match(cols, /width:2\.49\d+%/)
})

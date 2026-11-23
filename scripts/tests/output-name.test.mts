import assert from 'node:assert/strict'
import test from 'node:test'
import { initialOutputBase, outputFileName } from '../../src/output-name.ts'

test('initialOutputBase removes known source and generated suffixes', () => {
  assert.equal(initialOutputBase('Contract.final.DOCX'), 'Contract.final')
  assert.equal(initialOutputBase('report.en-kr.bilingual.pdf'), 'report')
  assert.equal(initialOutputBase('briefing.kr-ru.skeleton.docx'), 'briefing')
  assert.equal(initialOutputBase('Contract.en-kr.fast.docx'), 'Contract')
  assert.equal(initialOutputBase('Contract.en-kr.docx.docx'), 'Contract')
})

test('initialOutputBase sanitizes unsafe and empty names', () => {
  assert.equal(initialOutputBase('Budget: Q3 / final?.pdf'), 'Budget Q3 final')
  assert.equal(initialOutputBase(' .. / : '), 'translated-document')
})

test('outputFileName appends the product language pair and kind', () => {
  const pair = { source: 'kr', target: 'ru' } as const
  assert.equal(outputFileName('Contract', pair), 'Contract.kr-ru.docx')
  assert.equal(outputFileName('Contract', pair, 'skeleton'), 'Contract.kr-ru.skeleton.docx')
  assert.equal(outputFileName('Contract', pair, 'fast'), 'Contract.kr-ru.fast.docx')
})

test('outputFileName never stacks .docx.docx when base already has an extension', () => {
  const pair = { source: 'en', target: 'kr' } as const
  assert.equal(outputFileName('Contract.en-kr.docx', pair, 'fast'), 'Contract.en-kr.fast.docx')
  assert.equal(outputFileName('Contract.en-kr.fast.docx', pair, 'translation'), 'Contract.en-kr.docx')
})

test('outputFileName honors the output format extension', () => {
  const pair = { source: 'kr', target: 'en' } as const
  assert.equal(outputFileName('Form', pair, 'translation', 'html'), 'Form.kr-en.html')
  assert.equal(outputFileName('Form', pair, 'translation', 'docx'), 'Form.kr-en.docx')
})

test('initialOutputBase strips an .html source suffix', () => {
  assert.equal(initialOutputBase('page.HTML'), 'page')
  assert.equal(initialOutputBase('notes.htm'), 'notes')
})

test('initialOutputBase strips a .md source suffix', () => {
  assert.equal(initialOutputBase('brief.md'), 'brief')
  assert.equal(initialOutputBase('notes.markdown'), 'notes')
})

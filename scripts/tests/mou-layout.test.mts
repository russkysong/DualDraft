// Public part of the bilingual-MOU checks: signature detection, defined terms,
// local quote marks, bold/underline/blank transfer, and mixed Latin/Cyrillic
// words in review. The .docx/HTML layout half (widths, footer, w:lang) needs
// the private format overlay: mou-layout-docx.test.mts.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { SourceBlock } from '../../src/document-extract.ts'
import { definedTerms } from '../../src/glossary.ts'
import { localizeQuotes } from '../../src/quotes.ts'
import { mixedScriptWords, reviewIssues } from '../../src/review-checks.ts'
import { bilingualLabel, findSignatureBlocks } from '../../src/signature-block.ts'
import { translatedFormatRuns } from '../../src/source-format.ts'

const EN_RU = { source: 'en', target: 'ru' } as const

const SIGNATURE: SourceBlock[] = [
  { kind: 'paragraph', text: 'IN WITNESS WHEREOF, the Parties have caused this MOU to be executed by their duly authorized representatives as of the date first written above.' },
  { kind: 'paragraph', text: 'ACME MOTORS CO.' },
  { kind: 'paragraph', text: '__________________________' },
  { kind: 'paragraph', text: 'Title: Senior Vice President' },
  { kind: 'paragraph', text: 'Name: Alex Roe' },
  { kind: 'paragraph', text: 'NORTHWIND LTD.' },
  { kind: 'paragraph', text: '__________________________' },
  { kind: 'paragraph', text: 'Title: Chairman' },
  { kind: 'paragraph', text: 'Name: John Doe' },
]

test('signature block is found as two parties after the witness clause', () => {
  const sigs = findSignatureBlocks(SIGNATURE)
  assert.equal(sigs.length, 1)
  assert.deepEqual([sigs[0]!.start, sigs[0]!.end, sigs[0]!.parties.length], [1, 9, 2])
  const labels = sigs[0]!.parties.flatMap(party => party.lines.filter(line => line.label).map(line => bilingualLabel(line, 'ru')))
  assert.deepEqual(labels, ['Title / Должность', 'Name / Ф.И.О.', 'Title / Должность', 'Name / Ф.И.О.'])
  assert.equal(sigs[0]!.parties[0]!.lines.at(-1)!.value, 'Alex Roe')
})

test('bold and underline carry into the translation', () => {
  const title: SourceBlock = { kind: 'paragraph', text: 'MEMORANDUM OF UNDERSTANDING', runs: [{ text: 'MEMORANDUM OF UNDERSTANDING', b: true, u: true }] }
  assert.deepEqual(translatedFormatRuns(title, 'МЕМОРАНДУМ О ВЗАИМОПОНИМАНИИ'), [{ text: 'МЕМОРАНДУМ О ВЗАИМОПОНИМАНИИ', b: true, u: true }])

  const party: SourceBlock = { kind: 'paragraph', text: '', runs: [{ text: 'Acme Motors Co.', b: true, u: true }, { text: ', a company organized under the laws of Korea' }] }
  assert.deepEqual(translatedFormatRuns(party, '«Акме Моторс Ко.» (Acme Motors Co.), компания, учрежденная по законам Кореи'), [
    { text: '«Акме Моторс Ко.» (Acme Motors Co.)', b: true, u: true },
    { text: ', компания, учрежденная по законам Кореи' },
  ])

  const heading: SourceBlock = { kind: 'paragraph', text: '', runs: [{ text: '1. Basic Principles', b: true }] }
  assert.deepEqual(translatedFormatRuns(heading, '1. Основные принципы'), [{ text: '1. Основные принципы', b: true }])

  // An emphasized phrase in mid-sentence has no matched position: left plain.
  const mid: SourceBlock = { kind: 'paragraph', text: '', runs: [{ text: 'The ' }, { text: 'Buyer', b: true }, { text: ' shall pay' }] }
  assert.equal(translatedFormatRuns(mid, 'Покупатель обязан оплатить'), undefined)
})

test('highlighted blanks stay highlighted in the translation, k-th to k-th', () => {
  const pay: SourceBlock = { kind: 'paragraph', text: '', runs: [
    { text: 'Acme shall pay US$ ' }, { text: '[     ]', highlight: 'yellow' }, { text: ' to Northwind by ' }, { text: '[date]', highlight: 'yellow' }, { text: '.' },
  ] }
  assert.deepEqual(translatedFormatRuns(pay, 'Акме оплатит [     ] долларов США компании Нортвинд до [дата].'), [
    { text: 'Акме оплатит ' }, { text: '[     ]', highlight: 'yellow' }, { text: ' долларов США компании Нортвинд до ' },
    { text: '[дата]', highlight: 'yellow' }, { text: '.' },
  ])
  // Only highlighted blanks carry; an unhighlighted one stays plain.
  const one: SourceBlock = { kind: 'paragraph', text: '', runs: [{ text: 'Sign on ' }, { text: '[ ]', highlight: 'yellow' }, { text: ' at [place]' }] }
  assert.deepEqual(translatedFormatRuns(one, 'Подписать [ ] в [место]'), [{ text: 'Подписать ' }, { text: '[ ]', highlight: 'yellow' }, { text: ' в [место]' }])
  // A different number of brackets has no reliable match: left plain.
  assert.equal(translatedFormatRuns(pay, 'Акме оплатит сумму [     ] до указанной даты.'), undefined)
})

test('signature detection leaves notice blocks and prose alone', () => {
  const notice: SourceBlock[] = [
    { kind: 'paragraph', text: 'Notices shall be sent to:' },
    { kind: 'paragraph', text: 'Name: Legal Department' },
    { kind: 'paragraph', text: 'Address: 1 Main Street' },
  ]
  assert.deepEqual(findSignatureBlocks(notice), [])
  const table: SourceBlock[] = [{ kind: 'table', rows: [['ACME MOTORS CO.', 'NORTHWIND LTD.'], ['By: ________', 'By: ________'], ['Name: Alex Roe', 'Name: John Doe']] }]
  const [sig] = findSignatureBlocks(table)
  assert.equal(sig?.parties.length, 2)
  assert.equal(sig?.parties[1]?.lines.at(-1)?.value, 'John Doe')
})

test('a parenthetical definition makes a defined term after two uses', () => {
  const texts = ['This Memorandum of Understanding (the “MOU”) is made today.', 'This “MOU” sets out the terms.']
  assert.deepEqual(definedTerms(texts, 'en'), ['MOU'])
  // Without the parenthetical definition the usual three uses still apply.
  assert.deepEqual(definedTerms(['A “Widget” is sold.', 'The “Widget” ships.'], 'en'), [])
})

test('translations use their own language quote marks', () => {
  assert.equal(localizeQuotes('Меморандум (“МОВ”) и "Новая компания"', 'ru'), 'Меморандум («МОВ») и «Новая компания»')
  assert.equal(localizeQuotes('the «MOU» on a 5" × 7" card', 'en'), 'the “MOU” on a 5" × 7" card')
  assert.equal(localizeQuotes('「민법」과 «계약»', 'kr'), '「민법」과 “계약”')
  assert.equal(localizeQuotes('本覚書（“本MOU”）', 'jp'), '本覚書（「本MOU」）')
})

test('review flags words that mix Latin and Cyrillic letters', () => {
  assert.deepEqual(mixedScriptWords('2. Тermination of the Agreement'), ['Тermination'])
  assert.deepEqual(mixedScriptWords('CОК несет ответственность'), ['CОК'])
  assert.deepEqual(mixedScriptWords('Kia Motors (Киа Моторс)'), [])
  const issues = reviewIssues(
    [{ kind: 'paragraph', text: '2. Тermination' }],
    [{ kind: 'paragraph', text: '2. Расторжение' }],
    EN_RU,
  )
  const script = issues.filter(issue => issue.kind === 'script')
  assert.equal(script.length, 1)
  assert.match(script[0]!.message, /source/)
})

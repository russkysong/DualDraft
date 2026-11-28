import assert from 'node:assert/strict'
import test from 'node:test'
import { definedTerms, quoteStyles, stems, termConsistency } from '../eval/term-consistency.mts'

const pair = { source: 'en', target: 'ru' }

test('quoted capitalized phrases are defined terms; quoted sentences and numbers are not', () => {
  const terms = definedTerms([
    '“Order Form” means the ordering document.',
    'The "Downtime Minutes" are counted monthly.',
    'He said "the provider will respond within one business day after notice".',
    'See "12 months" and "order form".',
  ], 'en')
  assert.deepEqual(terms, ['Order Form', 'Downtime Minutes'])
})

test('Russian case forms of one rendering match by stem', () => {
  assert.deepEqual(stems('форма заказа', 'ru'), stems('формы заказа', 'ru'))
  assert.deepEqual(stems('форме заказу', 'ru'), stems('формой заказа', 'ru'))
  assert.notDeepEqual(stems('заказная форма', 'ru'), stems('форма заказа', 'ru'))
})

test('one consistent rendering in all its cases scores zero off', () => {
  const report = termConsistency({
    pair,
    source: ['“Order Form” means the ordering document.', 'Each Order Form is signed.', 'Under the Order Forms, fees apply.'],
    target: ['«Форма заказа» означает документ.', 'Каждая форма заказа подписывается.', 'По формам заказа взимается плата.'],
  })
  assert.deepEqual(report.terms, [{ term: 'Order Form', units: 3, off: 0 }])
})

test('a second rendering and a missing rendering are both off', () => {
  const report = termConsistency({
    pair,
    source: ['“Order Form” means the ordering document.', 'Each Order Form is signed.', 'The Order Form governs.',
      'Per the Order Form.', 'Any Order Form ends.'],
    target: ['«Форма заказа» означает документ.', 'Каждая форма заказа подписывается.', 'Заказная форма имеет приоритет.',
      'Согласно форме заказа.', 'Любой документ прекращается.'],
  })
  assert.deepEqual(report.terms, [{ term: 'Order Form', units: 5, off: 2 }])
  assert.equal(report.off, 2)
})

test('terms used fewer than three times are not measured', () => {
  const report = termConsistency({ pair, source: ['“Customer” means you.', 'Customer pays.'], target: ['«Клиент» — вы.', 'Клиент платит.'] })
  assert.deepEqual(report.terms, [])
})

test('quote styles are counted per style', () => {
  assert.deepEqual(quoteStyles(['«Форма заказа» и «Клиент»', '“Поставщик”']), { '«»': 2, '“”': 1 })
})

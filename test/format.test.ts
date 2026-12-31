import assert from 'node:assert/strict'
import { test } from 'node:test'
import { duration, pounds, poundsToPence } from '../web/format.ts'

test('typed pounds become exact pence', () => {
  const typed = { '3500': 350000, '£3,500.50': 350050, '19.99': 1999, '0.5': 50, ' 1 000 ': 100000 }
  for (const [text, pence] of Object.entries(typed)) assert.equal(poundsToPence(text), pence)
  for (const text of ['', 'abc', '-5', '1.234', '1e3', '12.', '.']) assert.equal(poundsToPence(text), undefined)
})

test('pence and seconds are shown in plain form', () => {
  assert.deepEqual([pounds(370000), pounds(1999)], ['£3,700', '£19.99'])
  assert.deepEqual([duration(59.9), duration(160), duration(3720)], ['59s', '2m 40s', '1h 2m'])
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newsSince } from '../web/news.ts'
import type { Quote } from '../web/types.ts'

const at = (second: number) => new Date(second * 1000).toISOString()

const quote = {
  role: 'seller',
  lines: [
    { id: 1, description: 'Website', price_pence: 400000, suggested_pence: 350000 },
    { id: 2, description: 'Training', price_pence: 50000, suggested_pence: null },
  ],
  messages: [{ id: 7, line_id: null, sender: 'client', body: 'Hello', created_at: at(30) }],
  history: [
    { id: 1, line_id: 1, actor: 'client', event: 'suggested', old_pence: 400000, new_pence: 300000, created_at: at(5) },
    { id: 2, line_id: 2, actor: 'client', event: 'suggested', old_pence: 50000, new_pence: 40000, created_at: at(10) },
    { id: 3, line_id: 2, actor: 'seller', event: 'rejected', old_pence: 50000, new_pence: 40000, created_at: at(15) },
    { id: 4, line_id: 1, actor: 'client', event: 'suggested', old_pence: 400000, new_pence: 350000, created_at: at(20) },
  ],
} as unknown as Quote

const anchors = (q: Quote, since = 0) => newsSince(q, since * 1000).map((n) => n.anchor)

test('the seller is told about messages and the latest open suggestion on each line', () => {
  assert.deepEqual(anchors(quote), ['line-1', 'message-7'])
  assert.equal(newsSince(quote, 0)[0].text, '£3,500 for Website, now £4,000')
  assert.deepEqual(anchors(quote, 20), ['message-7'])
})

test('a suggestion with a reason is announced once, by its message', () => {
  const reason = { id: 6, line_id: 1, sender: 'client' as const, body: 'My budget is tight', created_at: at(21) }
  assert.deepEqual(anchors({ ...quote, messages: [reason, ...quote.messages] }), ['message-6', 'message-7'])
  assert.deepEqual(anchors({ ...quote, messages: [{ ...reason, created_at: at(12) }] }), ['message-6', 'line-1'])
})

test('the client is not told about their own messages and suggestions', () => {
  assert.deepEqual(anchors({ ...quote, role: 'client' }), [])
})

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

test('the client is told what the seller decided, but not about their own suggestions', () => {
  const client = { ...quote, role: 'client', seller_name: 'Sam' } as Quote
  assert.deepEqual(anchors(client), ['line-2'])
  const latest = (event: string, old_pence: number, new_pence: number) => {
    const decision = { id: 5, line_id: 1, actor: 'seller', event, old_pence, new_pence, created_at: at(40) }
    const { title, text } = newsSince({ ...client, history: [...quote.history, decision] } as Quote, 30_000)[0]
    return `${title}: ${text}`
  }
  assert.equal(latest('approved', 400000, 350000), 'Sam approved your price: Website is now £3,500, was £4,000')
  assert.equal(latest('rejected', 400000, 350000), 'Sam rejected your price: Website stays £4,000')
  assert.equal(latest('countered', 400000, 370000), 'Sam set a new price: Website is now £3,700, was £4,000')
  assert.equal(latest('countered', 400000, 400000), 'Sam kept the price: Website stays £4,000')
  assert.equal(latest('changed', 400000, 420000), 'Sam set a new price: Website is now £4,200, was £4,000')
})

test('prices are not announced after acceptance, but messages are', () => {
  assert.deepEqual(anchors({ ...quote, accepted_at: at(50) }), ['message-7'])
})

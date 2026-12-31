import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { startPostgres } from './postgres.ts'

let postgres: Awaited<ReturnType<typeof startPostgres>>
let db: typeof import('../server/db.ts')
let server: Server
let base: string

before(async () => {
  postgres = await startPostgres()
  process.env.DATABASE_URL = postgres.url
  // db.ts reads DATABASE_URL when it loads, so these imports must come after it is set.
  db = await import('../server/db.ts')
  const { app } = await import('../server/app.ts')
  await db.createTables()
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/quotes`
})

after(async () => {
  server?.closeAllConnections()
  server?.close()
  await db?.pool.end()
  postgres?.stop()
})

type Role = 'seller' | 'client'
const WEBSITE = 0
const TRAINING = 1

// Each test negotiates its own copy of the sample quote: website 4000 pounds, training 500 pounds.
async function openQuote() {
  const dashboard = await fetch(base)
  const cookie = dashboard.headers.get('set-cookie')!.split(';')[0]
  const [{ code }] = await dashboard.json()

  async function send(role: Role, method: string, path: string, body?: unknown) {
    const res = await fetch(`${base}/${code}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(role === 'seller' && { Cookie: cookie }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() }
  }
  const load = async () => (await send('client', 'GET', '')).body
  const ids: number[] = (await load()).lines.map((line: { id: number }) => line.id)

  return {
    ids,
    send,
    load,
    change: (role: Role, line: number, body: object) => send(role, 'PATCH', `/lines/${ids[line]}`, body),
    suggest: (line: number, body: object, role: Role = 'client') =>
      send(role, 'POST', `/lines/${ids[line]}/suggestion`, body),
    decide: (line: number, body: object, role: Role = 'seller') =>
      send(role, 'POST', `/lines/${ids[line]}/decision`, body),
    say: (role: Role, body: object) => send(role, 'POST', '/messages', body),
    accept: (quoteVersion: unknown, role: Role = 'client') => send(role, 'POST', '/accept', { quoteVersion }),
  }
}

const events = (quote: { history: { actor: string; event: string; old_pence: number; new_pence: number }[] }) =>
  quote.history.map((h) => [h.actor, h.event, h.old_pence, h.new_pence])

test('Sam and Sarah agree on 3700 pounds', async () => {
  const q = await openQuote()
  const expect = async (step: Promise<{ status: number; body: any }>, line: number, version: number, total: number) => {
    const { status, body } = await step
    assert.equal(status, 200)
    assert.deepEqual([body.lines[WEBSITE].version, body.version, body.total_pence], [line, version, total])
  }
  await expect(q.send('client', 'GET', ''), 1, 1, 450000)
  await expect(q.suggest(WEBSITE, { lineVersion: 1, pricePence: 350000, note: 'My budget is tight' }), 2, 1, 450000)
  await expect(q.change('seller', WEBSITE, { lineVersion: 2, pricePence: 370000 }), 3, 2, 420000)
  await expect(q.change('client', TRAINING, { lineVersion: 1, included: false }), 3, 3, 370000)
  await expect(q.accept(3), 3, 3, 370000)

  const quote = await q.load()
  assert.ok(quote.accepted_at)
  assert.equal(quote.lines[WEBSITE].suggested_pence, null)
  assert.deepEqual(events(quote), [
    ['client', 'suggested', 400000, 350000],
    ['seller', 'countered', 400000, 370000],
  ])
  assert.equal(quote.messages[0].body, 'My budget is tight')
  assert.equal(quote.messages[0].line_id, q.ids[WEBSITE])
})

test('each side can only do what its role allows', async () => {
  const q = await openQuote()
  await q.suggest(WEBSITE, { lineVersion: 1, pricePence: 390000 })
  const before = await q.load()
  const refused = await Promise.all([
    q.change('client', WEBSITE, { lineVersion: 2, pricePence: 1 }),
    q.decide(WEBSITE, { lineVersion: 2, decision: 'approve' }, 'client'),
    q.decide(WEBSITE, { lineVersion: 2, decision: 'reject' }, 'client'),
    q.change('seller', WEBSITE, { lineVersion: 2, quantity: 2 }),
    q.change('seller', TRAINING, { lineVersion: 1, included: false }),
    q.suggest(WEBSITE, { lineVersion: 2, pricePence: 1 }, 'seller'),
    q.accept(1, 'seller'),
  ])
  assert.deepEqual(refused.map((r) => r.status), Array(7).fill(403))
  assert.deepEqual(await q.load(), before)
})

test('a save with an old line version is refused', async () => {
  const q = await openQuote()
  await q.change('client', WEBSITE, { lineVersion: 1, quantity: 2 })
  await q.suggest(TRAINING, { lineVersion: 1, pricePence: 40000 })
  const before = await q.load()
  const refused = await Promise.all([
    q.change('client', WEBSITE, { lineVersion: 1, quantity: 3 }),
    q.change('client', TRAINING, { lineVersion: 1, included: false }),
    q.change('seller', WEBSITE, { lineVersion: 1, pricePence: 1 }),
    q.suggest(WEBSITE, { lineVersion: 1, pricePence: 1 }),
    q.decide(TRAINING, { lineVersion: 1, decision: 'approve' }),
    q.decide(TRAINING, { lineVersion: 1, decision: 'reject' }),
  ])
  assert.deepEqual(refused.map((r) => r.status), Array(6).fill(409))
  assert.deepEqual(await q.load(), before)
})

test('the seller cannot approve or counter a suggestion that changed a moment earlier', async () => {
  const q = await openQuote()
  await q.suggest(WEBSITE, { lineVersion: 1, pricePence: 390000 })
  await q.suggest(WEBSITE, { lineVersion: 2, pricePence: 100000 })
  assert.equal((await q.decide(WEBSITE, { lineVersion: 2, decision: 'approve' })).status, 409)
  assert.equal((await q.change('seller', WEBSITE, { lineVersion: 2, pricePence: 395000 })).status, 409)
  const { lines, version } = await q.load()
  assert.deepEqual([lines[WEBSITE].price_pence, lines[WEBSITE].suggested_pence, version], [400000, 100000, 1])
})

test('approving changes the price and rejecting leaves it alone', async () => {
  const q = await openQuote()
  await q.suggest(WEBSITE, { lineVersion: 1, pricePence: 390000 })
  const rejected = (await q.decide(WEBSITE, { lineVersion: 2, decision: 'reject' })).body
  assert.deepEqual([rejected.total_pence, rejected.version, rejected.lines[WEBSITE].suggested_pence], [450000, 1, null])
  assert.equal((await q.decide(WEBSITE, { lineVersion: 3, decision: 'approve' })).status, 409)

  await q.suggest(WEBSITE, { lineVersion: 3, pricePence: 380000 })
  const approved = (await q.decide(WEBSITE, { lineVersion: 4, decision: 'approve' })).body
  assert.deepEqual([approved.total_pence, approved.version, approved.lines[WEBSITE].suggested_pence], [430000, 2, null])
  assert.deepEqual(events(approved), [
    ['client', 'suggested', 400000, 390000],
    ['seller', 'rejected', 400000, 390000],
    ['client', 'suggested', 400000, 380000],
    ['seller', 'approved', 400000, 380000],
  ])
})

test('the seller can change a price without a suggestion', async () => {
  const q = await openQuote()
  const { body } = await q.change('seller', TRAINING, { lineVersion: 1, pricePence: 60000 })
  assert.deepEqual([body.total_pence, body.version], [460000, 2])
  assert.deepEqual(events(body), [['seller', 'changed', 50000, 60000]])
})

test('countering with the current price closes the suggestion and keeps the quote version', async () => {
  const q = await openQuote()
  await q.suggest(WEBSITE, { lineVersion: 1, pricePence: 390000 })
  const { body } = await q.change('seller', WEBSITE, { lineVersion: 2, pricePence: 400000 })
  assert.deepEqual([body.version, body.lines[WEBSITE].suggested_pence, body.lines[WEBSITE].version], [1, null, 3])
})

test('saving the same value again changes no version', async () => {
  const q = await openQuote()
  const before = await q.load()
  assert.equal((await q.change('client', WEBSITE, { lineVersion: 1, quantity: 1 })).status, 200)
  assert.equal((await q.change('client', TRAINING, { lineVersion: 1, included: true })).status, 200)
  assert.equal((await q.change('seller', WEBSITE, { lineVersion: 1, pricePence: 400000 })).status, 200)
  assert.deepEqual(await q.load(), before)
})

test('quantities and optional items change the total', async () => {
  const q = await openQuote()
  assert.equal((await q.change('client', TRAINING, { lineVersion: 1, quantity: 3 })).body.total_pence, 550000)
  assert.equal((await q.change('client', TRAINING, { lineVersion: 2, included: false })).body.total_pence, 400000)
  const { body } = await q.change('client', TRAINING, { lineVersion: 3, included: true })
  assert.deepEqual([body.total_pence, body.version], [550000, 4])
})

test('invalid values are refused and change nothing', async () => {
  const q = await openQuote()
  const before = await q.load()
  const refused = await Promise.all([
    ...[0, -1, 1.5, '2', null, 100001].map((quantity) => q.change('client', WEBSITE, { lineVersion: 1, quantity })),
    ...[-1, 0.5, '1', null, 2147483648].map((pricePence) => q.change('seller', WEBSITE, { lineVersion: 1, pricePence })),
    ...[400000, 400001, -1, 99.5, undefined].map((pricePence) => q.suggest(WEBSITE, { lineVersion: 1, pricePence })),
    q.suggest(WEBSITE, { lineVersion: 1, pricePence: 1, note: ' ' }),
    q.change('client', WEBSITE, { lineVersion: 1, included: false }),
    q.change('client', TRAINING, { lineVersion: 1, included: 'false' }),
    q.change('client', WEBSITE, { quantity: 2 }),
    q.change('client', WEBSITE, { lineVersion: 1 }),
    q.change('client', WEBSITE, { lineVersion: 1, quantity: 2, included: true }),
    q.change('seller', WEBSITE, { lineVersion: 1, description: 'Something else' }),
    q.decide(WEBSITE, { lineVersion: 1, decision: 'maybe' }),
    q.accept(undefined),
    q.accept('1'),
    q.say('client', { body: '   ' }),
    q.say('client', { body: 'x'.repeat(5001) }),
    q.say('client', { body: 'a\0b' }),
    q.say('client', {}),
    q.send('client', 'POST', '/accept'),
  ])
  assert.deepEqual(refused.map((r) => r.status), Array(refused.length).fill(400))
  assert.deepEqual(await q.load(), before)
})

test('a line from another quote cannot be reached', async () => {
  const mine = await openQuote()
  const other = await openQuote()
  const before = await other.load()
  const id = other.ids[WEBSITE]
  const refused = await Promise.all([
    mine.send('seller', 'PATCH', `/lines/${id}`, { lineVersion: 1, pricePence: 1 }),
    mine.send('client', 'POST', `/lines/${id}/suggestion`, { lineVersion: 1, pricePence: 1 }),
    mine.say('client', { body: 'Hello', lineId: id }),
    mine.send('client', 'PATCH', '/lines/abc', { lineVersion: 1, quantity: 2 }),
  ])
  assert.deepEqual(refused.map((r) => r.status), [404, 404, 404, 404])
  assert.deepEqual(await other.load(), before)
})

test('messages and suggestions do not block an acceptance', async () => {
  const q = await openQuote()
  await q.say('client', { body: 'When can you start' })
  await q.say('seller', { body: 'Next week', lineId: q.ids[WEBSITE] })
  await q.suggest(WEBSITE, { lineVersion: 1, pricePence: 390000 })
  const { status, body } = await q.accept(1)
  assert.equal(status, 200)
  assert.deepEqual(body.messages.map((m: { sender: string }) => m.sender), ['client', 'seller'])
  assert.deepEqual([body.total_pence, body.lines[WEBSITE].price_pence, body.lines[WEBSITE].suggested_pence], [450000, 400000, null])
  assert.deepEqual(events(body).at(-1), ['client', 'closed', 400000, 390000])
})

test('accepting fails when the client saw an old quote', async () => {
  const q = await openQuote()
  await q.change('seller', WEBSITE, { lineVersion: 1, pricePence: 500000 })
  assert.equal((await q.accept(1)).status, 409)
  assert.equal((await q.load()).accepted_at, null)
})

test('after acceptance only chat stays open', async () => {
  const q = await openQuote()
  await q.accept(1)
  const refused = await Promise.all([
    q.change('client', WEBSITE, { lineVersion: 1, quantity: 2 }),
    q.change('client', TRAINING, { lineVersion: 1, included: false }),
    q.change('seller', WEBSITE, { lineVersion: 1, pricePence: 1 }),
    q.suggest(WEBSITE, { lineVersion: 1, pricePence: 1 }),
    q.decide(WEBSITE, { lineVersion: 1, decision: 'approve' }),
    q.accept(1),
  ])
  assert.deepEqual(refused.map((r) => r.status), Array(6).fill(409))
  assert.equal((await q.say('seller', { body: 'Here are the next steps' })).status, 200)
  assert.equal((await q.say('client', { body: 'Thank you' })).status, 200)
  assert.equal((await q.load()).total_pence, 450000)
})

test('ten acceptances at once succeed only once', async () => {
  const q = await openQuote()
  const results = await Promise.all(Array.from({ length: 10 }, () => q.accept(1)))
  assert.deepEqual(results.map((r) => r.status).sort(), [200, ...Array(9).fill(409)])
})

test('ten saves of the same line at once succeed only once', async () => {
  const q = await openQuote()
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) => q.change('client', WEBSITE, { lineVersion: 1, quantity: i + 2 })),
  )
  assert.deepEqual(results.map((r) => r.status).sort(), [200, ...Array(9).fill(409)])
  const { lines, version } = await q.load()
  assert.deepEqual([lines[WEBSITE].version, version], [2, 2])
})

test('a price change and an acceptance at the same moment never both succeed', async () => {
  await Promise.all(
    Array.from({ length: 20 }, async () => {
      const q = await openQuote()
      const [price, accept] = await Promise.all([
        q.change('seller', WEBSITE, { lineVersion: 1, pricePence: 999900 }),
        q.accept(1),
      ])
      assert.deepEqual([price.status, accept.status].sort(), [200, 409])
      const quote = await q.load()
      assert.equal(quote.accepted_at !== null, accept.status === 200)
      assert.equal(quote.total_pence, accept.status === 200 ? 450000 : 1049900)
    }),
  )
})

test('unreadable requests and unknown quotes get a clear answer', async () => {
  const headers = { 'Content-Type': 'application/json' }
  const broken = await fetch(`${base}/anything/accept`, { method: 'POST', headers, body: '{' })
  assert.equal(broken.status, 400)
  const unknown = await fetch(`${base}/unknown/accept`, { method: 'POST', headers, body: '{"quoteVersion":1}' })
  assert.equal(unknown.status, 404)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { base, db, listen, openQuote, TRAINING, WEBSITE } from './setup.ts'

type Quote = Awaited<ReturnType<typeof openQuote>>

const row = async (q: Quote) =>
  (await (await fetch(`${base}/api/quotes`, { headers: { Cookie: q.cookie } })).json())[0]
const needsReply = async (q: Quote) => (await row(q)).needs_reply

const dashboard = (q: Quote) => listen(`${base}/ws`, { headers: { Cookie: q.cookie } })
const client = (q: Quote) => listen(`${base}/ws?code=${q.code}`)

test('a client message needs a reply until the seller writes back', async () => {
  const q = await openQuote()
  assert.equal(await needsReply(q), false)
  await q.say('client', { body: 'When can you start' })
  assert.equal(await needsReply(q), true)
  await q.say('seller', { body: 'Next week' })
  assert.equal(await needsReply(q), false)
  await q.say('client', { body: 'Great', lineId: q.ids[WEBSITE] })
  assert.equal(await needsReply(q), true)
})

test('a suggestion needs a reply until the seller decides, which also answers its note', async () => {
  const decisions = [
    (q: Quote) => q.decide(WEBSITE, { lineVersion: 2, decision: 'approve' }),
    (q: Quote) => q.decide(WEBSITE, { lineVersion: 2, decision: 'reject' }),
    (q: Quote) => q.change('seller', WEBSITE, { lineVersion: 2, pricePence: 370000 }),
  ]
  for (const decide of decisions) {
    const q = await openQuote()
    await q.suggest(WEBSITE, { lineVersion: 1, pricePence: 350000, note: 'My budget is tight' })
    assert.equal(await needsReply(q), true)
    assert.equal((await decide(q)).status, 200)
    assert.equal(await needsReply(q), false)
  }
})

test('a decision on one line does not answer other messages', async () => {
  const q = await openQuote()
  await q.say('client', { body: 'When can you start' })
  await q.suggest(WEBSITE, { lineVersion: 1, pricePence: 350000 })
  await q.decide(WEBSITE, { lineVersion: 2, decision: 'reject' })
  assert.equal(await needsReply(q), true)

  const other = await openQuote()
  await other.say('client', { body: 'What does this cover', lineId: other.ids[TRAINING] })
  await other.suggest(WEBSITE, { lineVersion: 1, pricePence: 350000 })
  await other.decide(WEBSITE, { lineVersion: 2, decision: 'approve' })
  assert.equal(await needsReply(other), true)
})

test('writing a message does not answer an open suggestion', async () => {
  const q = await openQuote()
  await q.suggest(WEBSITE, { lineVersion: 1, pricePence: 350000 })
  await q.say('seller', { body: 'Let me think' })
  assert.equal(await needsReply(q), true)
})

test('a message after acceptance still needs a reply', async () => {
  const q = await openQuote()
  await q.accept(1)
  assert.equal(await needsReply(q), false)
  await q.say('client', { body: 'What happens next' })
  assert.equal(await needsReply(q), true)
})

test('the dashboard lists the saved activity of each quote', async () => {
  const q = await openQuote()
  assert.deepEqual((await row(q)).activity, { section: null, pricing_seconds: 0, visits: 0, last_seen_at: null })
  await q.send('client', 'POST', '/activity', { section: 'pricing', start: true })
  const { activity } = await row(q)
  assert.deepEqual([activity.section, activity.visits], ['pricing', 1])
  assert.ok(activity.last_seen_at)
})

test('the dashboard sees its own clients live and nobody else', async () => {
  const [mine, other] = [await openQuote(), await openQuote()]
  const [watching, elsewhere] = [dashboard(mine), dashboard(other)]
  const nobody = (m: any) => m.type === 'presence' && m.online.length === 0
  await Promise.all([watching.until(nobody), elsewhere.until(nobody)])

  const seller = listen(`${base}/ws?code=${mine.code}`, { headers: { Cookie: mine.cookie } })
  await seller.until((m) => m.type === 'presence')
  assert.ok(watching.received.every(nobody), 'the seller does not count as an online client')

  const sarah = client(mine)
  await watching.until((m) => m.type === 'presence' && m.online.length === 1 && m.online[0] === mine.code)
  await mine.send('client', 'POST', '/activity', { section: 'pricing', start: true })
  const { code, activity } = await watching.until((m) => m.type === 'activity')
  assert.deepEqual([code, activity.section], [mine.code, 'pricing'])
  await mine.say('client', { body: 'Hello' })
  await watching.until((m) => m.type === 'quote_changed')

  // A dashboard opened later learns who is already online.
  await dashboard(mine).until((m) => m.type === 'presence' && m.online[0] === mine.code)

  watching.received.length = 0
  sarah.socket.close()
  await watching.until(nobody)
  assert.ok(elsewhere.received.every(nobody))
})

test('a browser without a workspace cannot watch the dashboard', async () => {
  const count = async () => (await db.pool.query('select count(*)::int as n from workspaces')).rows[0].n
  const before = await count()
  assert.equal(await listen(`${base}/ws`).closed, 1008)
  assert.equal(await count(), before)
})

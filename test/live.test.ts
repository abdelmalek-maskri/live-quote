import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { base, db, openQuote, WEBSITE, type Role } from './setup.ts'

type Quote = Awaited<ReturnType<typeof openQuote>>

function listen(url: string, options: ConstructorParameters<typeof WebSocket>[2] = {}) {
  const socket = new WebSocket(url.replace('http', 'ws'), options)
  const received: any[] = []
  let wake = () => {}
  socket.on('message', (data) => {
    received.push(JSON.parse(data.toString()))
    wake()
  })
  const closed = new Promise<number>((resolve) => socket.on('close', resolve))
  async function until(matches: (message: any) => boolean) {
    const signal = AbortSignal.timeout(3000)
    while (!received.some(matches)) {
      await new Promise<void>((resolve, reject) => {
        wake = resolve
        signal.onabort = () => reject(new Error(`Not received. Got ${JSON.stringify(received)}`))
      })
    }
    return received.find(matches)
  }
  return { socket, received, closed, until }
}

const open = (q: Quote, role: Role) =>
  listen(`${base}/ws?code=${q.code}`, { headers: role === 'seller' ? { Cookie: q.cookie } : {} })

const both = (m: any) => m.type === 'presence' && m.seller && m.client

const report = (q: Quote, section: unknown, start: unknown = false, role: Role = 'client') =>
  q.send(role, 'POST', '/activity', { section, start })

// Moves the last report into the past, so tests do not have to wait.
const pass = (q: Quote, seconds: number) =>
  db.pool.query(
    `update visits set last_seen_at = last_seen_at - make_interval(secs => $2)
     where quote_id = (select id from quotes where code = $1)`,
    [q.code, seconds],
  )

const activity = async (q: Quote) => {
  const { section, pricing_seconds, visits } = (await q.send('seller', 'GET', '')).body.activity
  return [section, Math.floor(pricing_seconds), visits]
}

test('each side sees the other arrive and leave', async () => {
  const q = await openQuote()
  const seller = open(q, 'seller')
  await seller.until((m) => m.type === 'presence' && m.seller && !m.client)
  const client = open(q, 'client')
  await Promise.all([seller.until(both), client.until(both)])
  seller.received.length = 0
  client.socket.close()
  await seller.until((m) => m.type === 'presence' && m.seller && !m.client)
})

test('a saved change is announced to both sides and a refused one is not', async () => {
  const q = await openQuote()
  const other = await openQuote()
  const [seller, client, stranger] = [open(q, 'seller'), open(q, 'client'), open(other, 'client')]
  await Promise.all([seller.until(both), client.until(both), stranger.until((m) => m.type === 'presence')])

  await q.suggest(WEBSITE, { lineVersion: 9, pricePence: 1 })
  await q.say('client', { body: 'Hello' })
  const changed = (m: any) => m.type === 'quote_changed'
  await Promise.all([seller.until(changed), client.until(changed)])
  assert.equal(seller.received.filter(changed).length, 1)
  assert.equal(stranger.received.filter(changed).length, 0)
})

test('the seller sees activity live and the client never receives it', async () => {
  const q = await openQuote()
  const [seller, client] = [open(q, 'seller'), open(q, 'client')]
  await Promise.all([seller.until(both), client.until(both)])
  assert.equal((await report(q, 'pricing', true)).status, 204)
  const message = await seller.until((m) => m.type === 'activity')
  assert.deepEqual([message.activity.section, message.activity.visits], ['pricing', 1])
  assert.ok(message.activity.last_seen_at)

  await q.say('seller', { body: 'Hello' })
  await client.until((m) => m.type === 'quote_changed')
  assert.ok(client.received.every((m) => m.type !== 'activity'))
  assert.equal('activity' in (await q.load()), false)
})

test('only visible time on pricing is counted', async () => {
  const q = await openQuote()
  assert.deepEqual(await activity(q), [null, 0, 0])
  await report(q, 'introduction', true)
  await pass(q, 5)
  await report(q, 'pricing')
  assert.deepEqual(await activity(q), ['pricing', 0, 1])
  await pass(q, 5)
  await report(q, 'pricing')
  await pass(q, 3)
  await report(q, 'messages')
  assert.deepEqual(await activity(q), ['messages', 8, 1])

  await report(q, 'pricing')
  await pass(q, 600)
  await report(q, 'pricing', true)
  assert.deepEqual(await activity(q), ['pricing', 8, 1])
  await pass(q, 600)
  await report(q, 'pricing')
  assert.deepEqual(await activity(q), ['pricing', 18, 1])
})

test('a new visit starts after 30 minutes away', async () => {
  const q = await openQuote()
  await report(q, 'pricing', true)
  await pass(q, 29 * 60)
  await report(q, 'introduction', true)
  assert.deepEqual(await activity(q), ['introduction', 0, 1])
  await pass(q, 31 * 60)
  await report(q, 'introduction', true)
  assert.deepEqual(await activity(q), ['introduction', 0, 2])
})

test('two reports at once start only one visit', async () => {
  const q = await openQuote()
  await Promise.all(Array.from({ length: 5 }, () => report(q, 'introduction', true)))
  assert.deepEqual(await activity(q), ['introduction', 0, 1])
})

test('the seller is not tracked and tracking leaves the versions alone', async () => {
  const q = await openQuote()
  const before = await q.load()
  assert.equal((await report(q, 'pricing', true, 'seller')).status, 403)
  assert.deepEqual(await activity(q), [null, 0, 0])
  assert.equal((await report(q, 'footer', true)).status, 400)
  assert.equal((await report(q, 'pricing', 'yes')).status, 400)
  assert.equal((await report(q, 'pricing', true)).status, 204)
  assert.deepEqual(await q.load(), before)
})

test('an unknown quote or another website cannot listen', async () => {
  const q = await openQuote()
  assert.equal(await listen(`${base}/ws?code=unknown`).closed, 1008)
  assert.equal(await listen(`${base}/ws?code=${q.code}`, { origin: 'https://example.com' }).closed, 1008)
  const own = listen(`${base}/ws?code=${q.code}`, { origin: base })
  await own.until((m) => m.type === 'presence')
})

test('a connection that stops answering goes offline', async () => {
  const { attachLive } = await import('../server/live.ts')
  const server = createServer().listen(0)
  const live = attachLive(server, 100)
  try {
    const q = await openQuote()
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ws?code=${q.code}`
    const seller = listen(url, { headers: { Cookie: q.cookie } })
    const silent = listen(url, { autoPong: false })
    await Promise.all([seller.until(both), silent.until(both)])
    seller.received.length = 0
    await seller.until((m) => m.type === 'presence' && !m.client)
    assert.equal(seller.socket.readyState, WebSocket.OPEN)
  } finally {
    live.clients.forEach((socket) => socket.terminate())
    live.close()
    server.close()
  }
})

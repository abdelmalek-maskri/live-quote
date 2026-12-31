import assert from 'node:assert/strict'
import { test } from 'node:test'
import { base, db, openQuote } from './setup.ts'

const GARDEN = {
  title: 'Garden redesign',
  introduction: 'New beds and a patio.\nWork starts in spring.',
  sellerName: 'Ana',
  clientName: 'Tom',
  lines: [
    { description: 'Patio', optional: false, quantity: 1, pricePence: 250050 },
    { description: 'Raised bed', optional: true, quantity: 3, pricePence: 12000 },
  ],
}

async function create(body: unknown, cookie = '') {
  const res = await fetch(`${base}/api/quotes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  })
  return { status: res.status, cookie: res.headers.get('set-cookie'), body: await res.json() }
}

const load = async (code: string, cookie = '') =>
  (await fetch(`${base}/api/quotes/${code}`, { headers: { Cookie: cookie } })).json()

const count = async () =>
  (await db.pool.query('select (select count(*) from quotes) as quotes, (select count(*) from workspaces) as workspaces'))
    .rows[0]

test('a new quote is saved as written and belongs to its seller', async () => {
  const { cookie, code: sample } = await openQuote()
  const { status, body } = await create({ ...GARDEN, title: '  Garden redesign ' }, cookie)
  assert.equal(status, 201)
  assert.ok(body.code.length >= 40)

  const quote = await load(body.code, cookie)
  assert.equal(quote.role, 'seller')
  assert.equal((await load(body.code)).role, 'client')
  assert.deepEqual(
    [quote.title, quote.introduction, quote.seller_name, quote.client_name, quote.version, quote.total_pence],
    ['Garden redesign', GARDEN.introduction, 'Ana', 'Tom', 1, 286050],
  )
  assert.deepEqual(
    quote.lines.map((l: any) => [l.description, l.optional, l.included, l.quantity, l.price_pence, l.version]),
    [
      ['Patio', false, true, 1, 250050, 1],
      ['Raised bed', true, true, 3, 12000, 1],
    ],
  )

  const dashboard = await (await fetch(`${base}/api/quotes`, { headers: { Cookie: cookie } })).json()
  assert.deepEqual(dashboard.map((q: any) => q.code), [body.code, sample])
})

test('a browser without a workspace cannot create a quote and gets no workspace', async () => {
  const before = await count()
  const { status, cookie } = await create(GARDEN)
  assert.deepEqual([status, cookie], [403, null])
  assert.deepEqual(await count(), before)
})

test('an invalid quote is refused and nothing is saved', async () => {
  const { cookie } = await openQuote()
  const before = await count()
  const line = GARDEN.lines[0]
  const withLine = (change: object) => ({ ...GARDEN, lines: [line, { ...line, ...change }] })
  const refused = await Promise.all(
    [
      {},
      { ...GARDEN, title: '  ' },
      { ...GARDEN, title: 'x'.repeat(121) },
      { ...GARDEN, clientName: 5 },
      { ...GARDEN, sellerName: undefined },
      { ...GARDEN, introduction: 'a\0b' },
      { ...GARDEN, lines: [] },
      { ...GARDEN, lines: 'Patio' },
      { ...GARDEN, lines: [null] },
      { ...GARDEN, lines: Array(41).fill(line) },
      withLine({ description: '' }),
      withLine({ optional: 'yes' }),
      withLine({ quantity: 0 }),
      withLine({ quantity: 1.5 }),
      withLine({ pricePence: -1 }),
      withLine({ pricePence: 99.5 }),
      withLine({ pricePence: '100' }),
      withLine({ pricePence: 2147483648 }),
    ].map((body) => create(body, cookie)),
  )
  assert.deepEqual(refused.map((r) => r.status), Array(refused.length).fill(400))
  assert.deepEqual(await count(), before)
})

test('the largest possible quote has an exact total', async () => {
  const { cookie } = await openQuote()
  const line = { description: 'Big', optional: false, quantity: 100000, pricePence: 2147483647 }
  const lines = [...Array(39).fill(line), { ...line, quantity: 99999 }]
  const { body } = await create({ ...GARDEN, lines }, cookie)
  assert.equal(BigInt((await load(body.code)).total_pence), 3999999n * 2147483647n)
})

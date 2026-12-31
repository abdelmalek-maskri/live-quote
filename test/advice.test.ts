import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { base, db, listen, openQuote, TRAINING, WEBSITE } from './setup.ts'

type Quote = Awaited<ReturnType<typeof openQuote>>

// Stands in for OpenAI. Tests in a file run one after another, so each sets the next answer.
let ai: Server
let answer: (request: any) => object | 'never' | number
let requests: any[] = []

before(async () => {
  ai = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const request = JSON.parse(text)
    requests.push({ url: req.url, ...request })
    const reply = answer(request)
    if (reply === 'never') return
    if (typeof reply === 'number') return void res.writeHead(reply).end('{}')
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(reply))
  }).listen(0)
  await new Promise((resolve) => ai.once('listening', resolve))
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(ai.address() as AddressInfo).port}/v1`
  process.env.OPENAI_API_KEY = 'test'
  process.env.AI_MODEL = 'test-model'
})

after(() => {
  ai.closeAllConnections()
  ai.close()
})

const completed = (content: object, status = 'completed') => ({
  id: 'r',
  object: 'response',
  status,
  output: [{ type: 'message', role: 'assistant', content: [content] }],
})
const says = (advice: object) => () => completed({ type: 'output_text', annotations: [], text: JSON.stringify(advice) })
const good = {
  action: 'reply_now',
  reason: 'Sarah asked a question.',
  facts: ['unanswered_message'],
  draft: 'Hi Sarah, we can start next week.',
}

const ask = async (q: Quote, role: 'seller' | 'client' = 'seller') => q.send(role, 'POST', '/advice')

async function askedQuote() {
  const q = await openQuote()
  await q.say('client', { body: 'When can you start' })
  return q
}

test('the seller gets one action with a reason, facts and a draft', async () => {
  const q = await askedQuote()
  requests = []
  answer = says(good)
  const { status, body } = await ask(q)
  assert.equal(status, 200)
  assert.deepEqual(body, {
    source: 'ai',
    title: 'Reply now',
    reason: good.reason,
    facts: ['The client wrote a message that has no reply yet'],
    draft: good.draft,
  })

  const [request] = requests
  assert.equal(request.url, '/v1/responses')
  assert.deepEqual([request.model, request.reasoning, request.store], ['test-model', { effort: 'low' }, false])
  assert.equal(request.text.format.strict, true)
  assert.deepEqual(request.text.format.schema.properties.action.enum, ['reply_now'])
  const input = JSON.parse(request.input)
  assert.deepEqual(Object.keys(input).sort(), ['client', 'facts', 'messages', 'rules', 'seller'])
  assert.deepEqual(input.messages, [{ from: 'client', about: null, text: 'When can you start' }])
})

test('asking changes nothing and sends nothing', async () => {
  const q = await askedQuote()
  answer = says(good)
  const before = await q.load()
  await ask(q)
  assert.deepEqual(await q.load(), before)
})

test('the client cannot ask and never receives advice', async () => {
  const q = await askedQuote()
  const client = listen(`${base}/ws?code=${q.code}`)
  await client.until((m) => m.type === 'presence')
  requests = []
  answer = says(good)
  assert.equal((await ask(q, 'client')).status, 403)
  assert.equal(requests.length, 0)
  await ask(q)
  await q.say('seller', { body: 'Hello' })
  await client.until((m) => m.type === 'quote_changed')
  assert.ok(!JSON.stringify([client.received, await q.load()]).includes('next week'))
})

test('nothing to do means the AI is not called', async () => {
  const q = await openQuote()
  requests = []
  assert.deepEqual((await ask(q)).body, { source: 'none' })
  assert.equal(requests.length, 0)
})

test('a bad AI answer is refused and the first matching rule is shown', async () => {
  const q = await askedQuote()
  const bad: Record<string, typeof answer> = {
    'unknown action': says({ ...good, action: 'give_discount' }),
    'action that did not match': says({ ...good, action: 'call_today' }),
    'unknown fact': says({ ...good, facts: ['unanswered_message', 'rich_client'] }),
    'no facts': says({ ...good, facts: [] }),
    'price in the draft': says({ ...good, draft: 'We can do it for £3,600.' }),
    'empty draft': says({ ...good, draft: ' ' }),
    'wrong shape': says(['reply_now']),
    'not JSON': () => completed({ type: 'output_text', annotations: [], text: 'Reply now!' }),
    refusal: () => completed({ type: 'refusal', refusal: 'No' }),
    'cut off': () => completed({ type: 'output_text', annotations: [], text: JSON.stringify(good) }, 'incomplete'),
    'server error': () => 500,
    'rate limit': () => 429,
  }
  for (const [name, reply] of Object.entries(bad)) {
    answer = reply
    requests = []
    const { status, body } = await ask(q)
    assert.deepEqual([status, body.source, body.title], [200, 'playbook', 'Reply now'], name)
    assert.deepEqual(body.facts, ['The client wrote a message that has no reply yet'], name)
    assert.equal('draft' in body, false, name)
    assert.equal(requests.length, 1, `${name} is not retried`)
  }
})

test('a missing key falls back to the playbook', async () => {
  const q = await askedQuote()
  delete process.env.OPENAI_API_KEY
  try {
    assert.equal((await ask(q)).body.source, 'playbook')
  } finally {
    process.env.OPENAI_API_KEY = 'test'
  }
})

test('the largest percentage drop decides which price rule applies', async () => {
  const q = await openQuote()
  answer = () => 500
  await q.suggest(WEBSITE, { lineVersion: 1, pricePence: 370000, note: 'My budget is tight' })
  // The note is on the line with the suggestion, so the price rule comes first and not "reply now".
  assert.equal((await ask(q)).body.title, 'Counter and ask for something in return')
  await q.suggest(TRAINING, { lineVersion: 1, pricePence: 30000 })
  const { body } = await ask(q)
  assert.equal(body.title, 'Call to discuss what to remove')
  assert.deepEqual(body.facts, ['The client suggested a price 40% lower for "Training"'])
})

test('saved activity and time choose the rule', async () => {
  answer = () => 500
  const change = (q: Quote, sql: string) =>
    db.pool.query(sql, [q.code]).then((result) => assert.ok(result.rowCount))
  const mine = 'quote_id = (select id from quotes where code = $1)'
  const visit = (q: Quote) => q.send('client', 'POST', '/activity', { section: 'pricing', start: true })
  const title = async (q: Quote) => (await ask(q)).body.title

  const silent = await openQuote()
  await visit(silent)
  await change(silent, `update visits set pricing_seconds = 90 where ${mine}`)
  assert.equal(await title(silent), undefined)
  await listen(`${base}/ws?code=${silent.code}`).until((m) => m.type === 'presence')
  assert.equal(await title(silent), 'Offer help in chat')
  await silent.say('client', { body: 'Hello' })
  await silent.say('seller', { body: 'Hi' })
  assert.equal(await title(silent), undefined)

  const returning = await openQuote()
  for (let i = 0; i < 3; i++) {
    await visit(returning)
    await change(returning, `update visits set last_seen_at = last_seen_at - interval '31 minutes' where ${mine}`)
  }
  assert.equal(await title(returning), 'Call today')

  const gone = await openQuote()
  await visit(gone)
  await change(gone, `update visits set last_seen_at = now() - interval '2 days' where ${mine}`)
  assert.equal(await title(gone), 'Send a short follow up')

  const unopened = await openQuote()
  await change(unopened, `update quotes set created_at = now() - interval '3 days' where code = $1`)
  assert.equal(await title(unopened), 'Check that it arrived')

  const accepted = await openQuote()
  await accepted.accept(1)
  assert.equal(await title(accepted), 'Send the next steps')
  await accepted.say('seller', { body: 'We start on Monday' })
  assert.equal(await title(accepted), undefined)
  await accepted.say('client', { body: 'Great, which address' })
  assert.equal(await title(accepted), 'Reply now')
})

test('prices are recognised in many forms', async () => {
  const { containsPrice } = await import('../server/advice.ts')
  for (const text of [
    '£3600', 'for 3,600', 'about 3 600', '3.6k', '50p', '20 quid', 'thirty pounds', 'three thousand', 'EUR 20',
    '10% off', 'ten per cent less', '$5', 'two hundred', '3600.50',
  ]) assert.equal(containsPrice(text), true, text)
  for (const text of ['Can we talk at 3 today?', 'It takes 2 weeks', 'A 15 minute call', 'Hi Sarah, how about Monday?']) {
    assert.equal(containsPrice(text), false, text)
  }
})

test('an AI that takes over 8 seconds is not waited for', async () => {
  const q = await askedQuote()
  answer = () => 'never'
  const started = Date.now()
  const { body } = await ask(q)
  const seconds = (Date.now() - started) / 1000
  assert.deepEqual([body.source, body.title], ['playbook', 'Reply now'])
  assert.ok(seconds >= 7.9 && seconds < 9, `took ${seconds} seconds`)
})

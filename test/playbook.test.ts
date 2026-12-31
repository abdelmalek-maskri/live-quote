import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeFacts, matchingRules, type Situation } from '../server/playbook.ts'

const DAY = 24 * 60 * 60
const quiet: Situation = {
  accepted: false,
  sellerWroteSinceAcceptance: false,
  unansweredMessage: false,
  online: false,
  section: null,
  silentSecondsOnPricing: 0,
  visits: 0,
  clientMessages: 0,
  secondsSinceLastSeen: null,
  secondsSinceCreated: 60,
}
const actions = (change: Partial<Situation>) => matchingRules({ ...quiet, ...change }).map((rule) => rule.action)
const suggest = (pricePence: number, suggestedPence: number) => ({
  suggestion: { line: 'Website', pricePence, suggestedPence },
})

test('each rule matches at its exact limit', () => {
  assert.deepEqual(actions({}), [])
  assert.deepEqual(actions({ accepted: true, visits: 1 }), ['send_next_steps'])
  assert.deepEqual(actions({ unansweredMessage: true }), ['reply_now'])

  assert.deepEqual(actions(suggest(400000, 360000)), ['counter_suggestion'])
  assert.deepEqual(actions(suggest(400000, 359999)), ['discuss_scope'])

  const reading = { online: true, section: 'pricing', visits: 1, secondsSinceLastSeen: 1 }
  assert.deepEqual(actions({ ...reading, silentSecondsOnPricing: 60 }), [])
  assert.deepEqual(actions({ ...reading, silentSecondsOnPricing: 61 }), ['offer_help'])
  assert.deepEqual(actions({ ...reading, silentSecondsOnPricing: 61, section: 'messages' }), [])
  assert.deepEqual(actions({ ...reading, silentSecondsOnPricing: 61, online: false }), [])

  assert.deepEqual(actions({ visits: 2, secondsSinceLastSeen: 60 }), [])
  assert.deepEqual(actions({ visits: 3, secondsSinceLastSeen: 60 }), ['call_today'])
  assert.deepEqual(actions({ visits: 3, secondsSinceLastSeen: 60, clientMessages: 1 }), [])

  assert.deepEqual(actions({ visits: 1, secondsSinceLastSeen: 2 * DAY - 1 }), [])
  assert.deepEqual(actions({ visits: 1, secondsSinceLastSeen: 2 * DAY }), ['follow_up'])
  assert.deepEqual(actions({ secondsSinceCreated: 3 * DAY - 1 }), [])
  assert.deepEqual(actions({ secondsSinceCreated: 3 * DAY }), ['check_arrival'])
})

test('several matches come in order of importance', () => {
  assert.deepEqual(
    actions({ unansweredMessage: true, ...suggest(400000, 350000), visits: 3, secondsSinceLastSeen: 5 * DAY }),
    ['reply_now', 'discuss_scope', 'call_today', 'follow_up'],
  )
})

test('after acceptance only the first two rules apply', () => {
  const busy = { accepted: true, visits: 3, secondsSinceLastSeen: 5 * DAY, secondsSinceCreated: 9 * DAY }
  assert.deepEqual(actions({ ...busy, unansweredMessage: true }), ['send_next_steps', 'reply_now'])
  assert.deepEqual(actions({ ...busy, sellerWroteSinceAcceptance: true }), [])
  assert.deepEqual(actions({ ...busy, sellerWroteSinceAcceptance: true, unansweredMessage: true }), ['reply_now'])
})

test('every matching rule can show its facts, and no fact contains a price', () => {
  const situations: Partial<Situation>[] = [
    { accepted: true, unansweredMessage: true, visits: 1, secondsSinceLastSeen: 60 },
    { ...suggest(400000, 350000), visits: 4, secondsSinceLastSeen: 3 * DAY },
    { ...suggest(400000, 390000), online: true, section: 'pricing', silentSecondsOnPricing: 90, visits: 3, secondsSinceLastSeen: 1 },
    { secondsSinceCreated: 4 * DAY },
  ]
  for (const change of situations) {
    const situation = { ...quiet, ...change }
    const facts = describeFacts(situation)
    for (const rule of matchingRules(situation)) {
      for (const id of rule.facts) assert.ok(facts.some((fact) => fact.id === id), `${rule.action} needs ${id}`)
    }
    assert.ok(!JSON.stringify(facts).match(/4000|3500|3900|£/))
  }
  assert.ok(describeFacts({ ...quiet, ...suggest(400000, 350000) }).some((f) => f.text.includes('12.5% lower for "Website"')))
})

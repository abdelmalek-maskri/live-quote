export type Situation = {
  accepted: boolean
  sellerWroteSinceAcceptance: boolean
  unansweredMessage: boolean
  // The open suggestion with the largest percentage drop.
  suggestion?: { line: string; pricePence: number; suggestedPence: number }
  online: boolean
  section: string | null
  silentSecondsOnPricing: number
  visits: number
  clientMessages: number
  secondsSinceLastSeen: number | null
  secondsSinceCreated: number
}

export type Fact = { id: string; text: string }
export type Rule = { action: string; title: string; when: string; facts: string[] }

const DAY = 24 * 60 * 60

const withinTenPercent = ({ pricePence, suggestedPence }: NonNullable<Situation['suggestion']>) =>
  (pricePence - suggestedPence) * 10 <= pricePence

// In order of importance.
const PLAYBOOK: (Rule & { matches: (s: Situation) => boolean })[] = [
  {
    action: 'send_next_steps',
    title: 'Send the next steps',
    when: 'The client accepted the quote and is waiting to hear what happens now.',
    facts: ['accepted'],
    matches: (s) => s.accepted && !s.sellerWroteSinceAcceptance,
  },
  {
    action: 'reply_now',
    title: 'Reply now',
    when: 'A client message has no reply yet.',
    facts: ['unanswered_message'],
    matches: (s) => s.unansweredMessage,
  },
  {
    action: 'counter_suggestion',
    title: 'Counter and ask for something in return',
    when: 'The suggested price is at most 10 percent lower.',
    facts: ['suggestion'],
    matches: (s) => !s.accepted && !!s.suggestion && withinTenPercent(s.suggestion),
  },
  {
    action: 'discuss_scope',
    title: 'Call to discuss what to remove',
    when: 'The suggested price is more than 10 percent lower.',
    facts: ['suggestion'],
    matches: (s) => !s.accepted && !!s.suggestion && !withinTenPercent(s.suggestion),
  },
  {
    action: 'offer_help',
    title: 'Offer help in chat',
    when: 'The client is online and has been silent on pricing for over 60 seconds.',
    facts: ['online', 'silent_on_pricing'],
    matches: (s) => !s.accepted && s.online && s.section === 'pricing' && s.silentSecondsOnPricing > 60,
  },
  {
    action: 'call_today',
    title: 'Call today',
    when: 'The client has visited at least three times without sending a message.',
    facts: ['visits', 'client_messages'],
    matches: (s) => !s.accepted && s.visits >= 3 && s.clientMessages === 0,
  },
  {
    action: 'follow_up',
    title: 'Send a short follow up',
    when: 'The client opened the quote and has been quiet for two days.',
    facts: ['last_seen'],
    matches: (s) =>
      !s.accepted && !s.online && s.secondsSinceLastSeen !== null && s.secondsSinceLastSeen >= 2 * DAY,
  },
  {
    action: 'check_arrival',
    title: 'Check that it arrived',
    when: 'The client has not opened the quote after three days.',
    facts: ['not_opened'],
    matches: (s) => !s.accepted && s.visits === 0 && s.secondsSinceCreated >= 3 * DAY,
  },
]

export const matchingRules = (situation: Situation): Rule[] =>
  PLAYBOOK.filter((rule) => rule.matches(situation)).map(({ matches, ...rule }) => rule)

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

function ago(seconds: number) {
  if (seconds < 60 * 60) return `${count(Math.floor(seconds / 60), 'minute')} ago`
  if (seconds < 2 * DAY) return `${count(Math.floor(seconds / 3600), 'hour')} ago`
  return `${count(Math.floor(seconds / DAY), 'day')} ago`
}

// The facts say how much lower a suggestion is, not the prices, so the AI has none to repeat.
export function describeFacts(s: Situation): Fact[] {
  const facts: Fact[] = []
  const add = (id: string, text: string) => facts.push({ id, text })
  if (s.accepted) add('accepted', 'The client accepted the quote')
  if (s.unansweredMessage) add('unanswered_message', 'The client wrote a message that has no reply yet')
  if (s.suggestion) {
    const { line, pricePence, suggestedPence } = s.suggestion
    const drop = (100 * (pricePence - suggestedPence)) / pricePence
    add('suggestion', `The client suggested a price ${drop.toFixed(1).replace('.0', '')}% lower for "${line}"`)
  }
  add('online', s.online ? 'The client is online now' : 'The client is offline')
  if (s.online && s.section) add('section', `The client is reading the ${s.section} section`)
  if (s.online && s.section === 'pricing') {
    add('silent_on_pricing', `The client has been on pricing for ${Math.floor(s.silentSecondsOnPricing)} seconds without writing`)
  }
  if (s.visits > 0) add('visits', `The client has visited ${count(s.visits, 'time')}`)
  else add('not_opened', `The client has not opened the quote, which was created ${ago(s.secondsSinceCreated)}`)
  add('client_messages', `The client has sent ${count(s.clientMessages, 'message')}`)
  if (!s.online && s.secondsSinceLastSeen !== null) add('last_seen', `The client was last seen ${ago(s.secondsSinceLastSeen)}`)
  return facts
}

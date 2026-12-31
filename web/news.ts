import { pounds } from './format.ts'
import type { PriceEvent, Quote } from './types.ts'

export type News = { kind: 'message' | 'price'; anchor: string; at: number; title: string; text: string }

function describePrice({ event, old_pence, new_pence }: PriceEvent, line: string, from: string) {
  if (event === 'suggested') {
    return { title: `${from} suggests a new price`, text: `${pounds(new_pence)} for ${line}, now ${pounds(old_pence)}` }
  }
  if (event === 'rejected') return { title: `${from} rejected your price`, text: `${line} stays ${pounds(old_pence)}` }
  if (old_pence === new_pence) return { title: `${from} kept the price`, text: `${line} stays ${pounds(old_pence)}` }
  return {
    title: event === 'approved' ? `${from} approved your price` : `${from} set a new price`,
    text: `${line} is now ${pounds(new_pence)}, was ${pounds(old_pence)}`,
  }
}

// What the other side sent after the given time, oldest first.
export function newsSince(quote: Quote, since: number): News[] {
  const from = quote.role === 'seller' ? quote.client_name : quote.seller_name
  const messages = quote.messages.filter((m) => m.sender !== quote.role)
  const news: News[] = messages.map((m) => ({
    kind: 'message',
    anchor: `message-${m.id}`,
    at: Date.parse(m.created_at),
    title: `New message from ${from}`,
    text: m.body,
  }))
  // Prices are locked after acceptance, so there is nothing left to look at.
  for (const line of quote.accepted_at ? [] : quote.lines) {
    // Only the latest step on a line matters. An answered suggestion or a replaced price is old news.
    const event = quote.history.findLast((e) => e.line_id === line.id)
    if (!event || event.actor === quote.role) continue
    const at = Date.parse(event.created_at)
    // A reason sent with the suggestion is a message on the same line, and one notification is enough.
    const hasReason = messages.some((m) => m.line_id === line.id && Date.parse(m.created_at) >= at)
    if (event.event === 'suggested' && hasReason) continue
    news.push({ kind: 'price', anchor: `line-${line.id}`, at, ...describePrice(event, line.description, from) })
  }
  return news.filter((n) => n.at > since).sort((a, b) => a.at - b.at)
}

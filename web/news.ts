import { pounds } from './format.ts'
import type { Quote } from './types.ts'

export type News = { kind: 'message' | 'suggestion'; anchor: string; at: number; text: string }

// What the other side sent after the given time, oldest first.
export function newsSince(quote: Quote, since: number): News[] {
  const messages = quote.messages.filter((m) => m.sender !== quote.role)
  const news: News[] = messages.map((m) => ({
    kind: 'message',
    anchor: `message-${m.id}`,
    at: Date.parse(m.created_at),
    text: m.body,
  }))
  if (quote.role === 'seller') {
    for (const line of quote.lines) {
      if (line.suggested_pence === null) continue
      const event = quote.history.findLast((e) => e.line_id === line.id && e.event === 'suggested')
      if (!event) continue
      const at = Date.parse(event.created_at)
      // A reason sent with the suggestion is a message on the same line, and one notification is enough.
      if (messages.some((m) => m.line_id === line.id && Date.parse(m.created_at) >= at)) continue
      const text = `${pounds(event.new_pence)} for ${line.description}, now ${pounds(event.old_pence)}`
      news.push({ kind: 'suggestion', anchor: `line-${line.id}`, at, text })
    }
  }
  return news.filter((n) => n.at > since).sort((a, b) => a.at - b.at)
}

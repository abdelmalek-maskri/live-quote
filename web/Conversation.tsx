import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { AdvicePanel } from './Advice.tsx'
import { pounds, when } from './format.ts'
import type { Save } from './LineItem.tsx'
import type { PriceEvent, Quote, Role } from './types.ts'

type Entry = { key: string; at: string; by: Role; about?: string; text: string; isEvent: boolean }

function describe(event: PriceEvent, line: string) {
  const price = pounds(event.new_pence)
  switch (event.event) {
    case 'suggested':
      return `suggested ${price} for ${line}`
    case 'approved':
      return `approved ${price} for ${line}`
    case 'rejected':
      return `rejected ${price} for ${line}`
    case 'countered':
      return `countered with ${price} for ${line}`
    case 'changed':
      return `changed ${line} from ${pounds(event.old_pence)} to ${price}`
    case 'closed':
      return `accepted, which closed the open suggestion of ${price} for ${line}`
  }
}

function entries(quote: Quote): Entry[] {
  const line = (id: number | null) => quote.lines.find((l) => l.id === id)?.description
  const all: Entry[] = [
    ...quote.history.map((event) => ({
      key: `event-${event.id}`,
      at: event.created_at,
      by: event.actor,
      text: describe(event, line(event.line_id) ?? 'this line'),
      isEvent: true,
    })),
    ...quote.messages.map((message) => ({
      key: `message-${message.id}`,
      at: message.created_at,
      by: message.sender,
      about: line(message.line_id),
      text: message.body,
      isEvent: false,
    })),
  ]
  if (quote.accepted_at) {
    all.push({
      key: 'accepted',
      at: quote.accepted_at,
      by: 'client',
      text: `accepted the quote at ${pounds(quote.total_pence)}`,
      isEvent: true,
    })
  }
  return all.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

type Props = { quote: Quote; busy: boolean; save: Save; onRead: () => void }

export function Conversation({ quote, busy, save, onRead }: Props) {
  const [text, setText] = useState('')
  const [about, setAbout] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const other = quote.role === 'seller' ? quote.client_name : quote.seller_name
  const nameOf = (role: Role) =>
    role === quote.role ? 'You' : role === 'seller' ? quote.seller_name : quote.client_name

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && onRead())
    observer.observe(end.current!)
    return () => observer.disconnect()
  }, [onRead, quote.messages.length])

  const list = entries(quote)
  // Each new entry pushes the form down. Keep it on screen while someone is writing in it.
  useEffect(() => {
    if (form.current!.contains(document.activeElement)) form.current!.scrollIntoView({ block: 'nearest' })
  }, [list.length])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!text.trim() || busy) return
    const saved = await save('POST', '/messages', { body: text, ...(about && { lineId: Number(about) }) })
    if (saved) setText('')
  }

  function putDraft(draft: string) {
    // Keeps anything the seller has already written.
    setText((written) => (written.trim() ? `${written.trimEnd()}\n\n${draft}` : draft))
    field.current!.focus()
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter also confirms a word in some languages' keyboards. That must not send the message.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    form.current!.requestSubmit()
  }

  return (
    <>
      {list.length === 0 && <p className="quiet">Nothing yet. Ask {other} a question or leave a note here.</p>}
      <ol className="log" role="log" aria-label="Messages and price changes">
        {list.map((entry) => (
          <li key={entry.key} className={`${entry.isEvent ? 'event' : 'message'} by-${entry.by}`}>
            <p className="log-head">
              <strong>{nameOf(entry.by)}</strong>
              {entry.isEvent && ` ${entry.text}`}
              {entry.about && ` about ${entry.about}`}
              <time dateTime={entry.at}>{when(entry.at)}</time>
            </p>
            {!entry.isEvent && <p className="log-body">{entry.text}</p>}
          </li>
        ))}
      </ol>
      <div ref={end} />
      {quote.role === 'seller' && <AdvicePanel quote={quote} onUse={putDraft} />}
      <form ref={form} className="composer" onSubmit={submit}>
        <label>
          Message to {other}
          <textarea
            ref={field}
            rows={3}
            maxLength={5000}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
          />
        </label>
        <div className="composer-foot">
          <label>
            About
            <select value={about} onChange={(event) => setAbout(event.target.value)}>
              <option value="">the whole quote</option>
              {quote.lines.map((line) => (
                <option key={line.id} value={line.id}>
                  {line.description}
                </option>
              ))}
            </select>
          </label>
          <button className="solid" disabled={busy || !text.trim()}>
            Send
          </button>
        </div>
      </form>
    </>
  )
}

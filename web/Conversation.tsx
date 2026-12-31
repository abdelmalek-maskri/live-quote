import { Fragment, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { AdvicePanel } from './Advice.tsx'
import { clock, day, pounds } from './format.ts'
import type { Save } from './LineItem.tsx'
import type { PriceEvent, Quote, Role } from './types.ts'

type Entry = { key: string; at: string; by: Role; about?: string; text: string; isEvent: boolean }

// Says what happened to the price in full, so nobody has to remember the earlier one.
function describe({ event, old_pence, new_pence }: PriceEvent, line: string) {
  const before = pounds(old_pence)
  const price = pounds(new_pence)
  switch (event) {
    case 'suggested':
      return `suggested ${price} for ${line} instead of ${before}`
    case 'approved':
      return `approved the suggestion. ${line} is now ${price}, was ${before}`
    case 'rejected':
      return `rejected ${price} for ${line}. The price stays ${before}`
    case 'countered':
      return old_pence === new_pence
        ? `kept ${line} at ${price}`
        : `countered with a new price. ${line} is now ${price}, was ${before}`
    case 'changed':
      return `changed the price. ${line} is now ${price}, was ${before}`
    case 'closed':
      return `accepted, so the open suggestion of ${price} for ${line} was closed`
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
    if (!saved) return
    setText('')
    setAbout('')
    // The disabled button loses focus, and the page would no longer know the client is in messages.
    field.current!.focus()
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
      <p className="quiet messages-help">Write to {other} here. Price changes are listed too, so you can see how you got to the total.</p>
      <ol className="log" role="log" aria-label="Messages and price changes">
        {list.map((entry, i) => (
          <Fragment key={entry.key}>
            {day(entry.at) !== (i > 0 ? day(list[i - 1].at) : undefined) && <li className="log-day">{day(entry.at)}</li>}
            <li id={entry.key} className={`${entry.isEvent ? 'event' : 'message'} by-${entry.by} ${entry.by === quote.role ? 'mine' : 'theirs'}`}>
              {entry.isEvent ? (
                <p>
                  <strong>{nameOf(entry.by)}</strong> {entry.text} <time dateTime={entry.at}>{clock(entry.at)}</time>
                </p>
              ) : (
                <>
                  <p className="message-head">
                    <strong>{nameOf(entry.by)}</strong> <time dateTime={entry.at}>{clock(entry.at)}</time>
                  </p>
                  <div className="bubble">
                    {entry.about && <p className="message-about">About {entry.about}</p>}
                    <p className="message-text">{entry.text}</p>
                  </div>
                </>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
      <div ref={end} />
      {quote.role === 'seller' && <AdvicePanel quote={quote} onUse={putDraft} />}
      <form ref={form} className="composer" onSubmit={submit}>
        <label>
          Your message to {other}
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
            This is about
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
            Send to {other}
          </button>
        </div>
        <p className="quiet">Press Enter to send, or Shift and Enter for a new line.</p>
      </form>
    </>
  )
}

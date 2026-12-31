import { useCallback, useEffect, useState } from 'react'
import { Conversation } from './Conversation.tsx'
import { duration, pounds, when } from './format.ts'
import { LineItem, type Save } from './LineItem.tsx'
import type { Activity, Message, Presence, Quote } from './types.ts'
import { useLiveQuote } from './useLiveQuote.ts'
import { useTracking } from './useTracking.ts'

export function QuotePage({ code }: { code: string }) {
  const { quote, activity, presence, missing, error, setError, busy, save } = useLiveQuote(code)
  const [readUpTo, setReadUpTo] = useState<number>()
  useTracking(code, quote?.role === 'client')

  const newest = quote?.messages.at(-1)?.id ?? 0
  const markRead = useCallback(() => setReadUpTo(newest), [newest])
  useEffect(() => {
    if (quote) {
      document.title = `${quote.title} | Live Quote`
      // On opening, everything the other side wrote since your own last message is still new to you.
      setReadUpTo((id) => id ?? quote.messages.findLast((m) => m.sender === quote.role)?.id ?? 0)
    }
  }, [quote])

  if (missing) {
    return (
      <main className="notice-page">
        <h1>This quote was not found</h1>
        <p>Check that the whole link was copied, or ask the person who sent it for a new one.</p>
      </main>
    )
  }
  if (!quote) {
    return (
      <main className="notice-page">
        <p role="status">{error ?? 'Opening the quote…'}</p>
      </main>
    )
  }

  const isSeller = quote.role === 'seller'
  const unread = quote.messages.filter((m) => m.id > (readUpTo ?? newest) && m.sender !== quote.role)

  return (
    <>
      <header className="bar">
        <div className="bar-inner">
          {/* The client has no list, and opening it would create a workspace for them. */}
          {isSeller && (
            <a className="button back" href="/">
              <span aria-hidden="true">←</span> All quotes
            </a>
          )}
          <Status quote={quote} presence={presence} activity={activity} />
          <p className="bar-total">
            <span>{quote.accepted_at ? 'Agreed total' : 'Total'}</span> <strong>{pounds(quote.total_pence)}</strong>
          </p>
        </div>
        {error && (
          <p className="error" role="alert">
            {error} <button onClick={() => setError(undefined)}>Dismiss</button>
          </p>
        )}
      </header>

      <main className="sheet">
        <section id="introduction" data-section="introduction">
          <p className="parties">
            From <b className="ink-seller">{quote.seller_name}</b> to <b className="ink-client">{quote.client_name}</b>
          </p>
          <h1>{quote.title}</h1>
          <p className="lead">{quote.introduction}</p>
          {isSeller ? (
            <CopyLink code={quote.code} />
          ) : (
            <p className="tracking">
              While you read, {quote.seller_name} can see when you are online, which section you are on, how long you
              spend on pricing, how often you visit and when you were last here. Time only counts while this tab is
              visible. AI helps {quote.seller_name} to reply.
            </p>
          )}
        </section>

        <section id="pricing" data-section="pricing">
          <h2>Pricing</h2>
          <ul className="lines">
            {quote.lines.map((line) => (
              <LineItem key={line.id} line={line} quote={quote} busy={busy} save={save} />
            ))}
          </ul>
          <div className="total">
            <span>Total</span>
            <strong>{pounds(quote.total_pence)}</strong>
          </div>
          {/* The key closes an open confirmation when the quote changes, so the total is checked again. */}
          <Agreement key={quote.version} quote={quote} busy={busy} save={save} />
        </section>

        <section id="messages" data-section="messages">
          <h2>Messages</h2>
          <Conversation quote={quote} busy={busy} save={save} onRead={markRead} />
        </section>
      </main>

      <div className="notice" role="status">
        {unread.length > 0 && <NewMessages messages={unread} from={isSeller ? quote.client_name : quote.seller_name} />}
      </div>
    </>
  )
}

function NewMessages({ messages, from }: { messages: Message[]; from: string }) {
  return (
    <a href={`#message-${messages[0].id}`}>
      <span className="notice-text">
        <strong>{messages.length === 1 ? `New message from ${from}` : `${messages.length} new messages from ${from}`}</strong>
        <span>{messages.at(-1)!.body}</span>
      </span>
      <span className="notice-arrow" aria-hidden="true">
        ↓
      </span>
    </a>
  )
}

type StatusProps = { quote: Quote; presence?: Presence; activity?: Activity }

function Status({ quote, presence, activity }: StatusProps) {
  if (!presence) {
    return (
      <p className="status" role="status">
        Reconnecting…
      </p>
    )
  }
  if (quote.role === 'client') {
    return (
      <p className={presence.seller ? 'status online ink-seller' : 'status'} role="status">
        {quote.seller_name} is {presence.seller ? 'online' : 'offline'}
      </p>
    )
  }
  const opened = activity && activity.visits > 0
  return (
    <div className="watch">
      <p className={presence.client ? 'status online ink-client' : 'status'} role="status">
        {quote.client_name} is {presence.client ? 'online' : 'offline'}
        {presence.client && activity?.section && `, reading ${activity.section}`}
      </p>
      {opened ? (
        <dl>
          <div>
            <dt>On pricing</dt>
            <dd>{duration(activity.pricing_seconds)}</dd>
          </div>
          <div>
            <dt>Visits</dt>
            <dd>{activity.visits}</dd>
          </div>
          <div>
            <dt>Last seen</dt>
            <dd>{presence.client ? 'now' : when(activity.last_seen_at!)}</dd>
          </div>
        </dl>
      ) : (
        <p className="quiet">Not opened yet</p>
      )}
    </div>
  )
}

function CopyLink({ code }: { code: string }) {
  const [result, setResult] = useState<string>()
  const link = `${location.origin}/q/${code}`

  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setResult('Link copied. In this browser it opens your seller view. To see the client view, paste it in a private window.')
    } catch (err) {
      console.error(err)
      setResult(`Copy this link yourself: ${link}`)
    }
  }

  return (
    <div className="copy">
      <button className="solid" onClick={copy}>
        Copy client link
      </button>
      <p className="quiet" role="status">
        {result ?? 'Anyone with this link can act as the client.'}
      </p>
    </div>
  )
}

function Agreement({ quote, busy, save }: { quote: Quote; busy: boolean; save: Save }) {
  const [confirming, setConfirming] = useState(false)
  if (quote.accepted_at) {
    return (
      <p className="agreed">
        {quote.role === 'client' ? 'You' : quote.client_name} accepted this quote {when(quote.accepted_at)}. The prices
        are locked. You can still send messages.
      </p>
    )
  }
  if (quote.role === 'seller') return null
  if (!confirming) {
    return (
      <button className="accept" disabled={busy} onClick={() => setConfirming(true)}>
        Accept this quote
      </button>
    )
  }
  const open = quote.lines.some((line) => line.suggested_pence !== null)
  return (
    <div className="confirm" role="group" aria-label="Confirm acceptance">
      <p>
        Accept for <strong>{pounds(quote.total_pence)}</strong>? This locks the quote for both of you.
        {open && ' Your open suggestion will close and the current price applies.'}
      </p>
      <div className="buttons">
        <button
          className="accept"
          autoFocus
          disabled={busy}
          onClick={() => save('POST', '/accept', { quoteVersion: quote.version })}
        >
          Yes, accept {pounds(quote.total_pence)}
        </button>
        <button onClick={() => setConfirming(false)}>Not yet</button>
      </div>
    </div>
  )
}

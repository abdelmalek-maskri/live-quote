import { useEffect, useState } from 'react'
import { pounds, when } from './format.ts'

type QuoteSummary = {
  code: string
  title: string
  client_name: string
  created_at: string
  accepted_at: string | null
  total_pence: number
}

export function HomePage() {
  const [quotes, setQuotes] = useState<QuoteSummary[]>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    fetch('/api/quotes', { signal: AbortSignal.timeout(20_000) })
      .then((res) => {
        if (!res.ok) throw new Error(`Loading quotes failed with status ${res.status}`)
        return res.json()
      })
      .then(setQuotes)
      .catch((err) => {
        console.error(err)
        setFailed(true)
      })
  }, [])

  return (
    <main className="home">
      <header className="home-top">
        <h1>Live Quote</h1>
        <p className="lead">Send a quote, see when your client reads it, and agree the price together on one page.</p>
        <a className="button solid" href="/new">
          Create a quote
        </a>
      </header>

      <h2>Your quotes</h2>
      {!quotes && (
        <p className="home-status" role="status">
          {failed ? 'Your quotes could not be loaded. Refresh the page to try again.' : 'Loading your quotes…'}
        </p>
      )}
      <ul>
        {quotes?.map((quote) => (
          <li key={quote.code}>
            <a className="quote-row" href={`/q/${quote.code}`}>
              <span className="quote-title">{quote.title}</span>
              <span className="quote-total">{pounds(quote.total_pence)}</span>
              <span className="quiet">
                For <b className="ink-client">{quote.client_name}</b>, created {when(quote.created_at)}
              </span>
              <span className={quote.accepted_at ? 'quote-state accepted' : 'quote-state'}>
                {quote.accepted_at ? 'Accepted' : 'Open'}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  )
}

import { duration, pounds, when } from './format.ts'
import type { QuoteSummary } from './types.ts'
import { useDashboard } from './useDashboard.ts'

export function HomePage() {
  const { quotes, online, failed } = useDashboard()
  const waiting = quotes?.filter((quote) => quote.needs_reply).length ?? 0

  return (
    <main className="home">
      <header>
        <h1>Live Quote</h1>
        <p className="lead">Send a quote, see when your client reads it, and agree the price together on one page.</p>
        <a className="button solid" href="/new">
          Create a quote
        </a>
      </header>

      <div className="home-heading">
        <h2>Your quotes</h2>
        {quotes && (
          <p role="status">
            {online ? `${online.size} online` : 'Connecting…'}, {waiting} {waiting === 1 ? 'needs' : 'need'} a reply
          </p>
        )}
      </div>
      {failed && (
        <p className="home-status problem" role="alert">
          Your quotes could not be loaded. Refresh the page to try again.
        </p>
      )}
      {!quotes && !failed && <p className="home-status">Loading your quotes…</p>}
      <ul>
        {quotes?.map((quote) => (
          <li key={quote.code}>
            <QuoteRow quote={quote} online={online?.has(quote.code)} />
          </li>
        ))}
      </ul>
    </main>
  )
}

function QuoteRow({ quote, online }: { quote: QuoteSummary; online?: boolean }) {
  const { section, visits, pricing_seconds, last_seen_at } = quote.activity
  return (
    <a className="quote-row" href={`/q/${quote.code}`}>
      <span className="quote-title">{quote.title}</span>
      <span className="quote-total">{pounds(quote.total_pence)}</span>
      <span className={online ? 'status online ink-client' : 'status'}>
        {quote.client_name}
        {online !== undefined && ` is ${online ? 'online' : 'offline'}`}
        {online && section && `, reading ${section}`}
      </span>
      <span className="quote-states">
        {quote.needs_reply && <span className="needs-reply">Needs a reply</span>}
        <span className="quote-state">{quote.accepted_at ? 'Accepted' : 'Open'}</span>
      </span>
      <span className="quote-activity">
        {last_seen_at ? (
          <>
            <span>{duration(pricing_seconds)} on pricing</span>
            <span>
              {visits} {visits === 1 ? 'visit' : 'visits'}
            </span>
            {!online && <span>Last seen {when(last_seen_at)}</span>}
          </>
        ) : (
          <span>Not opened yet, created {when(quote.created_at)}</span>
        )}
      </span>
    </a>
  )
}

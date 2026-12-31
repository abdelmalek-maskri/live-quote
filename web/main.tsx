import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

type QuoteSummary = { code: string; title: string; client_name: string; total_pence: number }

const pounds = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' })

function StartPage() {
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
    <main>
      <h1>Live Quote</h1>
      <p role="status">
        {failed
          ? 'The quotes could not be loaded. Check the server log.'
          : quotes
            ? 'The server and the database are working.'
            : 'Loading…'}
      </p>
      {quotes?.map((quote) => (
        <article key={quote.code}>
          <h2>{quote.title}</h2>
          <p>
            For {quote.client_name}, total {pounds.format(quote.total_pence / 100)}
          </p>
          <a href={`/api/quotes/${quote.code}`}>View the saved data</a>
        </article>
      ))}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<StartPage />)

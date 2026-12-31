import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/hanken-grotesk'
import { pounds } from './format.ts'
import { QuotePage } from './QuotePage.tsx'
import './style.css'

type QuoteSummary = { code: string; title: string; client_name: string; total_pence: number }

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
    <main className="start">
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
            For {quote.client_name}, total {pounds(quote.total_pence)}
          </p>
          <a href={`/q/${quote.code}`}>Open the quote</a>
        </article>
      ))}
    </main>
  )
}

const code = /^\/q\/([^/]+)\/?$/.exec(location.pathname)?.[1]

createRoot(document.getElementById('root')!).render(code ? <QuotePage code={code} /> : <StartPage />)

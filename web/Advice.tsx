import { useState } from 'react'
import type { Quote } from './types.ts'

type Advice =
  | { source: 'none' }
  | { source: 'ai' | 'playbook'; title: string; reason: string; facts: string[]; draft?: string }

// Changes whenever something happens that could make the advice out of date.
const stateOf = (quote: Quote) =>
  [quote.accepted_at, quote.messages.length, quote.history.length, quote.version].join()

export function AdvicePanel({ quote, onUse }: { quote: Quote; onUse: (draft: string) => void }) {
  const [advice, setAdvice] = useState<Advice & { state: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function ask() {
    const state = stateOf(quote)
    setBusy(true)
    setError(undefined)
    try {
      const res = await fetch(`/api/quotes/${quote.code}/advice`, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setAdvice({ ...data, state })
    } catch (err) {
      console.error(err)
      setError('No suggestion could be loaded. Try again.')
    }
    setBusy(false)
  }

  return (
    <aside className="advice" aria-label="Suggested action">
      <div className="advice-head">
        <button className={advice ? undefined : 'solid'} disabled={busy} onClick={ask}>
          {busy ? 'Thinking…' : advice ? 'Ask again' : 'What should I do next?'}
        </button>
        <p className="quiet">Only you can see this. Nothing is sent for you.</p>
      </div>
      <div role="status">
        {error && <p className="problem">{error}</p>}
        {advice?.source === 'none' && <p>Nothing is needed right now.</p>}
        {advice && advice.source !== 'none' && (
          <>
            {advice.state !== stateOf(quote) && (
              <p className="advice-old">The quote has changed since this suggestion. Ask again for a new one.</p>
            )}
            <h3>{advice.title}</h3>
            <p>{advice.reason}</p>
            <ul className="advice-facts">
              {advice.facts.map((fact) => (
                <li key={fact}>{fact}</li>
              ))}
            </ul>
            {advice.draft && <blockquote>{advice.draft}</blockquote>}
            {advice.source === 'playbook' && (
              <p className="quiet">The AI did not give a usable answer, so this comes straight from the playbook.</p>
            )}
          </>
        )}
      </div>
      {advice && advice.source !== 'none' && advice.draft && (
        <button onClick={() => onUse(advice.draft!)}>Use this draft in a message</button>
      )}
    </aside>
  )
}

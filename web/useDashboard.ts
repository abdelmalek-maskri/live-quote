import { useEffect, useState } from 'react'
import { newest, stayConnected } from './live.ts'
import type { QuoteSummary } from './types.ts'

export function useDashboard() {
  const [quotes, setQuotes] = useState<QuoteSummary[]>()
  const [online, setOnline] = useState<Set<string>>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let started = 0
    let applied = 0

    async function load() {
      const order = ++started
      try {
        const res = await fetch('/api/quotes', { signal: AbortSignal.timeout(20_000) })
        if (!res.ok) throw new Error(`Loading quotes failed with status ${res.status}`)
        const latest: QuoteSummary[] = await res.json()
        if (order < applied) return
        applied = order
        setFailed(false)
        setQuotes((shown) =>
          latest.map((quote) => ({
            ...quote,
            activity: newest(quote.activity, shown?.find((s) => s.code === quote.code)?.activity),
          })),
        )
      } catch (err) {
        console.error(err)
        setFailed(true)
      }
    }

    let stop: (() => void) | undefined
    let left = false
    // The first load gives a new seller their cookie. The socket is refused without it.
    load().then(() => {
      if (left) return
      stop = stayConnected('/ws', {
        onJoin: load,
        onDown: () => setOnline(undefined),
        onMessage: (message) => {
          if (message.type === 'presence') setOnline(new Set(message.online))
          if (message.type === 'quote_changed') load()
          if (message.type === 'activity') {
            setQuotes((shown) =>
              shown?.map((quote) =>
                quote.code === message.code ? { ...quote, activity: newest(message.activity, quote.activity) } : quote,
              ),
            )
          }
        },
      })
    })
    return () => {
      left = true
      stop?.()
    }
  }, [])

  return { quotes, online, failed }
}

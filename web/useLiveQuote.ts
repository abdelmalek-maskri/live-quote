import { useCallback, useEffect, useRef, useState } from 'react'
import { newest, stayConnected } from './live.ts'
import type { Activity, Presence, Quote } from './types.ts'

// Loads the quote, keeps it current and saves changes. The socket only says that something
// changed. The page always loads the result over HTTP.
export function useLiveQuote(code: string) {
  const [quote, setQuote] = useState<Quote>()
  const [activity, setActivity] = useState<Activity>()
  const [presence, setPresence] = useState<Presence>()
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const started = useRef(0)
  const applied = useRef(0)

  const request = useCallback(
    async (method: string, path: string, body?: object): Promise<string | undefined> => {
      const order = ++started.current
      let res: Response
      let data
      try {
        res = await fetch(`/api/quotes/${code}${path}`, {
          method,
          headers: body && { 'Content-Type': 'application/json' },
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(20_000),
        })
        data = await res.json()
      } catch (err) {
        console.error(err)
        return 'The server could not be reached. Check your connection and try again.'
      }
      if (res.status === 404 && method === 'GET') setMissing(true)
      if (!res.ok) return data.error
      // Answers can arrive out of order. An older one must not replace a newer one.
      if (order > applied.current) {
        applied.current = order
        setQuote(data)
        if (data.activity) setActivity((shown) => newest(data.activity, shown))
      }
    },
    [code],
  )

  const load = useCallback(async () => setError(await request('GET', '')), [request])

  const save = useCallback(
    async (method: string, path: string, body: object) => {
      setBusy(true)
      const failure = await request(method, path, body)
      if (failure) await request('GET', '')
      setError(failure)
      setBusy(false)
      return !failure
    },
    [request],
  )

  useEffect(() => {
    if (missing) return
    load()
    return stayConnected(`/ws?code=${code}`, {
      onJoin: load,
      onDown: () => setPresence(undefined),
      onMessage: (message) => {
        if (message.type === 'presence') setPresence(message)
        if (message.type === 'activity') setActivity((shown) => newest(message.activity, shown))
        if (message.type === 'quote_changed') load()
      },
    })
  }, [code, load, missing])

  return { quote, activity, presence, missing, error, setError, busy, save }
}

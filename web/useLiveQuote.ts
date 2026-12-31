import { useCallback, useEffect, useRef, useState } from 'react'
import type { Activity, Presence, Quote } from './types.ts'

const LONGEST_WAIT = 10_000

// Activity arrives both with the quote and over the socket, so an older one can come last.
const newest = (next: Activity) => (shown?: Activity) =>
  shown && Date.parse(shown.last_seen_at ?? '') > Date.parse(next.last_seen_at ?? '') ? shown : next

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
        if (data.activity) setActivity(newest(data.activity))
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
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let failures = 0

    function connect() {
      clearTimeout(retry)
      if (socket || document.hidden) return
      const current = new WebSocket(`${location.origin.replace('http', 'ws')}/ws?code=${code}`)
      socket = current
      let joined = false
      current.onmessage = ({ data }) => {
        if (socket !== current) return
        const message = JSON.parse(data)
        if (message.type === 'presence') setPresence(message)
        if (message.type === 'activity') setActivity(newest(message.activity))
        // Loading after joining means no change can slip in between the two.
        if (message.type === 'quote_changed' || !joined) {
          joined = true
          failures = 0
          load()
        }
      }
      current.onclose = () => {
        if (socket !== current) return
        disconnect()
        if (!document.hidden) retry = setTimeout(connect, Math.min(1000 * 2 ** failures++, LONGEST_WAIT))
      }
    }

    function disconnect() {
      clearTimeout(retry)
      const old = socket
      socket = undefined
      old?.close()
      setPresence(undefined)
    }

    const onVisibility = () => (document.hidden ? disconnect() : connect())
    load()
    connect()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('offline', disconnect)
    window.addEventListener('online', connect)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('offline', disconnect)
      window.removeEventListener('online', connect)
      disconnect()
    }
  }, [code, load, missing])

  return { quote, activity, presence, missing, error, setError, busy, save }
}

import type { Activity } from './types.ts'

const LONGEST_WAIT = 10_000

type Handlers = {
  onJoin: () => void // connected, so load the latest: nothing can slip in between the two
  onMessage: (message: any) => void
  onDown: () => void
}

// Keeps a socket open while the tab is visible and reconnects when it drops. Returns a stop function.
export function stayConnected(path: string, { onJoin, onMessage, onDown }: Handlers) {
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let failures = 0

  function connect() {
    clearTimeout(retry)
    if (socket || document.hidden) return
    const current = new WebSocket(location.origin.replace('http', 'ws') + path)
    socket = current
    let joined = false
    current.onmessage = ({ data }) => {
      if (socket !== current) return
      onMessage(JSON.parse(data))
      if (joined) return
      joined = true
      failures = 0
      onJoin()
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
    // Render's proxy can hold back a closing connection for seconds, but it passes on messages.
    if (old?.readyState === WebSocket.OPEN) old.send('bye')
    old?.close()
    onDown()
  }

  const onVisibility = () => (document.hidden ? disconnect() : connect())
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
}

// Activity arrives both over HTTP and over the socket, so an older one can come last.
export const newest = (next: Activity, shown?: Activity) =>
  shown && Date.parse(shown.last_seen_at ?? '') > Date.parse(next.last_seen_at ?? '') ? shown : next

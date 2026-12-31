import type { IncomingMessage, Server } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import type { Activity } from './activity.ts'
import { readCookie } from './cookie.ts'
import { findRole, findWorkspace } from './quotes.ts'
import type { Role } from './rules.ts'

type Member = { socket: WebSocket; role: Role }

// Who has each quote open right now, by quote code. This is only correct while one server runs.
const rooms = new Map<string, Set<Member>>()

function tell(code: string, message: object, only?: Role) {
  const text = JSON.stringify(message)
  for (const { socket, role } of rooms.get(code) ?? []) {
    if ((!only || role === only) && socket.readyState === WebSocket.OPEN) socket.send(text)
  }
}

export const announceQuote = (code: string) => tell(code, { type: 'quote_changed' })

export const announceActivity = (code: string, activity: Activity) =>
  tell(code, { type: 'activity', activity }, 'seller')

function announcePresence(code: string) {
  const roles = [...(rooms.get(code) ?? [])].map((member) => member.role)
  tell(code, { type: 'presence', seller: roles.includes('seller'), client: roles.includes('client') })
}

async function join(socket: WebSocket, req: IncomingMessage) {
  const { origin, host } = req.headers
  const code = new URL(req.url ?? '', 'http://localhost').searchParams.get('code') ?? ''
  // Browsers let any site open a WebSocket here, so only our own pages are allowed.
  const ours = !origin || (URL.canParse(origin) && new URL(origin).host === host)
  const role = ours ? await findRole(code, await findWorkspace(readCookie(req))) : undefined
  if (!role) {
    socket.close(1008, 'Quote not found')
    return
  }
  if (socket.readyState !== WebSocket.OPEN) return

  const member = { socket, role }
  const room = rooms.get(code) ?? new Set()
  rooms.set(code, room.add(member))
  socket.on('close', () => {
    room.delete(member)
    if (room.size === 0) rooms.delete(code)
    announcePresence(code)
  })
  announcePresence(code)
}

export function attachLive(server: Server, heartbeat = 10_000) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 })
  const answered = new WeakSet<WebSocket>()

  wss.on('connection', (socket, req) => {
    answered.add(socket)
    socket.on('pong', () => answered.add(socket))
    socket.on('error', (err) => console.error('WebSocket failed:', err.message))
    join(socket, req).catch((err) => {
      console.error('Joining a quote failed:', err)
      socket.close(1011)
    })
  })

  // A laptop that sleeps or loses its network never says goodbye. Without this it would look online.
  const timer = setInterval(() => {
    for (const socket of wss.clients) {
      if (!answered.has(socket)) {
        socket.terminate()
        continue
      }
      answered.delete(socket)
      socket.ping()
    }
  }, heartbeat)
  wss.on('close', () => clearInterval(timer))
  return wss
}

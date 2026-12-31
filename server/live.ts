import type { IncomingMessage, Server } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import type { Activity } from './activity.ts'
import { readCookie } from './cookie.ts'
import { findOwner, findWorkspace } from './quotes.ts'
import type { Role } from './rules.ts'

type Member = { socket: WebSocket; role: Role }
type Room = { owner: number; members: Set<Member> }

// Who has each quote open right now, by quote code, and who has the dashboard open, by workspace.
// This is only correct while one server runs.
const rooms = new Map<string, Room>()
const dashboards = new Map<number, Set<WebSocket>>()

function send(socket: WebSocket, message: object) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}

function tellRoom(code: string, message: object, only?: Role) {
  for (const { socket, role } of rooms.get(code)?.members ?? []) {
    if (!only || role === only) send(socket, message)
  }
}

function tellDashboards(owner: number, message: object) {
  for (const socket of dashboards.get(owner) ?? []) send(socket, message)
}

export async function announceQuote(code: string) {
  tellRoom(code, { type: 'quote_changed' })
  const owner = dashboards.size > 0 ? await findOwner(code) : undefined
  if (owner) tellDashboards(owner, { type: 'quote_changed' })
}

export function announceActivity(code: string, owner: number, activity: Activity) {
  tellRoom(code, { type: 'activity', activity }, 'seller')
  tellDashboards(owner, { type: 'activity', code, activity })
}

const isHere = (room: Room | undefined, role: Role) => [...(room?.members ?? [])].some((m) => m.role === role)

export const isClientOnline = (code: string) => isHere(rooms.get(code), 'client')

// The dashboard always gets the whole list, so a missed message cannot leave someone online forever.
const onlineClients = (owner: number) => ({
  type: 'presence',
  online: [...rooms].filter(([, room]) => room.owner === owner && isHere(room, 'client')).map(([code]) => code),
})

function announcePresence(code: string, owner: number) {
  const room = rooms.get(code)
  tellRoom(code, { type: 'presence', seller: isHere(room, 'seller'), client: isHere(room, 'client') })
  tellDashboards(owner, onlineClients(owner))
}

function joinQuote(socket: WebSocket, code: string, owner: number, role: Role) {
  const member = { socket, role }
  const room = rooms.get(code) ?? { owner, members: new Set() }
  rooms.set(code, room)
  room.members.add(member)
  socket.on('close', () => {
    room.members.delete(member)
    if (room.members.size === 0) rooms.delete(code)
    announcePresence(code, owner)
  })
  announcePresence(code, owner)
}

function joinDashboard(socket: WebSocket, workspaceId: number) {
  const sockets = dashboards.get(workspaceId) ?? new Set()
  dashboards.set(workspaceId, sockets.add(socket))
  socket.on('close', () => {
    sockets.delete(socket)
    if (sockets.size === 0) dashboards.delete(workspaceId)
  })
  send(socket, onlineClients(workspaceId))
}

// With a quote code this joins the quote. Without one it joins the dashboard.
async function join(socket: WebSocket, req: IncomingMessage) {
  const { origin, host } = req.headers
  // Browsers let any site open a WebSocket here, so only our own pages are allowed.
  if (origin && !(URL.canParse(origin) && new URL(origin).host === host)) {
    socket.close(1008, 'Not allowed')
    return
  }
  const code = new URL(req.url ?? '', 'http://localhost').searchParams.get('code')
  const workspaceId = await findWorkspace(readCookie(req))
  const owner = code === null ? workspaceId : await findOwner(code)
  if (!owner) {
    socket.close(1008, 'Not found')
    return
  }
  if (socket.readyState !== WebSocket.OPEN) return
  if (code === null) joinDashboard(socket, owner)
  else joinQuote(socket, code, owner, owner === workspaceId ? 'seller' : 'client')
}

export function attachLive(server: Server, heartbeat = 5_000) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 })
  const answered = new WeakSet<WebSocket>()

  wss.on('connection', (socket, req) => {
    answered.add(socket)
    socket.on('pong', () => answered.add(socket))
    // The only thing a page says here is "bye". Changes always come over HTTP.
    socket.on('message', () => socket.terminate())
    socket.on('error', (err) => console.error('WebSocket failed:', err.message))
    join(socket, req).catch((err) => {
      console.error('Joining failed:', err)
      socket.close(1011)
    })
  })

  // A laptop that sleeps or loses its network never says goodbye, and Render's proxy can hold on to a
  // closed connection. This is what notices, after one to two beats.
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

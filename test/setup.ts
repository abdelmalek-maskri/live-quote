import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before } from 'node:test'
import { WebSocket, type WebSocketServer } from 'ws'
import { startPostgres } from './postgres.ts'

let postgres: Awaited<ReturnType<typeof startPostgres>>
export let db: typeof import('../server/db.ts')
let server: Server
let live: WebSocketServer
export let base: string

before(async () => {
  postgres = await startPostgres()
  process.env.DATABASE_URL = postgres.url
  // db.ts reads DATABASE_URL when it loads, so these imports must come after it is set.
  db = await import('../server/db.ts')
  const { app } = await import('../server/app.ts')
  const { attachLive } = await import('../server/live.ts')
  await db.createTables()
  server = app.listen(0)
  live = attachLive(server)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  live?.clients.forEach((socket) => socket.terminate())
  live?.close()
  server?.closeAllConnections()
  server?.close()
  await db?.pool.end()
  postgres?.stop()
})

export type Role = 'seller' | 'client'
export const WEBSITE = 0
export const TRAINING = 1

// Each test negotiates its own copy of the sample quote: website 4000 pounds, training 500 pounds.
export async function openQuote() {
  const dashboard = await fetch(`${base}/api/quotes`)
  const cookie = dashboard.headers.get('set-cookie')!.split(';')[0]
  const [{ code }] = await dashboard.json()

  async function send(role: Role, method: string, path: string, body?: unknown) {
    const res = await fetch(`${base}/api/quotes/${code}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(role === 'seller' && { Cookie: cookie }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: res.status === 204 ? undefined : await res.json() }
  }
  const load = async () => (await send('client', 'GET', '')).body
  const ids: number[] = (await load()).lines.map((line: { id: number }) => line.id)

  return {
    code,
    cookie,
    ids,
    send,
    load,
    change: (role: Role, line: number, body: object) => send(role, 'PATCH', `/lines/${ids[line]}`, body),
    suggest: (line: number, body: object, role: Role = 'client') =>
      send(role, 'POST', `/lines/${ids[line]}/suggestion`, body),
    decide: (line: number, body: object, role: Role = 'seller') =>
      send(role, 'POST', `/lines/${ids[line]}/decision`, body),
    say: (role: Role, body: object) => send(role, 'POST', '/messages', body),
    accept: (quoteVersion: unknown, role: Role = 'client') => send(role, 'POST', '/accept', { quoteVersion }),
  }
}

export function listen(url: string, options: ConstructorParameters<typeof WebSocket>[2] = {}) {
  const socket = new WebSocket(url.replace('http', 'ws'), options)
  const received: any[] = []
  let wake = () => {}
  socket.on('message', (data) => {
    received.push(JSON.parse(data.toString()))
    wake()
  })
  const closed = new Promise<number>((resolve) => socket.on('close', resolve))
  async function until(matches: (message: any) => boolean) {
    const signal = AbortSignal.timeout(3000)
    while (!received.some(matches)) {
      await new Promise<void>((resolve, reject) => {
        wake = resolve
        signal.onabort = () => reject(new Error(`Not received. Got ${JSON.stringify(received)}`))
      })
    }
    return received.find(matches)
  }
  return { socket, received, closed, until }
}

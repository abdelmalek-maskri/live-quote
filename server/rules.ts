import type { PoolClient } from 'pg'
import { transaction } from './db.ts'

export type Role = 'seller' | 'client'
type Body = Record<string, unknown>
type Quote = { id: number; workspace_id: number; version: number; accepted_at: Date | null }
type Line = {
  id: number
  optional: boolean
  included: boolean
  quantity: number
  price_pence: number
  suggested_pence: number | null
  version: number
}
type Change = { client: PoolClient; quote: Quote; role: Role }

export class Refusal extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const MAX_PENCE = 2_147_483_647 // the largest value the price column holds
export const MAX_QUANTITY = 100_000
const MAX_MESSAGE = 5_000

export function wholeNumber(value: unknown, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Refusal(400, `${name} must be a whole number from ${min} to ${max}`)
  }
  return value as number
}

export function requiredText(value: unknown, name: string, max: number): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > max) throw new Refusal(400, `${name} must have 1 to ${max} characters`)
  // Postgres cannot store a null character.
  if (text.includes('\0')) throw new Refusal(400, `${name} cannot contain a null character`)
  return text
}

export function requireRole({ role }: Change, allowed: Role) {
  if (role !== allowed) throw new Refusal(403, `Only the ${allowed} can do this`)
}

function requireOpen({ quote }: Change) {
  if (quote.accepted_at) throw new Refusal(409, 'This quote has been accepted and is locked')
}

// Every change locks the quote row first, so changes to one quote happen one at a time and a
// price cannot move halfway through an acceptance.
export function changeQuote<T>(
  code: string,
  workspaceId: number | undefined,
  run: (change: Change) => Promise<T>,
) {
  return transaction(async (client) => {
    const { rows } = await client.query<Quote>(
      'select id, workspace_id, version, accepted_at from quotes where code = $1 for update',
      [code],
    )
    const quote = rows[0]
    if (!quote) throw new Refusal(404, 'Quote not found')
    return run({ client, quote, role: quote.workspace_id === workspaceId ? 'seller' : 'client' })
  })
}

async function findLine({ client, quote }: Change, lineId: number): Promise<Line> {
  const { rows } = await client.query<Line>(
    `select id, optional, included, quantity, price_pence, suggested_pence, version
     from lines where id = $1 and quote_id = $2`,
    [lineId, quote.id],
  )
  if (!rows[0]) throw new Refusal(404, 'Line not found')
  return rows[0]
}

async function lineToChange(change: Change, lineId: number, body: Body): Promise<Line> {
  requireOpen(change)
  const seen = wholeNumber(body.lineVersion, 'lineVersion', 1, MAX_PENCE)
  const line = await findLine(change, lineId)
  if (line.version !== seen) throw new Refusal(409, 'This line has changed since you loaded it')
  return line
}

async function saveLine({ client }: Change, line: Line) {
  await client.query(
    `update lines set included = $2, quantity = $3, price_pence = $4, suggested_pence = $5, version = version + 1
     where id = $1`,
    [line.id, line.included, line.quantity, line.price_pence, line.suggested_pence],
  )
}

async function raiseQuoteVersion({ client, quote }: Change) {
  await client.query('update quotes set version = version + 1 where id = $1', [quote.id])
}

// now() is when the transaction began, which is before it waited for the lock.
// clock_timestamp() keeps the times in the order the changes really happened.
async function record({ client, quote, role }: Change, line: Line, event: string, newPence: number) {
  await client.query(
    `insert into price_history (quote_id, line_id, actor, event, old_pence, new_pence, created_at)
     values ($1, $2, $3, $4, $5, $6, clock_timestamp())`,
    [quote.id, line.id, role, event, line.price_pence, newPence],
  )
}

async function saveMessage({ client, quote, role }: Change, lineId: number | null, text: string) {
  await client.query(
    `insert into messages (quote_id, line_id, sender, body, created_at)
     values ($1, $2, $3, $4, clock_timestamp())`,
    [quote.id, lineId, role, text],
  )
}

export const updateLine = (code: string, workspaceId: number | undefined, lineId: number, body: Body) =>
  changeQuote(code, workspaceId, async (change) => {
    const fields = Object.keys(body).filter((key) => key !== 'lineVersion')
    const field = fields[0]
    if (fields.length !== 1 || !['quantity', 'included', 'pricePence'].includes(field)) {
      throw new Refusal(400, 'Send lineVersion and one of quantity, included or pricePence')
    }
    requireRole(change, field === 'pricePence' ? 'seller' : 'client')
    const line = await lineToChange(change, lineId, body)

    if (field === 'pricePence') {
      const price = wholeNumber(body.pricePence, 'pricePence', 0, MAX_PENCE)
      const countering = line.suggested_pence !== null
      if (price === line.price_pence && !countering) return
      await record(change, line, countering ? 'countered' : 'changed', price)
      await saveLine(change, { ...line, price_pence: price, suggested_pence: null })
      if (price !== line.price_pence) await raiseQuoteVersion(change)
      return
    }

    const next = { ...line }
    if (field === 'quantity') {
      next.quantity = wholeNumber(body.quantity, 'quantity', 1, MAX_QUANTITY)
    } else {
      if (typeof body.included !== 'boolean') throw new Refusal(400, 'included must be true or false')
      if (!line.optional) throw new Refusal(400, 'This line is not optional')
      next.included = body.included
    }
    if (next.quantity === line.quantity && next.included === line.included) return
    await saveLine(change, next)
    await raiseQuoteVersion(change)
  })

export const suggestPrice = (code: string, workspaceId: number | undefined, lineId: number, body: Body) =>
  changeQuote(code, workspaceId, async (change) => {
    requireRole(change, 'client')
    const line = await lineToChange(change, lineId, body)
    const price = wholeNumber(body.pricePence, 'pricePence', 0, MAX_PENCE)
    if (price >= line.price_pence) throw new Refusal(400, 'A suggestion must be below the current price')
    const note = body.note === undefined ? undefined : requiredText(body.note, 'The reason', MAX_MESSAGE)
    await record(change, line, 'suggested', price)
    await saveLine(change, { ...line, suggested_pence: price })
    if (note) await saveMessage(change, line.id, note)
  })

export const decideSuggestion = (code: string, workspaceId: number | undefined, lineId: number, body: Body) =>
  changeQuote(code, workspaceId, async (change) => {
    requireRole(change, 'seller')
    if (body.decision !== 'approve' && body.decision !== 'reject') {
      throw new Refusal(400, 'decision must be approve or reject')
    }
    const line = await lineToChange(change, lineId, body)
    const suggested = line.suggested_pence
    if (suggested === null) throw new Refusal(409, 'This line has no open suggestion')
    const approved = body.decision === 'approve'
    await record(change, line, approved ? 'approved' : 'rejected', suggested)
    await saveLine(change, {
      ...line,
      price_pence: approved ? suggested : line.price_pence,
      suggested_pence: null,
    })
    if (approved) await raiseQuoteVersion(change)
  })

export const sendMessage = (code: string, workspaceId: number | undefined, body: Body) =>
  changeQuote(code, workspaceId, async (change) => {
    const text = requiredText(body.body, 'A message', MAX_MESSAGE)
    const lineId = body.lineId === undefined ? null : wholeNumber(body.lineId, 'lineId', 1, MAX_PENCE)
    if (lineId !== null) await findLine(change, lineId)
    await saveMessage(change, lineId, text)
  })

export const acceptQuote = (code: string, workspaceId: number | undefined, body: Body) =>
  changeQuote(code, workspaceId, async (change) => {
    requireRole(change, 'client')
    requireOpen(change)
    const { client, quote } = change
    const seen = wholeNumber(body.quoteVersion, 'quoteVersion', 1, MAX_PENCE)
    if (quote.version !== seen) throw new Refusal(409, 'This quote has changed since you loaded it')
    const open = await client.query<Line>(
      'select * from lines where quote_id = $1 and suggested_pence is not null order by position',
      [quote.id],
    )
    for (const line of open.rows) {
      await record(change, line, 'closed', line.suggested_pence!)
      await saveLine(change, { ...line, suggested_pence: null })
    }
    await client.query('update quotes set accepted_at = clock_timestamp() where id = $1', [quote.id])
  })

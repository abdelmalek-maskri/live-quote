import { createHash, randomBytes } from 'node:crypto'
import type { PoolClient } from 'pg'
import { loadActivities, loadActivity } from './activity.ts'
import { pool, transaction } from './db.ts'
import { MAX_PENCE, MAX_QUANTITY, Refusal, requiredText, wholeNumber, type Role } from './rules.ts'

const newSecret = () => randomBytes(32).toString('base64url')
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex')

// float8 holds whole pence exactly up to 2^53. The driver would return a bigint as a string.
const TOTAL = `(
  select coalesce(sum(quantity::bigint * price_pence), 0)::float8
  from lines where quote_id = quotes.id and included
) as total_pence`

export async function findWorkspace(cookie: string | undefined): Promise<number | undefined> {
  if (!cookie) return undefined
  const { rows } = await pool.query('select id from workspaces where cookie_hash = $1', [hash(cookie)])
  return rows[0]?.id
}

type NewLine = { description: string; optional: boolean; quantity: number; pricePence: number }
type NewQuote = { title: string; introduction: string; sellerName: string; clientName: string; lines: NewLine[] }

const SAMPLE: NewQuote = {
  title: 'Sample quote: new website',
  introduction: 'A new website for your business, with optional training so your team can update it.',
  sellerName: 'Sam',
  clientName: 'Sarah',
  lines: [
    { description: 'Website', optional: false, quantity: 1, pricePence: 400000 },
    { description: 'Training', optional: true, quantity: 1, pricePence: 50000 },
  ],
}

// With the largest price and quantity, more lines could push a total past exact whole pence.
const MAX_LINES = 40

function readNewQuote(body: Record<string, unknown>): NewQuote {
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > MAX_LINES) {
    throw new Refusal(400, `A quote must have 1 to ${MAX_LINES} lines`)
  }
  return {
    title: requiredText(body.title, 'The title', 120),
    introduction: requiredText(body.introduction, 'The introduction', 5000),
    sellerName: requiredText(body.sellerName, 'Your name', 80),
    clientName: requiredText(body.clientName, 'The client name', 80),
    lines: body.lines.map((line, i) => {
      if (typeof line?.optional !== 'boolean') throw new Refusal(400, `Line ${i + 1}: optional must be true or false`)
      return {
        description: requiredText(line.description, `Line ${i + 1}: the description`, 200),
        optional: line.optional,
        quantity: wholeNumber(line.quantity, `Line ${i + 1}: quantity`, 1, MAX_QUANTITY),
        pricePence: wholeNumber(line.pricePence, `Line ${i + 1}: pricePence`, 0, MAX_PENCE),
      }
    }),
  }
}

async function insertQuote(client: PoolClient, workspaceId: number, quote: NewQuote): Promise<string> {
  const code = newSecret()
  const { rows } = await client.query(
    `insert into quotes (workspace_id, code, title, introduction, seller_name, client_name)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [workspaceId, code, quote.title, quote.introduction, quote.sellerName, quote.clientName],
  )
  for (const [i, line] of quote.lines.entries()) {
    await client.query(
      `insert into lines (quote_id, position, description, optional, quantity, price_pence)
       values ($1, $2, $3, $4, $5, $6)`,
      [rows[0].id, i + 1, line.description, line.optional, line.quantity, line.pricePence],
    )
  }
  return code
}

export async function createWorkspace() {
  const cookie = newSecret()
  const id = await transaction(async (client) => {
    const { rows } = await client.query('insert into workspaces (cookie_hash) values ($1) returning id', [hash(cookie)])
    await insertQuote(client, rows[0].id, SAMPLE)
    return rows[0].id as number
  })
  return { id, cookie }
}

export function createQuote(workspaceId: number, body: Record<string, unknown>) {
  const quote = readNewQuote(body)
  return transaction((client) => insertQuote(client, workspaceId, quote))
}

// A client message waits for any later seller message. Deciding on a suggestion also answers the
// messages about that line, and while a suggestion is open the price rules cover them.
export const UNANSWERED_MESSAGE = `exists (
  select from messages m
  where m.quote_id = quotes.id and m.sender = 'client'
    and not exists (
      select from messages reply
      where reply.quote_id = quotes.id and reply.sender = 'seller' and reply.id > m.id
    )
    and not exists (
      select from price_history h
      where h.quote_id = quotes.id and h.line_id = m.line_id
        and h.event in ('approved', 'rejected', 'countered') and h.created_at > m.created_at
    )
    and not exists (select from lines l where l.id = m.line_id and l.suggested_pence is not null)
)`

const NEEDS_REPLY = `(
  exists (select from lines where quote_id = quotes.id and suggested_pence is not null)
  or ${UNANSWERED_MESSAGE}
) as needs_reply`

export async function listQuotes(workspaceId: number) {
  const { rows } = await pool.query(
    `select id, code, title, client_name, created_at, accepted_at, ${TOTAL}, ${NEEDS_REPLY}
     from quotes where workspace_id = $1 order by created_at desc, id desc`,
    [workspaceId],
  )
  const activity = await loadActivities(pool, rows.map((row) => row.id))
  return rows.map(({ id, ...quote }) => ({ ...quote, activity: activity.get(id) }))
}

export async function findOwner(code: string): Promise<number | undefined> {
  const { rows } = await pool.query('select workspace_id from quotes where code = $1', [code])
  return rows[0]?.workspace_id
}

export async function loadQuote(code: string, workspaceId: number | undefined) {
  const { rows } = await pool.query(
    `select id, workspace_id, code, title, introduction, seller_name, client_name,
            version, created_at, accepted_at, ${TOTAL}
     from quotes where code = $1`,
    [code],
  )
  if (!rows[0]) return undefined
  const { id, workspace_id, ...quote } = rows[0]
  // The version is read before the lines. If a change lands in between, the page holds an old
  // version with newer lines, so accepting is refused rather than agreeing to an unseen price.
  const isSeller = workspace_id === workspaceId
  const [lines, messages, history, activity] = await Promise.all([
    pool.query(
      `select id, description, optional, included, quantity, price_pence, suggested_pence, version
       from lines where quote_id = $1 order by position`,
      [id],
    ),
    pool.query('select id, line_id, sender, body, created_at from messages where quote_id = $1 order by id', [id]),
    pool.query(
      `select id, line_id, actor, event, old_pence, new_pence, created_at
       from price_history where quote_id = $1 order by id`,
      [id],
    ),
    isSeller ? loadActivity(pool, id) : undefined,
  ])
  return {
    role: isSeller ? 'seller' : 'client',
    ...quote,
    lines: lines.rows,
    messages: messages.rows,
    history: history.rows,
    activity,
  }
}

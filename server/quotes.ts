import { createHash, randomBytes } from 'node:crypto'
import { loadActivity } from './activity.ts'
import { pool, transaction } from './db.ts'
import type { Role } from './rules.ts'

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

export async function createWorkspace() {
  const cookie = newSecret()
  const id = await transaction(async (client) => {
    const workspace = await client.query(
      'insert into workspaces (cookie_hash) values ($1) returning id',
      [hash(cookie)],
    )
    const quote = await client.query(
      `insert into quotes (workspace_id, code, title, introduction, seller_name, client_name)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [
        workspace.rows[0].id,
        newSecret(),
        'Sample quote: new website',
        'A new website for your business, with optional training so your team can update it.',
        'Sam',
        'Sarah',
      ],
    )
    await client.query(
      `insert into lines (quote_id, position, description, optional, price_pence)
       values ($1, 1, 'Website', false, 400000), ($1, 2, 'Training', true, 50000)`,
      [quote.rows[0].id],
    )
    return workspace.rows[0].id as number
  })
  return { id, cookie }
}

export async function listQuotes(workspaceId: number) {
  const { rows } = await pool.query(
    `select code, title, client_name, version, created_at, accepted_at, ${TOTAL}
     from quotes where workspace_id = $1 order by created_at desc, id desc`,
    [workspaceId],
  )
  return rows
}

export async function findRole(code: string, workspaceId: number | undefined): Promise<Role | undefined> {
  const { rows } = await pool.query('select workspace_id from quotes where code = $1', [code])
  if (!rows[0]) return undefined
  return rows[0].workspace_id === workspaceId ? 'seller' : 'client'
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

import type { Pool, PoolClient } from 'pg'
import { changeQuote, Refusal, requireRole } from './rules.ts'

export type Activity = {
  section: string | null
  pricing_seconds: number
  visits: number
  last_seen_at: Date | null
}

const SECTIONS = ['introduction', 'pricing', 'messages']
const NEW_VISIT_AFTER = 30 * 60
// Reports come every 5 seconds. A longer gap means the page was asleep or cut off, so the rest is not counted.
const LONGEST_GAP = 10

export async function loadActivities(db: Pool | PoolClient, quoteIds: number[]): Promise<Map<number, Activity>> {
  const { rows } = await db.query<Activity & { id: number }>(
    `select q.id,
            (array_agg(section order by v.id desc))[1] as section,
            coalesce(sum(pricing_seconds), 0) as pricing_seconds,
            count(v.id)::int as visits,
            max(last_seen_at) as last_seen_at
     from unnest($1::int[]) as q (id) left join visits v on v.quote_id = q.id
     group by q.id`,
    [quoteIds],
  )
  return new Map(rows.map(({ id, ...activity }) => [id, activity]))
}

export const loadActivity = async (db: Pool | PoolClient, quoteId: number) =>
  (await loadActivities(db, [quoteId])).get(quoteId)!

// The time since the last report belongs to the section reported then. The server measures it,
// so two open windows cannot count the same second twice. "start" means the page has just
// become visible, so the time before it was hidden time.
export const recordActivity = (code: string, workspaceId: number | undefined, body: Record<string, unknown>) =>
  changeQuote(code, workspaceId, async (change) => {
    requireRole(change, 'client')
    const { section, start } = body
    if (typeof section !== 'string' || !SECTIONS.includes(section)) {
      throw new Refusal(400, `section must be one of ${SECTIONS.join(', ')}`)
    }
    if (typeof start !== 'boolean') throw new Refusal(400, 'start must be true or false')

    const { client, quote } = change
    const { rows } = await client.query<{ id: number; section: string; gap: number }>(
      `select id, section, extract(epoch from clock_timestamp() - last_seen_at)::float8 as gap
       from visits where quote_id = $1 order by id desc limit 1`,
      [quote.id],
    )
    const visit = rows[0]
    if (!visit || visit.gap > NEW_VISIT_AFTER) {
      await client.query(
        `insert into visits (quote_id, section, started_at, last_seen_at)
         values ($1, $2, clock_timestamp(), clock_timestamp())`,
        [quote.id, section],
      )
    } else {
      const seconds = start || visit.section !== 'pricing' ? 0 : Math.min(Math.max(visit.gap, 0), LONGEST_GAP)
      await client.query(
        `update visits set section = $2, pricing_seconds = pricing_seconds + $3, last_seen_at = clock_timestamp()
         where id = $1`,
        [visit.id, section, seconds],
      )
    }
    return { owner: quote.workspace_id, activity: await loadActivity(client, quote.id) }
  })

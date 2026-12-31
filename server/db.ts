import { readFile } from 'node:fs/promises'
import pg from 'pg'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10_000,
  query_timeout: 10_000,
})

// Neon closes idle connections. Without a listener that would crash the server.
pool.on('error', (err) => console.error('Idle database connection failed:', err.message))

export async function createTables() {
  await pool.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'))
}

export async function transaction<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let broken = false
  try {
    await client.query('begin')
    const result = await run(client)
    await client.query('commit')
    return result
  } catch (err) {
    try {
      await client.query('rollback')
    } catch (rollbackErr) {
      // Closing the connection makes Postgres roll back instead.
      console.error('Rollback failed:', rollbackErr)
      broken = true
    }
    throw err
  } finally {
    client.release(broken)
  }
}

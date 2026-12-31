import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function findPostgres(): string {
  const installed = ['/opt/homebrew/opt', '/usr/local/opt', '/usr/lib/postgresql']
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => readdirSync(dir).map((name) => join(dir, name, 'bin')))
  const bin = [process.env.PG_BIN, ...installed].find((dir) => dir && existsSync(join(dir, 'postgres')))
  if (!bin) throw new Error('Postgres was not found. Install it or set PG_BIN to the folder that holds it.')
  return bin
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })

// Tests always get their own throwaway database, so they can never touch the one in .env.
export async function startPostgres() {
  const bin = findPostgres()
  const dir = mkdtempSync(join(tmpdir(), 'live-quote-'))
  const data = join(dir, 'data')
  const port = await freePort()
  const env = { ...process.env, LC_ALL: 'C' }
  execFileSync(join(bin, 'initdb'), ['-D', data, '-U', 'test', '-A', 'trust', '-E', 'UTF8', '--no-sync'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env,
  })
  execFileSync(
    join(bin, 'pg_ctl'),
    ['-D', data, '-l', join(dir, 'log'), '-w', '-o', `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`, 'start'],
    { stdio: ['ignore', 'ignore', 'inherit'], env },
  )
  return {
    url: `postgres://test@127.0.0.1:${port}/postgres`,
    stop() {
      execFileSync(join(bin, 'pg_ctl'), ['-D', data, '-m', 'immediate', 'stop'], { stdio: 'ignore', env })
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

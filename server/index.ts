import { fileURLToPath } from 'node:url'
import express, { type ErrorRequestHandler, type Request } from 'express'
import { createTables } from './db.ts'
import { createWorkspace, findWorkspace, listQuotes, loadQuote } from './quotes.ts'

const COOKIE = 'workspace'
// Browsers cap cookies at 400 days, so every dashboard load renews it.
const COOKIE_AGE = 400 * 24 * 60 * 60 * 1000

const readCookie = (req: Request) =>
  req.headers.cookie?.split('; ').find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)

const app = express()
app.disable('x-powered-by')
// Render ends HTTPS at its proxy. This lets req.secure see the original protocol.
app.set('trust proxy', 1)

app.use((_req, res, next) => {
  // The client link is a secret, so it must not reach other sites as a referrer.
  res.set('Referrer-Policy', 'no-referrer')
  next()
})

app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

app.get('/api/quotes', async (req, res) => {
  let cookie = readCookie(req)
  let workspaceId = await findWorkspace(cookie)
  if (!cookie || !workspaceId) {
    const workspace = await createWorkspace()
    cookie = workspace.cookie
    workspaceId = workspace.id
  }
  res.cookie(COOKIE, cookie, { httpOnly: true, secure: req.secure, sameSite: 'lax', maxAge: COOKIE_AGE })
  res.json(await listQuotes(workspaceId))
})

app.get('/api/quotes/:code', async (req, res) => {
  const quote = await loadQuote(req.params.code, await findWorkspace(readCookie(req)))
  if (!quote) {
    res.status(404).json({ error: 'Quote not found' })
    return
  }
  res.json(quote)
})

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' })
})

app.use(express.static(fileURLToPath(new URL('../dist', import.meta.url))))

const onError: ErrorRequestHandler = (err, _req, res, next) => {
  console.error(err)
  if (res.headersSent) return next(err)
  res.status(500).json({ error: 'Something went wrong' })
}
app.use(onError)

await createTables()
const port = Number(process.env.PORT) || 3000
app.listen(port, (err) => {
  if (err) throw err
  console.log(`Live Quote is listening on port ${port}`)
})

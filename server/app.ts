import { fileURLToPath } from 'node:url'
import express, { type ErrorRequestHandler, type Request, type Response } from 'express'
import { createWorkspace, findWorkspace, listQuotes, loadQuote } from './quotes.ts'
import { acceptQuote, decideSuggestion, sendMessage, suggestPrice, updateLine } from './rules.ts'

const COOKIE = 'workspace'
// Browsers cap cookies at 400 days, so every dashboard load renews it.
const COOKIE_AGE = 400 * 24 * 60 * 60 * 1000

const readCookie = (req: Request) =>
  req.headers.cookie?.split('; ').find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)

// Anything that is not a plain id becomes 0, which no line has.
const lineId = (text: string) => (/^\d{1,9}$/.test(text) ? Number(text) : 0)

export const app = express()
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
app.use('/api', express.json())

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

async function sendQuote(res: Response, code: string, workspaceId: number | undefined) {
  const quote = await loadQuote(code, workspaceId)
  if (!quote) {
    res.status(404).json({ error: 'Quote not found' })
    return
  }
  res.json(quote)
}

app.get('/api/quotes/:code', async (req, res) => {
  await sendQuote(res, req.params.code, await findWorkspace(readCookie(req)))
})

app.patch('/api/quotes/:code/lines/:id', async (req, res) => {
  const workspaceId = await findWorkspace(readCookie(req))
  await updateLine(req.params.code, workspaceId, lineId(req.params.id), req.body ?? {})
  await sendQuote(res, req.params.code, workspaceId)
})

app.post('/api/quotes/:code/lines/:id/suggestion', async (req, res) => {
  const workspaceId = await findWorkspace(readCookie(req))
  await suggestPrice(req.params.code, workspaceId, lineId(req.params.id), req.body ?? {})
  await sendQuote(res, req.params.code, workspaceId)
})

app.post('/api/quotes/:code/lines/:id/decision', async (req, res) => {
  const workspaceId = await findWorkspace(readCookie(req))
  await decideSuggestion(req.params.code, workspaceId, lineId(req.params.id), req.body ?? {})
  await sendQuote(res, req.params.code, workspaceId)
})

app.post('/api/quotes/:code/messages', async (req, res) => {
  const workspaceId = await findWorkspace(readCookie(req))
  await sendMessage(req.params.code, workspaceId, req.body ?? {})
  await sendQuote(res, req.params.code, workspaceId)
})

app.post('/api/quotes/:code/accept', async (req, res) => {
  const workspaceId = await findWorkspace(readCookie(req))
  await acceptQuote(req.params.code, workspaceId, req.body ?? {})
  await sendQuote(res, req.params.code, workspaceId)
})

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' })
})

app.use(express.static(fileURLToPath(new URL('../dist', import.meta.url))))

const onError: ErrorRequestHandler = (err, _req, res, next) => {
  // Refused changes and requests Express cannot read carry a 4xx status and a safe message.
  if (err.status >= 400 && err.status < 500) {
    res.status(err.status).json({ error: err.message })
    return
  }
  console.error(err)
  if (res.headersSent) return next(err)
  res.status(500).json({ error: 'Something went wrong' })
}
app.use(onError)

import type { IncomingMessage } from 'node:http'

export const COOKIE = 'workspace'

export const readCookie = (req: IncomingMessage) =>
  req.headers.cookie?.split('; ').find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)

import { app } from './app.ts'
import { createTables } from './db.ts'
import { attachLive } from './live.ts'

await createTables()
const port = Number(process.env.PORT) || 3000
const server = app.listen(port, (err) => {
  if (err) throw err
  console.log(`Live Quote is listening on port ${port}`)
})
attachLive(server)

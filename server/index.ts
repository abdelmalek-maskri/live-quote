import { app } from './app.ts'
import { createTables } from './db.ts'

await createTables()
const port = Number(process.env.PORT) || 3000
app.listen(port, (err) => {
  if (err) throw err
  console.log(`Live Quote is listening on port ${port}`)
})

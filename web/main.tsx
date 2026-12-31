import { createRoot } from 'react-dom/client'
import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/hanken-grotesk'
import { HomePage } from './HomePage.tsx'
import { NewQuotePage } from './NewQuotePage.tsx'
import { QuotePage } from './QuotePage.tsx'
import './style.css'

const code = /^\/q\/([^/]+)\/?$/.exec(location.pathname)?.[1]

const page = code ? (
  <QuotePage code={code} />
) : location.pathname === '/new' ? (
  <NewQuotePage />
) : (
  <HomePage />
)

createRoot(document.getElementById('root')!).render(page)

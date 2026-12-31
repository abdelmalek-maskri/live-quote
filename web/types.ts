export type Role = 'seller' | 'client'

export type Line = {
  id: number
  description: string
  optional: boolean
  included: boolean
  quantity: number
  price_pence: number
  suggested_pence: number | null
  version: number
}

export type Message = { id: number; line_id: number | null; sender: Role; body: string; created_at: string }

export type PriceEvent = {
  id: number
  line_id: number
  actor: Role
  event: 'suggested' | 'approved' | 'rejected' | 'countered' | 'changed' | 'closed'
  old_pence: number
  new_pence: number
  created_at: string
}

export type Section = 'introduction' | 'pricing' | 'messages'

export type Activity = {
  section: Section | null
  pricing_seconds: number
  visits: number
  last_seen_at: string | null
}

export type Quote = {
  role: Role
  code: string
  title: string
  introduction: string
  seller_name: string
  client_name: string
  version: number
  accepted_at: string | null
  total_pence: number
  lines: Line[]
  messages: Message[]
  history: PriceEvent[]
  activity?: Activity
}

export type Presence = { seller: boolean; client: boolean }

export type QuoteSummary = {
  code: string
  title: string
  client_name: string
  created_at: string
  accepted_at: string | null
  total_pence: number
  needs_reply: boolean
  activity: Activity
}

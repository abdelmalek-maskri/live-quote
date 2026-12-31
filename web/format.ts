const whole = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 })
const exact = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' })

export const pounds = (pence: number) => (pence % 100 === 0 ? whole : exact).format(pence / 100)

// Works on the digits, because 19.99 * 100 is not exactly 1999 in floating point.
export function poundsToPence(text: string): number | undefined {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(text.replace(/[£,\s]/g, ''))
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : undefined
}

export const percentLower = (from: number, to: number) =>
  `${((1 - to / from) * 100).toLocaleString('en-GB', { maximumFractionDigits: 1 })}%`

export function duration(seconds: number) {
  const s = Math.floor(seconds)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const dateTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const date = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

export const clock = (iso: string) => time.format(new Date(iso))

export function day(iso: string) {
  const then = new Date(iso)
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (then.toDateString() === new Date().toDateString()) return 'Today'
  return then.toDateString() === yesterday.toDateString() ? 'Yesterday' : date.format(then)
}

export function when(iso: string) {
  const date = new Date(iso)
  return date.toDateString() === new Date().toDateString() ? `today at ${time.format(date)}` : dateTime.format(date)
}

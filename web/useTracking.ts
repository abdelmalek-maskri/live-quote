import { useEffect } from 'react'
import type { Section } from './types.ts'

const REPORT_EVERY = 5000

// The section being used, as long as it is on screen. Otherwise the one in the middle of the screen.
function currentSection(): Section {
  const field = document.activeElement
  if (field?.matches('input, select, textarea, button')) {
    const { top, bottom } = field.getBoundingClientRect()
    const used = field.closest<HTMLElement>('[data-section]')
    if (used && bottom > 0 && top < window.innerHeight) return used.dataset.section as Section
  }
  let current: Section = 'introduction'
  for (const element of document.querySelectorAll<HTMLElement>('[data-section]')) {
    if (element.getBoundingClientRect().top <= window.innerHeight / 2) current = element.dataset.section as Section
  }
  return current
}

// Reports which section the client is reading, immediately on a change and every 5 seconds.
// The server measures the time, and nothing is sent while the tab is hidden.
export function useTracking(code: string, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let section = currentSection()
    let timer: ReturnType<typeof setInterval> | undefined

    // One report at a time. Two sent together could be saved in the wrong order.
    let last: Promise<unknown> = Promise.resolve()
    const report = (start = false) => {
      const body = JSON.stringify({ section, start })
      last = last.then(() =>
        fetch(`/api/quotes/${code}/activity`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          keepalive: true,
          signal: AbortSignal.timeout(REPORT_EVERY),
        }).catch((err) => console.error('Reporting activity failed:', err)),
      )
    }

    const update = () => {
      const next = currentSection()
      if (next === section) return
      section = next
      if (!document.hidden) report()
    }

    const onVisibility = () => {
      clearInterval(timer)
      if (document.hidden) {
        report() // counts the seconds since the last report
      } else {
        section = currentSection()
        report(true)
        timer = setInterval(() => report(), REPORT_EVERY)
      }
    }

    if (!document.hidden) onVisibility()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('scroll', update, { passive: true })
    document.addEventListener('focusin', update)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('scroll', update)
      document.removeEventListener('focusin', update)
    }
  }, [code, enabled])
}

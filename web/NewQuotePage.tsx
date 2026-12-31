import { useEffect, useRef, useState, type FormEvent } from 'react'
import { pounds, poundsToPence } from './format.ts'

type Line = { key: number; description: string; quantity: string; price: string; optional: boolean }
type Details = { title: string; clientName: string; sellerName: string; introduction: string }

const MAX_LINES = 40
const MAX_PENCE = 2_147_483_647
const NOT_BLANK = '.*\\S.*' // "required" alone accepts a field with only spaces

const emptyLine = (key: number): Line => ({ key, description: '', quantity: '1', price: '', optional: false })

function priceProblem(price: string) {
  const pence = poundsToPence(price)
  if (pence === undefined) return 'Enter a price such as 3500 or 3500.50'
  if (pence > MAX_PENCE) return `The highest price is ${pounds(MAX_PENCE)}`
}

const lineTotal = (line: Line) => (poundsToPence(line.price) ?? 0) * (Number(line.quantity) || 0)

export function NewQuotePage() {
  const [details, setDetails] = useState<Details>({ title: '', clientName: '', sellerName: '', introduction: '' })
  const [lines, setLines] = useState<Line[]>([emptyLine(0)])
  const [reviewing, setReviewing] = useState(false)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const heading = useRef<HTMLHeadingElement>(null)
  const nextKey = useRef(1)
  const total = lines.reduce((sum, line) => sum + lineTotal(line), 0)

  useEffect(() => {
    document.title = reviewing ? 'Check your quote | Live Quote' : 'New quote | Live Quote'
    window.scrollTo(0, 0)
    // Tells a screen reader that the page has moved to the next step.
    heading.current!.focus()
  }, [reviewing])

  const changeDetails = (change: Partial<Details>) => setDetails({ ...details, ...change })
  const changeLine = (key: number, change: Partial<Line>) =>
    setLines(lines.map((line) => (line.key === key ? { ...line, ...change } : line)))

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setChecked(true)
    const wrong = lines.findIndex((line) => priceProblem(line.price))
    if (wrong >= 0) {
      event.currentTarget.querySelectorAll<HTMLInputElement>('input[name="price"]')[wrong].focus()
      return
    }
    setError(undefined)
    setReviewing(true)
  }

  async function create() {
    setBusy(true)
    setError(undefined)
    try {
      const res = await fetch('/api/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...details,
          lines: lines.map((line) => ({
            description: line.description,
            optional: line.optional,
            quantity: Number(line.quantity),
            pricePence: poundsToPence(line.price),
          })),
        }),
        signal: AbortSignal.timeout(20_000),
      })
      const data = await res.json()
      if (res.ok) {
        // Replaces the form, so the back button cannot return to it and create the quote twice.
        location.replace(`/q/${data.code}`)
        return
      }
      setError(data.error)
    } catch (err) {
      console.error(err)
      setError('The server did not answer. Check the dashboard before trying again, in case the quote was created.')
    }
    setBusy(false)
  }

  if (reviewing) {
    return (
      <main className="new">
        <h1 ref={heading} tabIndex={-1}>
          Check your quote
        </h1>
        <p className="lead">This is what {details.clientName} will see.</p>

        <h2>{details.title}</h2>
        <p className="parties">
          From <b className="ink-seller">{details.sellerName}</b> to <b className="ink-client">{details.clientName}</b>
        </p>
        <p className="lead">{details.introduction}</p>
        <ul>
          {lines.map((line) => (
            <li key={line.key} className="review-line">
              <h3>{line.description}</h3>
              <span className="figure">{pounds(lineTotal(line))}</span>
              <p className="quiet">
                {line.quantity} at {pounds(poundsToPence(line.price)!)}
                {line.optional && ', optional'}
              </p>
            </li>
          ))}
        </ul>
        <div className="total">
          <span>Total</span>
          <strong>{pounds(total)}</strong>
        </div>
        <p className="fixed-note">
          Once you create the quote, its text and lines cannot be changed. You can still change prices. You will get a
          link to send to {details.clientName}.
        </p>
        {error && (
          <p className="problem" role="alert">
            {error}
          </p>
        )}
        <div className="buttons">
          <button className="accept" disabled={busy} onClick={create}>
            {busy ? 'Creating…' : 'Create quote'}
          </button>
          <button disabled={busy} onClick={() => setReviewing(false)}>
            Go back and edit
          </button>
        </div>
      </main>
    )
  }

  return (
    <main className="new">
      <a className="button back" href="/">
        <span aria-hidden="true">←</span> All quotes
      </a>
      <h1 ref={heading} tabIndex={-1}>
        New quote
      </h1>
      <form onSubmit={review}>
        <div className="details">
          <label>
            Your name
            <input
              required
              pattern={NOT_BLANK}
              maxLength={80}
              autoComplete="name"
              value={details.sellerName}
              onChange={(event) => changeDetails({ sellerName: event.target.value })}
            />
          </label>
          <label>
            Client name
            <input
              required
              pattern={NOT_BLANK}
              maxLength={80}
              autoComplete="off"
              value={details.clientName}
              onChange={(event) => changeDetails({ clientName: event.target.value })}
            />
          </label>
          <label className="wide">
            Title
            <input
              required
              pattern={NOT_BLANK}
              maxLength={120}
              value={details.title}
              onChange={(event) => changeDetails({ title: event.target.value })}
            />
          </label>
          <label className="wide">
            Introduction
            <textarea
              required
              rows={4}
              maxLength={5000}
              value={details.introduction}
              onChange={(event) => changeDetails({ introduction: event.target.value })}
            />
          </label>
        </div>

        <h2>Pricing</h2>
        <ul>
          {lines.map((line, i) => {
            const problem = checked ? priceProblem(line.price) : undefined
            return (
              <li key={line.key} className="draft-line">
                <label>
                  Description
                  <input
                    required
                    pattern={NOT_BLANK}
                    maxLength={200}
                    autoFocus={line.key > 0}
                    value={line.description}
                    onChange={(event) => changeLine(line.key, { description: event.target.value })}
                  />
                </label>
                <label>
                  Quantity
                  <input
                    type="number"
                    required
                    min={1}
                    max={100000}
                    step={1}
                    value={line.quantity}
                    onChange={(event) => changeLine(line.key, { quantity: event.target.value })}
                  />
                </label>
                <label>
                  Price each (£)
                  <input
                    name="price"
                    required
                    inputMode="decimal"
                    autoComplete="off"
                    aria-invalid={!!problem}
                    aria-describedby={problem && `price-problem-${line.key}`}
                    value={line.price}
                    onChange={(event) => changeLine(line.key, { price: event.target.value })}
                  />
                </label>
                <div className="draft-foot">
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={line.optional}
                      onChange={(event) => changeLine(line.key, { optional: event.target.checked })}
                    />
                    Optional, the client can remove it
                  </label>
                  {problem && (
                    <p className="problem" id={`price-problem-${line.key}`}>
                      {problem}
                    </p>
                  )}
                  {lines.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => setLines(lines.filter((other) => other.key !== line.key))}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
        {lines.length < MAX_LINES && (
          <button
            type="button"
            className="add-line"
            onClick={() => setLines([...lines, emptyLine(nextKey.current++)])}
          >
            Add a line
          </button>
        )}
        <div className="total">
          <span>Total</span>
          <strong>{pounds(total)}</strong>
        </div>
        <button className="accept">Review quote</button>
      </form>
    </main>
  )
}

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { percentLower, pounds, poundsToPence } from './format.ts'
import type { Line, Quote } from './types.ts'

export type Save = (method: string, path: string, body: object) => Promise<boolean>

type Props = { line: Line; quote: Quote; busy: boolean; save: Save }

export function LineItem({ line, quote, busy, save }: Props) {
  const [editing, setEditing] = useState(false)
  const isSeller = quote.role === 'seller'
  const locked = quote.accepted_at !== null
  const suggested = line.suggested_pence
  const path = `/lines/${line.id}`
  const lineVersion = line.version

  // Marks the line for a moment when it changes, so a change by the other side is noticed.
  const row = useRef<HTMLLIElement>(null)
  const shown = useRef(line.version)
  useEffect(() => {
    if (shown.current === line.version) return
    shown.current = line.version
    row.current?.animate([{ backgroundColor: 'var(--mark)' }, { backgroundColor: 'transparent' }], {
      duration: 1600,
      easing: 'ease-out',
    })
  }, [line.version])

  const decide = (decision: 'approve' | 'reject') => save('POST', `${path}/decision`, { lineVersion, decision })

  async function sendPrice(pricePence: number, note?: string) {
    const saved = isSeller
      ? await save('PATCH', path, { lineVersion, pricePence })
      : await save('POST', `${path}/suggestion`, { lineVersion, pricePence, note })
    if (saved) setEditing(false)
  }

  return (
    <li ref={row} id={`line-${line.id}`} className={line.included ? 'line' : 'line line-off'}>
      <div className="line-what">
        <h3>{line.description}</h3>
        {line.optional &&
          (isSeller || locked ? (
            <p className="quiet">Optional, {line.included ? 'included' : 'not included'}</p>
          ) : (
            <label className="switch">
              <input
                type="checkbox"
                checked={line.included}
                disabled={busy}
                onChange={(event) => save('PATCH', path, { lineVersion, included: event.target.checked })}
              />
              Include this optional item
            </label>
          ))}
      </div>

      <div className="line-quantity">
        <span className="label">Quantity</span>
        {isSeller || locked ? (
          <span className="figure">{line.quantity}</span>
        ) : (
          <Quantity key={line.quantity} line={line} busy={busy} save={save} />
        )}
      </div>

      <div className="line-price">
        <span className="label">Each</span>
        <span className={suggested === null ? 'figure' : 'figure struck'}>{pounds(line.price_pence)}</span>
        {suggested !== null && <span className="figure ink-client">{pounds(suggested)}</span>}
      </div>

      <div className="line-total">
        <span className="label">Line total</span>
        <span className="figure">{line.included ? pounds(line.price_pence * line.quantity) : 'Not included'}</span>
      </div>

      {!locked && (
        <div className="line-actions">
          {suggested !== null && (
            <p className="ink-client">
              {isSeller ? `${quote.client_name} suggests` : 'You suggested'} {pounds(suggested)},{' '}
              {percentLower(line.price_pence, suggested)} lower.
              {!isSeller && ` The total stays the same until ${quote.seller_name} replies.`}
            </p>
          )}
          <div className="buttons">
            {isSeller && suggested !== null && (
              <>
                <button className="solid" disabled={busy} onClick={() => decide('approve')}>
                  Approve {pounds(suggested)}
                </button>
                <button disabled={busy} onClick={() => decide('reject')}>
                  Reject
                </button>
              </>
            )}
            {!editing && (isSeller || line.price_pence > 0) && (
              <button disabled={busy} onClick={() => setEditing(true)}>
                {isSeller
                  ? suggested === null
                    ? 'Change price'
                    : 'Counter'
                  : suggested === null
                    ? 'Suggest a price'
                    : 'Change suggestion'}
              </button>
            )}
          </div>
          {editing && (
            <PriceForm
              line={line}
              isSeller={isSeller}
              sellerName={quote.seller_name}
              busy={busy}
              onSend={sendPrice}
              onCancel={() => setEditing(false)}
            />
          )}
        </div>
      )}
    </li>
  )
}

function Quantity({ line, busy, save }: { line: Line; busy: boolean; save: Save }) {
  const [text, setText] = useState(String(line.quantity))

  function submit(event: FormEvent) {
    event.preventDefault()
    save('PATCH', `/lines/${line.id}`, { lineVersion: line.version, quantity: Number(text) })
  }

  return (
    <form className="quantity" onSubmit={submit}>
      <input
        type="number"
        min={1}
        max={100000}
        step={1}
        required
        value={text}
        aria-label={`Quantity of ${line.description}`}
        onChange={(event) => setText(event.target.value)}
      />
      {text !== String(line.quantity) && <button disabled={busy}>Update</button>}
    </form>
  )
}

type PriceFormProps = {
  line: Line
  isSeller: boolean
  sellerName: string
  busy: boolean
  onSend: (pence: number, note?: string) => void
  onCancel: () => void
}

function PriceForm({ line, isSeller, sellerName, busy, onSend, onCancel }: PriceFormProps) {
  const [problem, setProblem] = useState<string>()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const pence = poundsToPence(String(form.get('price')))
    if (pence === undefined) return setProblem('Enter a price such as 3500 or 3500.50')
    if (!isSeller && pence >= line.price_pence) {
      return setProblem(`Suggest a price below ${pounds(line.price_pence)}`)
    }
    setProblem(undefined)
    onSend(pence, String(form.get('note') ?? '').trim() || undefined)
  }

  return (
    <form className="price-form" onSubmit={submit}>
      <label>
        {isSeller ? 'New price each, in pounds' : 'Your price each, in pounds'}
        <input name="price" inputMode="decimal" autoComplete="off" autoFocus required aria-invalid={!!problem} />
      </label>
      {!isSeller && (
        <label>
          Reason for {sellerName} (optional)
          <textarea name="note" rows={2} maxLength={5000} />
        </label>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <div className="buttons">
        <button className="solid" disabled={busy}>
          {isSeller ? 'Set this price' : 'Send suggestion'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

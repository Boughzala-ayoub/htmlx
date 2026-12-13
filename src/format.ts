import { attr, warn, type Cleanup, type Resolve } from './attributes'
import type { Ref, Value } from './state'

export function asText(value: Value | undefined) {
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '')
}

function write(el: Element, next: string) {
  if (el.textContent !== next || el.childElementCount) el.textContent = next
}

function calendar(value: Value | undefined) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return
  const date = new Date(value + 'T00:00:00Z')
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return date
}

// Both x-text and displayed x-calc values use the same formatter. Locale
// and currency edits rebuild the formatter without changing the source.
export function display(el: Element, resolve: Resolve, cleanup: Cleanup, calculated = false) {
  const style = attr(el, 'x-format')?.trim()
  const precision = attr(el, 'x-precision')?.trim()
  if (style === undefined && !calculated) {
    if (precision !== undefined) warn(el, 'Use x-precision with a numeric x-format or a displayed x-calc')
    return (value: Value | undefined) => write(el, asText(value))
  }
  if (calculated && style === 'date') return warn(el, 'Use x-format="date" with x-text and a YYYY-MM-DD string')
  if (precision !== undefined && (!/^(?:[0-9]|1[0-9]|20)$/.test(precision) || style === 'date')) {
    return warn(el, 'Use x-precision="0" through "20" on numeric output')
  }
  const digits = precision === undefined ? undefined : Number(precision)
  if (style === undefined) return (value: Value | undefined) => {
    const text = typeof value !== 'number' ? '' : digits === undefined ? String(value) :
      value.toFixed(digits).replace(/^-0(?=$|\.0+$)/, '0')
    write(el, text)
  }
  if (style !== 'number' && style !== 'currency' && style !== 'percent' && style !== 'date') {
    return warn(el, 'Expected x-format="number", "currency", "percent" or "date"')
  }

  const kind = style === 'number' ? 'decimal' : style
  const inputs: Ref[] = []
  function option(key: string, fallback: string) {
    const raw = attr(el, key)?.trim() ?? fallback
    const match = /^\{([^{}]+)\}$/.exec(raw)
    if (!match) return () => raw
    const ref = resolve(match[1]!)
    if (ref) inputs.push(ref)
    return () => typeof ref?.value === 'string' ? ref.value.trim() : ''
  }
  const locale = option('x-locale', document.documentElement.lang.trim() || navigator.language)
  const currency = style === 'currency' ? option('x-currency', 'USD') : undefined
  let latest: Value | undefined
  let formatter: Intl.NumberFormat | Intl.DateTimeFormat | undefined

  function render(value: Value | undefined) {
    latest = value
    const n = style === 'date' ? calendar(value)?.getTime() : value
    if (!formatter || typeof n !== 'number') return write(el, '')
    const text = formatter.format(n)
    // Compare formatted output so currency defaults and non-Latin digits
    // round small negatives to the locale's ordinary zero, too.
    write(el, n <= 0 && formatter instanceof Intl.NumberFormat && text === formatter.format(-0)
      ? formatter.format(0) : text)
  }
  function configure() {
    try {
      formatter = kind === 'date'
        ? new Intl.DateTimeFormat(locale(), { year:'numeric', month:'short', day:'numeric', timeZone:'UTC' })
        : new Intl.NumberFormat(locale(), {
            style: kind, currency: currency?.(),
            minimumFractionDigits: digits, maximumFractionDigits: digits,
          })
    } catch {
      formatter = undefined
      warn(el, 'Check the locale and currency in x-format')
    }
  }
  let ready = false
  for (const ref of inputs) cleanup(ref.subscribe(() => {
    if (!ready) return
    configure()
    render(latest)
  }))
  configure()
  ready = true
  return render
}

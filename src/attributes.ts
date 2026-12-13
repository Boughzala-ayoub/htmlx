import type { Ref } from './state'

export const actions = ['x-increment', 'x-decrement', 'x-reset', 'x-toggle', 'x-set', 'x-append', 'x-remove', 'x-emit'] as const
export const methods = ['x-get', 'x-post', 'x-put', 'x-patch', 'x-delete'] as const
export const feedback = ['x-loading', 'x-error', 'x-empty', 'x-success'] as const
export const liveAttributes = ['x-sse', 'x-sse-event', 'x-poll']
export type Action = typeof actions[number]
export const listAttributes = ['x-filter', 'x-query', 'x-where', 'x-sort', 'x-count']
export const domAttributes = ['x-attr', 'x-src', 'x-href', 'x-disabled', 'x-readonly', 'x-required']
export const attributes = ['x-state', 'x-value', 'x-text', 'x-model', 'x-show', 'x-if',
  'x-for', 'x-key', ...listAttributes, 'x-on', 'x-when', 'x-from', 'x-to', 'x-reset-after', ...actions,
  ...methods, ...feedback, ...liveAttributes, 'x-as', 'x-pick', 'x-target', 'x-swap', 'x-body',
  'x-delay', 'x-timeout', 'x-reload', 'x-cancel', 'x-watch', 'x-optimistic', 'x-component', 'x-use', 'x-props', 'x-bind',
  'x-store', 'x-router', 'x-route', 'x-title', 'x-link', 'x-replace', 'x-validate',
  'x-calc', 'x-precision', 'x-persist', 'x-class', ...domAttributes, 'x-format', 'x-locale', 'x-currency']
export const selector = [...attributes.map(attr => '[' + attr + ']'), 'slot'].join(',')
export const namePattern = /^[a-zA-Z_][\w-]*$/
export const pathPattern = /^[a-zA-Z_][\w-]*(?:\.[a-zA-Z_][\w-]*)*$/
export const customEvent = /^htmlx:[a-zA-Z_][\w-]*$/
export const flags = [
  ['disabled', 'button,input,select,textarea,fieldset,option,optgroup'],
  ['required', 'input,select,textarea'],
  ['readonly', 'input,textarea'],
] as const

export function bindable(name: string) {
  return /^(?:alt|title|placeholder|datetime|width|height|min|max|step|minlength|maxlength|(?:aria|data)-[a-z][a-z0-9_-]*)$/.test(name)
    && !['data-request','data-live','aria-busy','aria-current'].includes(name)
}

// Named form controls can hide methods on their owning form.
export function attr(el: Element, name: string) {
  return Element.prototype.getAttribute.call(el, name)
}

export function warn(el: Element, message: string) {
  console.warn('[HTMLX] ' + message, el)
}

export function parse(el: Element) {
  const name = attr(el, 'x-state')?.trim()
  const store = attr(el, 'x-store')?.trim()
  const raw = attr(el, 'x-value')
  if (name !== undefined && !namePattern.test(name)) warn(el, 'Expected a name in x-state')
  if (store !== undefined && !namePattern.test(store)) warn(el, 'Expected a name in x-store')
  if (name !== undefined && store !== undefined) warn(el, 'Put x-state and x-store on separate elements')
  if (raw !== null && name === undefined && store === undefined) warn(el, 'x-value needs x-state or x-store on the same element')
  const present = actions.filter(key => attr(el, key) !== null)
  const network = methods.filter(key => attr(el, key) !== null)
  if (!network.length && liveAttributes.some(key => attr(el, key) !== null)) warn(el, 'Live updates need x-get')
  if (!network.length && attr(el, 'x-optimistic') !== null) warn(el, 'x-optimistic needs a write request')
  if (!network.length && !present.length && attr(el, 'x-watch') !== null) warn(el, 'x-watch needs an action or x-get')
  const count = present.length + network.length + Number(attr(el, 'x-reload') !== null) + Number(attr(el, 'x-cancel') !== null)
  if (count > 1) warn(el, 'Use only one action per element')
  return {
    name: name && namePattern.test(name) ? name : undefined, raw,
    store: name === undefined && store && namePattern.test(store) ? store : undefined,
    action: count === 1 ? present[0] : undefined,
    method: count === 1 ? network[0] : undefined,
    control: count !== 1 ? undefined : attr(el, 'x-reload') !== null ? 'reload' : attr(el, 'x-cancel') !== null ? 'cancel' : undefined,
  }
}

export type Resolve = (path: string) => Ref | undefined
export type Cleanup = (dispose: () => void) => void

// Grammar: [!]path or path operator JSON-scalar. No code or property calls.
export function condition(el: Element, source: string, resolve: Resolve) {
  const match = /^(!?)\s*([\w.-]+)(?:\s*(==|!=|>=|<=|>|<)\s*(.+))?$/.exec(source.trim())
  if (!match || (match[1] && match[3])) return warn(el, 'Invalid condition ' + source)
  const ref = resolve(match[2]!)
  if (!ref) return
  const op = match[3]
  let expected: unknown
  if (op) {
    try { expected = JSON.parse(match[4]!) } catch { return warn(el, 'Expected a JSON literal in ' + source) }
    if (expected !== null && typeof expected === 'object') return warn(el, 'Compare a scalar value')
    if (!['==', '!='].includes(op) && !Number.isFinite(expected)) return warn(el, 'Expected a number in ' + source)
  }
  const test = () => {
    const value = ref.value
    if (value === undefined) return false
    if (!op) return match[1] ? !value : Boolean(value)
    if (op === '==') return value === expected
    if (op === '!=') return value !== expected
    if (typeof value !== 'number' || typeof expected !== 'number') return false
    switch (op) {
      case '>': return value > expected
      case '<': return value < expected
      case '>=': return value >= expected
      default: return value <= expected
    }
  }
  return { test, ref }
}

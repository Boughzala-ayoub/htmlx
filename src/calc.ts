import { attr, namePattern, pathPattern, warn, type Cleanup, type Resolve } from './attributes'
import { read, Ref, State, type Value } from './state'
import { display } from './format'

type Term = (item?: Value) => number
export const calculated = new WeakMap<Element, Ref>()

function numeric(value: Value | undefined) {
  return typeof value === 'number' ? value : NaN
}

// Compile a bounded arithmetic grammar into closures over resolved references.
// Inside sum(list, expression) paths are relative to each individual item.
export function compile(source: string, resolve: Resolve) {
  const tokens = source.match(/\{[^{}]*\}|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|\S/g) ?? []
  if (tokens.length > 128) throw Error('Too many tokens')
  const refs = new Map<string, Ref>()
  let at = 0
  const take = (token: string) => {
    if (tokens[at] !== token) return false
    at++
    return true
  }
  function expect(token: string) {
    if (!take(token)) throw Error('Expected ' + token)
  }
  function path(token: string) {
    const name = token.startsWith('{') ? token.slice(1, -1) : token
    if (!pathPattern.test(name)) throw Error('Expected a field')
    return name
  }
  function reference(name: string) {
    const ref = refs.get(name) ?? resolve(name)
    if (!ref) throw Error('Unknown field ' + name)
    refs.set(name, ref)
    return ref
  }
  function atom(row: boolean): Term {
    if (take('-')) {
      const term = atom(row)
      return item => -term(item)
    }
    if (take('+')) return atom(row)
    if (take('(')) {
      const term = expression(row)
      expect(')')
      return term
    }
    const token = tokens[at++] ?? ''
    if (/^[\d.]/.test(token)) {
      const n = Number(token)
      if (!Number.isFinite(n)) throw Error('Invalid number')
      return () => n
    }
    if (take('(')) {
      if (token === 'sum' && !row) {
        const list = reference(path(tokens[at++] ?? ''))
        const term = take(',') ? expression(true) : numeric
        expect(')')
        return () => {
          const items = list.value
          if (!Array.isArray(items)) return NaN
          let total = 0
          for (const item of items) total += term(item)
          return Number.isFinite(total) ? total : NaN
        }
      }
      const left = expression(row)
      if (token === 'min' || token === 'max') {
        expect(',')
        const right = expression(row)
        expect(')')
        const fn = token === 'min' ? Math.min : Math.max
        return item => fn(left(item), right(item))
      }
      expect(')')
      if (token !== 'abs' && token !== 'floor' && token !== 'ceil' && token !== 'round') {
        throw Error('Unknown function')
      }
      return item => Math[token](left(item))
    }
    const name = path(token)
    if (row) {
      const fields = name.split('.')
      return item => numeric(read(item, fields))
    }
    const ref = reference(name)
    return () => numeric(ref.value)
  }
  function expression(row: boolean, minimum = 1): Term {
    let term = atom(row)
    while (true) {
      const op = tokens[at] ?? ''
      const priority = op === '+' || op === '-' ? 1 : ['*','/','%'].includes(op) ? 2 : 0
      if (priority < minimum) return term
      at++
      const left = term
      const right = expression(row, priority + 1)
      term = item => {
        const a = left(item), b = right(item)
        const result = op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : op === '/' ? a / b : a % b
        return Number.isFinite(result) ? result : NaN
      }
    }
  }
  const run = expression(false)
  if (at !== tokens.length) throw Error('Unexpected token')
  return { run, refs }
}

export function calculate(el: Element, source: string, resolve: Resolve, cleanup: Cleanup) {
  const name = attr(el, 'x-as')?.trim()
  if (name !== undefined && (!namePattern.test(name) || name === attr(el, 'x-state')?.trim())) {
    return warn(el, 'Choose a unique name for x-calc with x-as')
  }
  if (name && attr(el, 'x-precision') !== null && attr(el, 'x-text') === null) {
    return warn(el, 'Use x-precision="0" through "20" on a displayed calculation')
  }
  if (!name && Element.prototype.matches.call(el, 'script,style,[x-text],[x-use]')) {
    return warn(el, 'Use a dedicated text element for x-calc')
  }
  let formula: ReturnType<typeof compile>
  try { formula = compile(source, resolve) } catch (error) {
    return warn(el, 'Invalid x-calc: ' + (error as Error).message)
  }
  const state = name ? new State(name, 'null') : undefined
  const show = state ? undefined : display(el, resolve, cleanup, true)
  if (!state && !show) return
  if (state) {
    calculated.set(el, new Ref(state).asProp())
    cleanup(() => calculated.delete(el))
  }
  function render() {
    const value = formula.run()
    const result = Number.isFinite(value) ? value || 0 : null
    if (state) state.value = result
    else show?.(result)
  }
  let ready = false
  for (const ref of formula.refs.values()) cleanup(ref.subscribe(() => { if (ready) render() }))
  ready = true
  render()
}

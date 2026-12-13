import { warn, type Cleanup } from './attributes'
import { State } from './state'

// Keep the authored initializer for x-reset. Rebinding the same declaration
// must not reload a stale copy or overwrite edits when storage is unavailable.
export function declaration(el: Element, name: string, raw: string | null, persist: string | null,
  previous: State | undefined, cleanup: Cleanup) {
  let key: string | undefined
  let session = false
  if (persist !== null) {
    const spec = persist.trim()
    session = /^session(?::|$)/.test(spec)
    const id = spec.replace(/^(?:local|session)(?::|$)/, '').trim() || name
    key = 'htmlx:' + id
  }
  const same = previous?.name === name && previous.raw === raw
  const reuse = same && (!key || (previous.storageKey === key && previous.session === session))
  const state = reuse ? previous : new State(name, raw)
  state.storageKey = key
  state.session = session
  if (!key) return state

  let storage: Storage
  try {
    storage = session ? window.sessionStorage : window.localStorage
  } catch {
    warn(el, 'Storage unavailable for x-persist')
    return state
  }
  if (!reuse) {
    try {
      const stored = storage.getItem(key)
      if (stored !== null) state.value = JSON.parse(stored)
    } catch { warn(el, 'Could not restore x-persist data') }
  }

  const storageKey = key
  let failed = false
  state.save = () => {
    try {
      const value = state.confirmed
      if (Object.is(value, state.initial)) storage.removeItem(storageKey)
      else storage.setItem(storageKey, JSON.stringify(value))
      failed = false
    } catch {
      if (!failed) warn(el, 'Could not save x-persist data')
      failed = true
    }
  }
  cleanup(() => { state.save = undefined })
  return state
}

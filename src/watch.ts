import { pathPattern, warn, type Cleanup, type Resolve } from './attributes'
import { overlapsPath, type Ref } from './state'

// Carry the chain through a watched GET's response as well as local actions.
// A new user event starts a fresh chain.
let active: ReadonlySet<Element> | undefined
let initializing = false

// The router and initial list counts publish their first values during
// startup. Only explicit load triggers should run for those initial values.
export function initializeWatches(work: () => void) {
  const previous = initializing
  initializing = true
  try { work() } finally { initializing = previous }
}

function within(chain: typeof active, work: () => void) {
  const parent = active
  active = chain
  try { work() } finally { active = parent }
}

export function captureWatch(owner?: Element) {
  const chain = owner && !active?.has(owner) ? new Set(active).add(owner) : active
  return (commit: () => void) => within(chain, commit)
}

export function watch(el: Element, source: string, resolve: Resolve, cleanup: Cleanup,
  targets: (Ref | undefined)[], run: (mounting: boolean) => void,
  options: { guard?: () => boolean, invalidate?: () => void }) {
  const paths = new Set(source.split(',').map(path => path.trim()))
  const inputs: Ref[] = []
  for (const name of paths) {
    if (!pathPattern.test(name)) return warn(el, 'Expected comma-separated state paths in x-watch')
    const ref = resolve(name)
    if (!ref) return
    if (targets.some(out => out && ref.state === out.state && overlapsPath(ref.path, out.path))) {
      return warn(el, 'Keep x-watch inputs separate from the fields this action writes')
    }
    inputs.push(ref)
  }

  // Invalidate a pending read immediately, then sample all fields together
  // after sibling bindings and calculations have observed the same edit.
  let pending: { chain: Set<Element>, mountOnly: boolean } | undefined
  let ready = false
  function cancel() { pending = undefined }
  function schedule(mounting = false) {
    if (!ready || (initializing && !mounting) || !document.contains(el)) return
    if (active?.has(el)) {
      if (!options.guard || options.guard()) warn(el, 'Stopped an x-watch cycle')
      return
    }
    if (pending) {
      if (!mounting) pending.mountOnly = false
      active?.forEach(owner => pending!.chain.add(owner))
    } else {
      const job = pending = { chain: new Set(active).add(el), mountOnly: mounting }
      queueMicrotask(() => {
        if (pending !== job) return
        cancel()
        if (document.contains(el)) within(job.chain, () => run(job.mountOnly))
      })
    }
    // A cancelled read can wake other requests waiting for this destination.
    // Queue our replacement first so they see it and wait for its result.
    if (!mounting) options.invalidate?.()
  }
  for (const input of inputs) cleanup(input.subscribe(() => schedule()))
  cleanup(() => { ready = false; cancel() })
  ready = true
  return { cancel, load: () => schedule(true) }
}

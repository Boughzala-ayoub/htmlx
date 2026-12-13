import { attr, condition, customEvent, feedback, namePattern, pathPattern, warn, type Cleanup, type Resolve, type methods } from './attributes'
import { listen, validate, visibility } from './bindings'
import { scopeParent } from './components'
import { htmlContent, jsonValue, requestFor, swap, swapMode } from './http'
import { initialValue, overlapsPath, Ref, State } from './state'
import { captureWatch, watch } from './watch'
import { connectLive } from './live'

type Destination = Element | Ref | undefined
type Operation = { destination: Destination, cancel: (preempted?: boolean) => void, writing: boolean, after?: Set<() => void> }
type Channel = {
  status: Ref
  reload?: () => void
  cancel: () => void
}
const channels = new WeakMap<Element, Channel>()
const pending = new Set<Operation>()
type LocalOutput = {
  state: State
  loaded?: { url: string, pick: string | null, result: string }
}
export const outputs = new WeakMap<Element, LocalOutput>()

// Replacing a parent object would also replace any more recent field result.
function overlaps(a: Destination, b: Destination) {
  if (!a || !b) return false
  if (a === b) return true
  if (a instanceof Element && b instanceof Element) {
    return Node.prototype.contains.call(a, b) || Node.prototype.contains.call(b, a)
  }
  if (!(a instanceof Ref && b instanceof Ref) || a.state !== b.state) return false
  return overlapsPath(a.path, b.path)
}

function delay(el: Element, name: string, fallback: number) {
  const raw = attr(el, name)
  if (raw === null) return fallback
  const ms = Number(raw)
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > 2147483647) throw new Error('Invalid ' + name)
  return ms
}

function defaultEvent(el: Element, method: string) {
  if (el instanceof HTMLFormElement) return 'submit'
  if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return 'change'
  if (el instanceof HTMLInputElement && !['button', 'submit', 'image'].includes(el.type)) return 'change'
  if (el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement) return 'click'
  return method === 'GET' ? 'load' : 'click'
}

function restore(el: Element, name: string, initial: string | null) {
  if (initial === null) Element.prototype.removeAttribute.call(el, name)
  else Element.prototype.setAttribute.call(el, name, initial)
}

function optimisticValue(el: Element, source: string, find: Resolve) {
  const path = source ? source.match(/^\{([^{}]+)\}$/)?.[1]?.trim() : attr(el, 'x-body')?.trim()
  if (source && (!path || !pathPattern.test(path))) return initialValue(source)
  const value = path ? find(path)?.value : undefined
  if (value === undefined) throw new Error('Supply x-body, a literal or a {state} value for x-optimistic')
  return value
}

// Register before local bindings, then activate after x-model's event handlers.
export function register(el: Element, directive: typeof methods[number], find: (path: string, declaring?: boolean) => Ref | undefined,
  resolve: Resolve, cleanup: Cleanup, previous?: LocalOutput, automatic?: { paused: boolean }) {
  const method = directive.slice(2).toUpperCase()
  const raw = attr(el, directive)!
  const watched = attr(el, 'x-watch')
  const optimistic = attr(el, 'x-optimistic')?.trim()
  const trigger = watched === null ? defaultEvent(el, method) : el instanceof HTMLFormElement ? 'load submit' : 'load'
  const events = new Set((attr(el, 'x-on') ?? trigger).trim().split(/\s+/))
  const when = attr(el, 'x-when')
  const outputName = attr(el, 'x-as')?.trim()
  const selector = attr(el, 'x-target')?.trim()
  const pick = attr(el, 'x-pick')
  const reading = method === 'GET'
  let output: Ref | undefined
  let local: LocalOutput | undefined
  if (outputName && selector === undefined) {
    output = find(outputName, true)
    if (!output && optimistic === undefined && namePattern.test(outputName)) {
      local = previous?.state.name === outputName ? previous : { state: new State(outputName, '[]') }
      outputs.set(el, local)
      output = new Ref(local.state)
    }
  }

  const status = new Ref(new State('status', 'idle'))
  const busy = attr(el, 'aria-busy')
  const initial = attr(el, 'data-request')
  let current: Operation | undefined
  let disposed = false
  function phase(state: string) {
    restore(el, 'aria-busy', state === 'loading' ? 'true' : busy)
    restore(el, 'data-request', state === 'idle' ? initial : state)
    status.value = state
  }
  const channel: Channel = { status, cancel: () => current?.cancel() }
  channels.set(el, channel)
  cleanup(() => {
    disposed = true
    current?.cancel()
    restore(el, 'aria-busy', busy)
    restore(el, 'data-request', initial)
    outputs.delete(el)
    channels.delete(el)
  })

  return () => {
    if (automatic && (!reading || optimistic !== undefined)) {
      if (el instanceof HTMLFormElement) listen(el, 'submit', e => e.preventDefault(), cleanup)
      return warn(el, 'Live updates need x-get without x-optimistic')
    }
    if (watched !== null && !reading) {
      if (el instanceof HTMLFormElement) listen(el, 'submit', e => e.preventDefault(), cleanup)
      return warn(el, 'Use x-watch with x-get or a local action')
    }
    const guard = when === null ? undefined : condition(el, when, resolve)
    let watcher: ReturnType<typeof watch> = undefined
    let live: ReturnType<typeof connectLive> | undefined
    let deferredWatch: ReturnType<typeof captureWatch> | undefined
    function abort() { deferredWatch = undefined; watcher?.cancel(); current?.cancel() }
    function liveRead() {
      const read = () => run(undefined, false, true)
      if (deferredWatch) deferredWatch(read)
      else read()
    }
    function run(event?: Event, mounting = false, background = false) {
      if (event?.type === 'submit' || event?.type === 'click') event.preventDefault()
      if (disposed || !document.contains(el) || (event instanceof InputEvent && event.isComposing)) return
      if (automatic && !live?.enabled()) return
      if (current && !reading) return
      // An invalid edit still supersedes the previous query.
      abort()
      live?.begin()
      if (when !== null && !guard?.test()) return
      if (!validate(el, event)) return live?.settled()

      let request: Request
      let target: Element | undefined
      let mode: string
      let wait: number
      let timeout: number
      let preview: ReturnType<State['preview']> | undefined
      const commit = captureWatch(watcher ? el : undefined)
      const controller = new AbortController()
      try {
        if (selector !== undefined && outputName !== undefined) throw new Error('Choose x-as or x-target')
        if (optimistic !== undefined && (reading || !output?.writable)) {
          throw new Error('x-optimistic needs a write request with an existing writable x-as field')
        }
        if (outputName !== undefined && !output?.writable) throw new Error('Invalid x-as destination')
        if (pick !== null && !output) throw new Error('x-pick needs x-as')
        if (selector !== undefined) {
          target = selector === 'this' ? el : document.querySelector(selector) ?? undefined
          if (!target) throw new Error('Missing x-target')
        }
        mode = swapMode(el)
        if (attr(el, 'x-swap') !== null && !target) throw new Error('x-swap needs x-target')
        wait = delay(el, 'x-delay', 0)
        timeout = delay(el, 'x-timeout', 30000)
        const accept = output ? 'application/json' : target && mode !== 'delete' && mode !== 'none' ? 'text/html' : '*/*'
        request = requestFor(el, method, raw, accept, resolve, controller.signal, event)
        if (optimistic !== undefined && output) {
          preview = output.state.preview(output.path, optimisticValue(el, optimistic, find))
        }
      } catch (error) {
        phase('error')
        warn(el, error instanceof Error ? error.message : 'Invalid request')
        live?.settled()
        return
      }

      // An ancestor edit can rebind a mounted GET. Reuse its local result
      // only when the resolved URL (including form fields) and pick still match.
      if (mounting && local?.loaded?.url === request.url && local.loaded.pick === pick) {
        return phase(local.loaded.result)
      }
      const destination = output ?? (mode === 'none' ? undefined : target)
      const conflicts = [...pending].filter(op => overlaps(op.destination, destination))
      // Periodic reads must not abort a manual request or another live view.
      const writer = conflicts.find(op => op.writing || background)
      if (writer) {
        if (!watcher && !live) return
        // Keep one cancellable refresh. Recheck the guard, destination and
        // latest parameters once the write has committed or rolled back.
        const after = writer.after ??= new Set()
        const resume = () => {
          if (current === waiting) commit(() => run(event, false, background))
        }
        const waiting: Operation = { destination, writing: false, cancel() {
          after.delete(resume)
          current = undefined
          if (!disposed) phase('idle')
        } }
        current = waiting
        after.add(resume)
        phase('loading')
        return
      }
      for (const op of conflicts) op.cancel(true)
      if (local) local.loaded = undefined

      let timer: number | undefined
      function finish(result: string, apply?: () => void) {
        if (current !== operation) return
        window.clearTimeout(timer)
        current = undefined
        pending.delete(operation)
        // A result can make its own x-when false. Retire the operation before
        // publishing it so a synchronous pause cannot cancel a completed read.
        if (apply) {
          try { commit(apply) } catch { result = 'error' }
        }
        // A successful commit already retired the preview. Every other exit
        // (abort, timeout, unmount, bad response) rolls it back if still owned.
        if (preview) commit(() => preview.finish(false))
        operation.after?.forEach(resume => queueMicrotask(resume))
        if (!disposed && !current) {
          phase(result)
          live?.settled()
        }
      }
      function cancel(preempted = false) {
        // Another binding taking this destination doesn't satisfy our change
        // notice. Request one fresh snapshot once its operation has settled.
        if (preempted && live) {
          deferredWatch = commit
          live.refresh()
        }
        controller.abort()
        finish('idle')
      }
      const operation: Operation = { destination, cancel, writing: !reading }
      current = operation
      pending.add(operation)
      phase('loading')
      if (current !== operation) return
      try { preview?.apply() } catch (error) {
        finish('error')
        return warn(el, error instanceof Error ? error.message : 'Invalid optimistic update')
      }
      if (preview && disposed) return warn(el, 'The preview removed its request. Use x-show or x-disabled to keep it mounted')
      if (current !== operation) return

      async function send() {
        if (current !== operation) return
        if (timeout) timer = window.setTimeout(() => {
          controller.abort()
          finish('error')
        }, timeout)
        try {
          // A change notice can invalidate even a still-fresh cached response.
          const response = await fetch(request, automatic ? { cache: 'no-cache' } : undefined)
          if (!response.ok) return finish('error')
          const noContent = response.status === 204 || response.status === 205
          const data = output && !noContent ? await jsonValue(response, pick) : undefined
          const content = target && !noContent && mode !== 'delete' && mode !== 'none'
            ? await htmlContent(response) : undefined
          if (current !== operation) return
          if (!document.contains(el) || (target && !document.contains(target))) return finish('idle')
          // Inserting a fragment consumes its children, so inspect it first.
          const empty = data === null || data === '' || (Array.isArray(data) && !data.length) ||
            (content && !content.childElementCount && !content.textContent?.trim())
          const result = empty ? 'empty' : 'success'
          finish(result, () => {
            if (preview) preview.finish(true, data)
            else if (output && data !== undefined) output.value = data
            if (target) swap(target, mode, content)
            if (local && reading && !current) local.loaded = { url: request.url, pick, result }
          })
        } catch {
          finish('error')
        }
      }
      if (wait) timer = window.setTimeout(send, wait)
      else void send()
    }

    for (const event of events) {
      if (event === 'load' && reading) continue
      if (!customEvent.test(event) && !['click', 'dblclick', 'input', 'change', 'submit'].includes(event)) {
        return warn(el, 'Invalid request event ' + event)
      }
    }
    if (watched !== null) {
      watcher = watch(el, watched, resolve, cleanup, [output], mount => {
        // Opening or timing out will read the latest parameters once.
        if (live?.connecting()) deferredWatch = captureWatch(el)
        else run(undefined, mount)
      }, { guard: guard?.test, invalidate: () => {
        // The watcher owns the next read, including any queued notification.
        live?.begin()
        current?.cancel()
      } })
      if (!watcher) return
      channel.cancel = abort
    }
    if (automatic) {
      if (when !== null && !guard) return
      try {
        live = connectLive(el, automatic, guard, { busy: () => !!current, abort, read: liveRead }, cleanup)
      } catch (error) {
        watcher?.cancel()
        if (el instanceof HTMLFormElement) listen(el, 'submit', e => e.preventDefault(), cleanup)
        return warn(el, error instanceof Error ? error.message : 'Invalid live updates')
      }
      channel.cancel = live.pause
      channel.reload = live.reload
    } else if (reading) channel.reload = () => run()
    for (const event of events) {
      if (event === 'load' && live) continue
      if (event === 'load' && watcher) watcher.load()
      else if (event === 'load') queueMicrotask(() => run(undefined, true))
      else listen(el, event, run, cleanup)
    }
  }
}

export function connectFeedback(el: Element, control: string | undefined, cleanup: Cleanup) {
  const flags = feedback.filter(name => attr(el, name) !== null)
  if (!control && !flags.length) return
  let owner: Element | null = el
  while (owner && !channels.has(owner)) {
    const parent = scopeParent(owner)
    owner = parent instanceof Element ? parent : null
  }
  const channel = owner && channels.get(owner)
  if (!channel) return warn(el, 'Request feedback needs a surrounding request')
  if (flags.length > 1 || (flags.length && attr(el, 'x-show') !== null)) {
    return warn(el, 'Use one visibility condition per element')
  }
  const flag = flags[0]
  if (flag && (el instanceof HTMLElement || el instanceof SVGElement)) {
    visibility(el, { ref: channel.status, test: () => channel.status.value === flag.slice(2) }, cleanup)
  }
  if (control) {
    const trigger = control === 'reload' ? channel.reload : channel.cancel
    if (!trigger) return warn(el, 'x-reload is available for GET requests')
    listen(el, 'click', event => {
      event.preventDefault()
      event.stopPropagation()
      trigger()
    }, cleanup)
  }
}

import { attr, type Cleanup, type condition } from './attributes'

type Feed = { source: EventSource, users: number }
const feeds = new Map<string, Feed>()

function options(el: Element) {
  const poll = attr(el, 'x-poll')?.trim()
  const url = attr(el, 'x-sse')?.trim()
  const event = attr(el, 'x-sse-event')?.trim()
  if (poll !== undefined && (!/^\d+$/.test(poll) || Number(poll) < 100 || Number(poll) > 2147483647)) {
    throw Error('x-poll expects 100 to 2147483647 milliseconds')
  }
  if (event !== undefined && (url === undefined || !/^[\w.:-]+$/.test(event) || ['open','error'].includes(event))) {
    throw Error('Use x-sse-event with x-sse and a valid message name')
  }
  let endpoint: string | undefined
  if (url !== undefined) {
    const parsed = new URL(url, document.baseURI)
    if (!url || /[{}#\\\x00-\x1f]/.test(url) || !/^https?:$/.test(parsed.protocol) ||
        parsed.origin !== location.origin || parsed.username || parsed.password) {
      throw Error('x-sse needs a literal same-origin HTTP URL')
    }
    endpoint = parsed.href
  }
  return { interval: Number(poll ?? 0), endpoint, event: event ?? 'message' }
}

// Each consumer has its own event and request state. Only the socket is shared.
function subscribe(url: string, event: string, refresh: () => void, open: () => void, failed: (closed: boolean) => void) {
  let feed = feeds.get(url)
  if (!feed) {
    feed = { source: new EventSource(url), users: 0 }
    feeds.set(url, feed)
  }
  feed.users++
  const source = feed.source
  const error = () => failed(source.readyState === EventSource.CLOSED)
  source.addEventListener(event, refresh)
  source.addEventListener('open', open)
  source.addEventListener('error', error)
  if (source.readyState === EventSource.OPEN) open()
  return () => {
    source.removeEventListener(event, refresh)
    source.removeEventListener('open', open)
    source.removeEventListener('error', error)
    if (--feed.users === 0) {
      source.close()
      feeds.delete(url)
    }
  }
}

type Hooks = { busy: () => boolean, abort: () => void, read: () => void }
type Mode = 'paused' | 'connecting' | 'live' | 'polling' | 'retrying' | 'error'

export function connectLive(el: Element, control: { paused: boolean }, guard: ReturnType<typeof condition>, hooks: Hooks, cleanup: Cleanup) {
  const { interval, endpoint, event } = options(el)
  const original = attr(el, 'data-live')
  let mode: Mode = 'paused'
  let stopped = false
  let away = false
  let offline = !navigator.onLine
  let dirty = false
  let queued = false
  let timer: number | undefined
  let disconnect: (() => void) | undefined

  function status(next: Mode) {
    mode = next
    Element.prototype.setAttribute.call(el, 'data-live', next)
  }
  function allowed() {
    return !stopped && !control.paused && !away && !offline && !document.hidden &&
      document.contains(el) && (!guard || guard.test())
  }
  function enabled() { return mode !== 'paused' && allowed() }
  function clearTimer() {
    window.clearTimeout(timer)
    timer = undefined
  }
  function begin() {
    // A watched or manual GET must not cancel the stream's handshake deadline.
    if (mode === 'polling') clearTimer()
    dirty = false
  }
  // Notifications carry no markup or state. Ask the ordinary GET binding for
  // a snapshot. While a request is busy, retain just one trailing refresh.
  function refresh() {
    if (!enabled()) return
    dirty = true
    if (hooks.busy() || queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (dirty && enabled() && !hooks.busy()) hooks.read()
    })
  }
  function settled() {
    if (!enabled() || hooks.busy()) return
    if (dirty) return refresh()
    if (mode === 'polling' && timer === undefined) timer = window.setTimeout(refresh, interval)
  }
  function opened() {
    if (!enabled()) return
    clearTimer()
    status('live')
    refresh()
  }
  function failed(closed = false) {
    if (!enabled()) return
    const first = mode === 'connecting'
    if (closed) {
      disconnect?.()
      disconnect = undefined
    }
    if (first) clearTimer()
    status(interval ? 'polling' : closed ? 'error' : 'retrying')
    if (first) refresh()
    else settled()
  }
  function suspend() {
    clearTimer()
    dirty = false
    disconnect?.()
    disconnect = undefined
    status('paused')
    hooks.abort()
  }
  function sync() {
    if (stopped) return
    if (!allowed()) return suspend()
    if (mode !== 'paused') return
    if (!endpoint) {
      status('polling')
      return refresh()
    }
    status('connecting')
    // The initial read follows the handshake so no change falls between the
    // snapshot and subscription. Don't wait forever for a slow stream.
    timer = window.setTimeout(failed, Math.min(interval || 2000, 2000))
    try {
      disconnect = subscribe(endpoint, event, refresh, opened, failed)
    } catch {
      failed(true)
    }
  }
  function pause() { control.paused = true; suspend() }
  function reload() {
    control.paused = false
    if (endpoint && !disconnect && mode !== 'paused') suspend()
    if (mode === 'paused') return sync()
    if (!enabled()) return
    // Don't wait for (or reset) a shared socket when the user asks to read.
    if (mode === 'connecting') failed()
    else hooks.read()
  }
  const listeners: [EventTarget, string, () => void][] = [
    [document, 'visibilitychange', sync],
    [window, 'pagehide', () => { away = true; sync() }],
    [window, 'pageshow', () => { away = false; sync() }],
    [window, 'offline', () => { offline = true; sync() }],
    [window, 'online', () => { offline = false; sync() }],
  ]
  for (const [target, name, fn] of listeners) target.addEventListener(name, fn)
  cleanup(() => {
    stopped = true
    clearTimer()
    disconnect?.()
    for (const [target, name, fn] of listeners) target.removeEventListener(name, fn)
    if (original === null) Element.prototype.removeAttribute.call(el, 'data-live')
    else Element.prototype.setAttribute.call(el, 'data-live', original)
  })
  if (guard) cleanup(guard.ref.subscribe(sync))
  else sync()
  return { enabled, connecting: () => mode === 'connecting', begin, settled, refresh, pause, reload }
}

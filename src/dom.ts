import { attr, condition, pathPattern, warn, type Cleanup, type Resolve } from './attributes'
import type { Ref, Value } from './state'

const dom = Element.prototype
const plain = /^(?:alt|title|placeholder|datetime|width|height|min|max|step|minlength|maxlength|(?:aria|data)-[a-z][a-z0-9_-]*)$/
const flags = [
  ['disabled', 'button,input,select,textarea,fieldset,option,optgroup'],
  ['required', 'input,select,textarea'],
  ['readonly', 'input,textarea'],
] as const

function scalar(value: Value | undefined) {
  return value == null || typeof value === 'object' ? null : String(value)
}

type Writer = (name: string) => (text: string | null) => void
type Originals = { values: Map<string, string | null>, detachedSrc?: string | null }
const originals = new WeakMap<Element, Originals>()

function savedAttributes(el: Element) {
  const saved = originals.get(el)
  // An author can replace the fallback while an image is out of the DOM.
  if (saved?.detachedSrc !== undefined && saved.detachedSrc !== attr(el, 'src')) {
    originals.delete(el)
    return
  }
  return saved
}

function writeAttribute(el: Element, name: string, text: string | null) {
  if (attr(el, name) === text) return
  if (text === null) dom.removeAttribute.call(el, name)
  else dom.setAttribute.call(el, name, text)
}

export function restoreAttributes(el: Element, discard = false) {
  const saved = savedAttributes(el)
  if (!saved) return
  for (const [name, value] of saved.values) {
    // Even a detached image fetches a newly assigned src. Keep the fallback
    // for a possible remount without making a request on the way out.
    if (discard && name === 'src') {
      saved.detachedSrc = attr(el, name)
      continue
    }
    saved.values.delete(name)
    writeAttribute(el, name, value)
  }
  if (!saved.values.size) originals.delete(el)
}

function allowed(raw: string, direct: boolean) {
  if (!raw.trim() || /[\x00-\x1f\x7f\\]/.test(raw)) return false
  try {
    const url = new URL(raw, document.baseURI)
    if (url.username || url.password) return false
    if (url.protocol === 'http:' || url.protocol === 'https:') return direct || url.origin === location.origin
    // A demo opened from disk can use sibling assets. Never accept an
    // absolute file URL, a network share or a path above its directory.
    return location.protocol === 'file:' && url.protocol === 'file:' &&
      !/^(?:\/|[a-z][\w+.-]*:)/i.test(raw.trim()) &&
      url.href.startsWith(new URL('.', location.href).href)
  } catch { return false }
}

function urlBinding(el: Element, key: 'src' | 'href', source: string, resolve: Resolve, cleanup: Cleanup, writer: Writer) {
  if (key === 'src' ? !(el instanceof HTMLImageElement) : !(el instanceof HTMLAnchorElement)) {
    return warn(el, 'Use x-src on an image or x-href on a link')
  }
  if (key === 'href' && attr(el, 'x-link') !== null) return warn(el, 'Choose either x-href or x-link')
  const write = writer(key)
  const path = source.trim()
  const direct = pathPattern.test(path)
  const parts = [...path.matchAll(/\{([^{}]+)\}/g)]
  // Interpolation is for local paths. A whole URL uses a single state path.
  if (!direct && (!parts.length || /[{}]/.test(path.replace(/\{[^{}]+\}/g, '')) ||
      /^(?:\/\/|[a-z][\w+.-]*:)/i.test(path))) {
    write(null)
    return warn(el, 'Expected a state path or local URL template in x-' + key)
  }
  const refs = new Map<string, Ref>()
  for (const name of direct ? [path] : parts.map(part => part[1]!)) {
    if (refs.has(name)) continue
    const ref = resolve(name)
    if (!ref) return write(null)
    refs.set(name, ref)
  }
  function update() {
    let raw: string | null = null
    if (direct) {
      const value = refs.get(path)!.value
      if (typeof value === 'string') raw = value.trim()
    } else {
      const pathEnd = path.split(/[?#]/, 1)[0]!.length
      let valid = true
      const built = path.replace(/\{([^{}]+)\}/g, (_, name: string, offset: number) => {
        const value = scalar(refs.get(name)!.value)
        if (value !== null && (value !== '' || offset >= pathEnd)) {
          try { return encodeURIComponent(value) } catch { /* unpaired surrogate */ }
        }
        valid = false
        return ''
      })
      const segments = built.split(/[?#]/, 1)[0]!.split('/')
      if (path.startsWith('./')) segments.shift()
      if (valid && !/^(?:\/\/|[a-z][\w+.-]*:)/i.test(built) &&
          !segments.some(part => /^(?:\.|%2e){1,2}$/i.test(part))) raw = built
    }
    write(raw && allowed(raw, direct) ? raw : null)
  }
  let ready = false
  for (const ref of refs.values()) cleanup(ref.subscribe(() => { if (ready) update() }))
  ready = true
  update()
}

export function bindAttributes(el: Element, resolve: Resolve, cleanup: Cleanup) {
  // Carry forward the original values of bindings that survive an edit.
  // Temporarily restoring disabled or src can blur controls or reload images.
  const previous = savedAttributes(el)?.values
  const next = new Map<string, string | null>()
  const writer: Writer = name => {
    next.set(name, previous?.has(name) ? previous.get(name)! : attr(el, name))
    previous?.delete(name)
    return text => writeAttribute(el, name, text)
  }
  for (const name of ['src','href'] as const) {
    const source = attr(el, 'x-' + name)
    if (source !== null) urlBinding(el, name, source, resolve, cleanup, writer)
  }
  for (const [name, selector] of flags) {
    const rule = attr(el, 'x-' + name)
    if (rule === null) continue
    if (!(el instanceof HTMLElement) || !dom.matches.call(el, selector)) {
      warn(el, 'Unsupported control for x-' + name)
      continue
    }
    const check = condition(el, rule, resolve)
    if (!check) continue
    const write = writer(name)
    cleanup(check.ref.subscribe(() => write(check.test() ? '' : null)))
  }
  const seen = new Set<string>()
  for (const pair of attr(el, 'x-attr')?.split(',') ?? []) {
    const [key, path, extra] = pair.split(':').map(s => s.trim())
    const name = key?.toLowerCase()
    if (!name || !plain.test(name) || ['data-request','data-live','aria-busy','aria-current'].includes(name) ||
        seen.has(name) || !path || extra !== undefined) {
      warn(el, 'Unsupported or duplicate attribute in x-attr: ' + pair)
      continue
    }
    seen.add(name)
    const ref = resolve(path)
    if (!ref) continue
    const write = writer(name)
    cleanup(ref.subscribe(value => write(scalar(value))))
  }
  restoreAttributes(el)
  if (next.size) originals.set(el, { values: next })
}

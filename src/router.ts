import { attr, namePattern, warn, type Cleanup, type Resolve } from './attributes'
import { inserted } from './blocks'
import { Ref, State } from './state'

type Visit = (root: Element) => void
type Route = { template: HTMLTemplateElement, pattern: string, parts: string[] }
type Match = { route: Route, params: Record<string, string> }

const dom = Element.prototype
const empty = '{"path":"","params":{},"query":{},"hash":""}'

function pathParts(path: string) {
  return path === '/' ? [] : path.replace(/\/$/, '').slice(1).split('/')
}

function decode(raw: string) {
  try { return decodeURIComponent(raw) } catch { return raw }
}

function definitions(host: Element) {
  const routes: Route[] = []
  const children: HTMLCollection = Reflect.get(dom, 'children', host)
  for (const template of children) {
    const pattern = attr(template, 'x-route')?.trim()
    if (pattern === undefined) continue
    const parts = pathParts(pattern)
    const keys = parts.filter(p => p.startsWith(':')).map(p => p.slice(1))
    if (!(template instanceof HTMLTemplateElement) || (pattern !== '*' &&
      (!pattern.startsWith('/') || /[?#*]/.test(pattern) || parts.includes('') ||
       keys.some(key => !namePattern.test(key)) || new Set(keys).size !== keys.length))) {
      warn(template, 'Use a template with an absolute x-route path or *')
      continue
    }
    const root = template.content.firstElementChild
    if (!root || template.content.childElementCount !== 1 || dom.matches.call(root, 'template,[x-for],[x-if]')) {
      warn(template, 'A route needs one root element. Nest x-if and x-for inside it')
      continue
    }
    routes.push({ template, pattern, parts })
  }
  // A literal segment wins at the first difference. Ties keep document order.
  return routes.sort((a, b) => {
    if (a.pattern === '*' || b.pattern === '*') return Number(a.pattern === '*') - Number(b.pattern === '*')
    for (let i = 0; i < Math.min(a.parts.length, b.parts.length); i++) {
      const diff = Number(a.parts[i]!.startsWith(':')) - Number(b.parts[i]!.startsWith(':'))
      if (diff) return diff
    }
    return a.parts.length - b.parts.length
  })
}

function match(routes: Route[], path: string): Match | undefined {
  const parts = pathParts(path).map(decode)
  for (const route of routes) {
    if (route.pattern === '*') return { route, params: {} }
    if (parts.length !== route.parts.length) continue
    const params: Record<string, string> = Object.create(null)
    const matched = route.parts.every((part, i) => {
      if (!part.startsWith(':')) return decode(part) === parts[i]
      params[part.slice(1)] = parts[i]!
      return !!parts[i]
    })
    if (matched) return { route, params }
  }
}

function localURL(path: string) {
  let url: URL
  try { url = new URL(path, document.baseURI) } catch { return }
  if (/^https?:$/.test(url.protocol) && url.origin === location.origin && !url.username && !url.password) return url
}

function restore(el: Element, key: string, value: string | null) {
  if (attr(el, key) === value) return
  if (value === null) dom.removeAttribute.call(el, key)
  else dom.setAttribute.call(el, key, value)
}

function eligible(link: HTMLAnchorElement) {
  const target = attr(link, 'target') ?? document.querySelector('base[target]')?.getAttribute('target')
  return attr(link, 'href') !== null && !link.hasAttribute('download') &&
    !/(?:^|\s)external(?:\s|$)/i.test(link.rel) && (!target || target.toLowerCase() === '_self') &&
    !!localURL(link.href)
}

function samePath(left: string, right: string) {
  if (left === right) return true
  const a = pathParts(left), b = pathParts(right)
  return a.length === b.length && a.every((part, i) => decode(part) === decode(b[i]!))
}

export class Router {
  private host: Element | null = null
  private view?: Element
  private active?: Route
  private url?: URL
  private title = ''
  private revision = 0
  private state = new State('route', empty)
  readonly ref = new Ref(this.state).asProp()
  private links = new Map<HTMLAnchorElement, string | null>()

  constructor(private mount: Visit, private unmount: Visit) {}

  start() {
    this.state.value = this.state.initial
    document.addEventListener('click', this.click)
    window.addEventListener('popstate', this.historyChanged)
    window.addEventListener('hashchange', this.historyChanged)
  }

  stop() {
    this.revision++
    document.removeEventListener('click', this.click)
    window.removeEventListener('popstate', this.historyChanged)
    window.removeEventListener('hashchange', this.historyChanged)
    const host = this.host
    this.host = null
    this.url = undefined
    this.clear()
    if (host) document.title = this.title
  }

  refresh() {
    const host = document.querySelector('[x-router]')
    if (!host && !this.host && !this.url) return
    if (!this.host) this.title = document.title
    const replaced = host !== this.host
    if (replaced) this.clear()
    this.host = host
    const url = new URL(location.href)
    this.render(url, host ? match(definitions(host), url.pathname) : undefined, false, replaced && !!host)
  }

  // Only move authored templates into a component or structural clone.
  retire(el: Element) {
    if (el === this.host) this.clear()
  }

  private clear() {
    const view = this.view
    this.view = this.active = undefined
    if (view) {
      this.unmount(view)
      dom.remove.call(view)
    }
  }

  private historyChanged = () => {
    if (this.host || this.url) this.refresh()
  }

  private render(url: URL, found: Match | undefined, focus = false, replaced = false) {
    const revision = ++this.revision
    const host = this.host
    const stale = () => revision !== this.revision || (host && !document.contains(host))
    const template = found?.route.template
    const changed = replaced || this.active?.template !== template || this.active?.pattern !== found?.route.pattern ||
      this.url?.pathname !== url.pathname || this.url.search !== url.search || (this.view && !document.contains(this.view))
    if (changed) this.clear()
    if (stale()) return
    // Keep the last URL while a route condition hides the router. Clearing
    // route.path here would toggle the same condition back on indefinitely.
    const update = changed || this.url?.hash !== url.hash
    this.url = url
    if (update) {
      this.state.value = {
        path: url.pathname, params: found?.params ?? {}, query: Object.fromEntries(url.searchParams),
        hash: decode(url.hash.slice(1)),
      }
    }
    // State readers and custom element callbacks can navigate synchronously.
    if (stale() || (template && template.parentElement !== host)) return
    const title = template ? attr(template, 'x-title') ?? this.title : this.title
    if (document.title !== title) document.title = title
    if (template && host && !this.view) {
      const view = document.importNode(template.content.firstElementChild!, true)
      this.active = found.route
      this.view = view
      inserted.set(view, host)
      Node.prototype.insertBefore.call(host, view, template)
      // A same-view navigation during connection can change the revision
      // without taking responsibility for this view's initial bindings.
      if (this.view !== view || this.host !== host || !document.contains(view)) return
      this.mount(view)
      if (stale()) return
    }
    for (const link of this.links.keys()) this.mark(link)
    if (focus && this.view) {
      const fragment = url.hash && document.getElementById(decode(url.hash.slice(1)))
      if (fragment) fragment.scrollIntoView()
      else if (changed) {
        if (this.view instanceof HTMLElement) {
          if (attr(this.view, 'tabindex') === null) dom.setAttribute.call(this.view, 'tabindex', '-1')
          HTMLElement.prototype.focus.call(this.view, { preventScroll: true })
        }
        window.scrollTo(0, 0)
      }
    }
  }

  navigate(path: string, options: { replace?: boolean } = {}) {
    if (!this.host || !document.contains(this.host) || attr(this.host, 'x-router') === null) return false
    const url = localURL(path)
    if (!url) return false
    // Markup can change before the observer runs. Check live templates before committing history.
    const found = match(definitions(this.host), url.pathname)
    if (!found) return false
    if (url.href !== location.href) {
      try {
        if (options.replace) history.replaceState(history.state, '', url)
        else history.pushState(null, '', url)
      } catch { return false }
    }
    this.render(url, found, true)
    return true
  }

  private click = (event: MouseEvent) => {
    if (!this.host || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || !(event.target instanceof Element)) return
    const link = dom.closest.call(event.target, 'a[x-link]')
    if (!(link instanceof HTMLAnchorElement) || !this.links.has(link) || !eligible(link)) return
    const replace = link.hasAttribute('x-replace')
    if (!replace && link.hash && link.pathname === location.pathname && link.search === location.search) return
    if (this.navigate(link.href, { replace })) event.preventDefault()
  }

  private mark(link: HTMLAnchorElement) {
    const current = this.host && this.url && eligible(link) && samePath(link.pathname, this.url.pathname) &&
      (!link.search || link.search === this.url.search) && (!link.hash || link.hash === this.url.hash)
    restore(link, 'aria-current', !this.host ? this.links.get(link) ?? null : current ? 'page' : null)
  }

  hrefChanged(link: HTMLAnchorElement) {
    if (this.links.has(link)) this.mark(link)
  }

  link(el: Element, resolve: Resolve, cleanup: Cleanup) {
    const pattern = attr(el, 'x-link')?.trim()
    if (pattern === undefined) return
    if (!(el instanceof HTMLAnchorElement)) return warn(el, 'Use x-link on an anchor')
    const original = attr(el, 'href')
    const current = attr(el, 'aria-current')
    this.links.set(el, current)
    cleanup(() => {
      this.links.delete(el)
      if (pattern) restore(el, 'href', original)
      restore(el, 'aria-current', current)
    })
    if (!pattern) return this.mark(el)
    const paths = [...pattern.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]!)
    const refs = paths.map(resolve)
    if (!/^\/(?![\\/])/.test(pattern) || /[\\\n\r\t]/.test(pattern) ||
        /[{}]/.test(pattern.replace(/\{[^{}]*\}/g, '')) || refs.some(r => !r)) {
      this.links.delete(el)
      restore(el, 'href', null)
      restore(el, 'aria-current', null)
      return warn(el, 'Expected an absolute path with optional {state} fields in x-link')
    }
    const pathEnd = pattern.split(/[?#]/, 1)[0]!.length
    const update = () => {
      let i = 0
      let valid = true
      const href = pattern.replace(/\{[^{}]*\}/g, (_, offset: number) => {
        const value = refs[i++]!.value
        if (value != null && typeof value !== 'object' && (offset >= pathEnd || value !== '')) {
          try { return encodeURIComponent(String(value)) } catch { /* Unpaired surrogate */ }
        }
        valid = false
        return ''
      })
      const collapsed = pathParts(href.split(/[?#]/, 1)[0]!).some(part => ['', '.', '..'].includes(decode(part)))
      restore(el, 'href', valid && !collapsed && localURL(href) ? href : null)
      this.mark(el)
    }
    if (!refs.length) update()
    for (const ref of refs) cleanup(ref!.subscribe(update))
  }
}

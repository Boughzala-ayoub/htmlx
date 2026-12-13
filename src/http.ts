import { attr, pathPattern, type Resolve } from './attributes'
import { read, type Value } from './state'

export const swaps = ['innerHTML', 'outerHTML', 'beforebegin', 'afterbegin', 'beforeend', 'afterend', 'delete', 'none']

export function swapMode(el: Element) {
  const mode = attr(el, 'x-swap') ?? 'innerHTML'
  if (!swaps.includes(mode)) throw new Error('Unsupported x-swap')
  return mode
}

function endpoint(raw: string, resolve: Resolve) {
  if (!raw.trim()) throw new Error('Missing request URL')
  const base = new URL(raw, document.baseURI)
  const pathEnd = raw.split(/[?#]/, 1)[0]!.length
  const url = new URL(raw.replace(/\{([^{}]*)\}/g, (_, path: string, offset: number) => {
    const value = resolve(path)?.value
    if (value == null || typeof value === 'object' || (offset < pathEnd && (value === '.' || value === '..'))) {
      throw new Error('Expected a scalar URL parameter')
    }
    return encodeURIComponent(String(value))
  }), document.baseURI)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.origin !== base.origin) {
    throw new Error('Invalid request URL')
  }
  return url
}

function fields(el: Element, event?: Event) {
  if (el instanceof HTMLFormElement) {
    const submitter = event instanceof SubmitEvent ? event.submitter : null
    return new FormData(el, submitter)
  }
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return
  const data = new FormData()
  if (!el.name || el.disabled) return data
  if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type) && !el.checked) return data
  if (el instanceof HTMLSelectElement && el.multiple) {
    for (const option of el.selectedOptions) data.append(el.name, option.value)
  } else if (el instanceof HTMLInputElement && el.type === 'file') {
    for (const file of el.files ?? []) data.append(el.name, file)
  } else data.append(el.name, el.value)
  return data
}

// Keep native form encoding and honor an individual submit button's override.
function formBody(el: Element, data: FormData, event?: Event) {
  const submitter = event instanceof SubmitEvent ? event.submitter : null
  const encoding = ((submitter && attr(submitter, 'formenctype')) ?? attr(el, 'enctype'))?.toLowerCase()
  if (encoding === 'multipart/form-data') return data
  const params = new URLSearchParams()
  for (const [name, value] of data) {
    if (typeof value !== 'string') return data
    params.append(name, value.replace(/\r\n?|\n/g, '\r\n'))
  }
  if (encoding === 'text/plain') return Array.from(params, ([key, value]) => key + '=' + value + '\r\n').join('')
  return params
}

export function requestFor(el: Element, method: string, raw: string, accept: 'application/json' | 'text/html' | '*/*',
  resolve: Resolve, signal: AbortSignal, event?: Event) {
  const url = endpoint(raw, resolve)
  const local = url.origin === location.origin
  if (!local && !(accept === 'application/json' && method === 'GET')) throw new Error('Only JSON reads can cross origins')
  const headers = new Headers({ Accept: accept })
  if (local) headers.set('X-HTMLX-Request', 'true')
  const bodyPath = attr(el, 'x-body')
  let body: BodyInit | undefined
  if (bodyPath !== null) {
    const value = resolve(bodyPath)?.value
    if (value === undefined || method === 'GET') throw new Error('Invalid x-body')
    body = JSON.stringify(value)
    headers.set('Content-Type', 'application/json')
  } else {
    const data = fields(el, event)
    if (method === 'GET') {
      for (const [key, value] of data ?? []) {
        if (typeof value === 'string') url.searchParams.append(key, value)
      }
    } else if (data) body = formBody(el, data, event)
  }
  return new Request(url, {
    method, headers, body, signal, mode: local ? 'same-origin' : 'cors', credentials: 'same-origin',
  })
}

function mediaType(response: Response) {
  return response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() ?? ''
}

export async function jsonValue(response: Response, pick: string | null) {
  const type = mediaType(response)
  if (type !== 'application/json' && !type.endsWith('+json')) throw new Error('Expected JSON')
  let value: Value | undefined = await response.json()
  if (pick !== null) {
    if (!pathPattern.test(pick)) throw new Error('Invalid x-pick path')
    value = read(value, pick.split('.'))
  }
  if (value === undefined) throw new Error('Missing x-pick field')
  return value
}

// Fragments are trusted application markup. Require explicit opt-in via
// x-target, a same-origin response and an HTML MIME type. JSON never comes here.
export async function htmlContent(response: Response) {
  if (mediaType(response) !== 'text/html' || new URL(response.url).origin !== location.origin) {
    throw new Error('Expected same-origin HTML')
  }
  const container = document.createElement('template')
  container.innerHTML = await response.text()
  rejectScripts(container.content)
  return container.content
}

function rejectScripts(fragment: DocumentFragment) {
  for (const node of fragment.querySelectorAll('*')) {
    if (Element.prototype.matches.call(node, 'script, iframe, object, embed, base, meta[http-equiv]')) {
      throw new Error('Unsupported active content')
    }
    for (const name of Element.prototype.getAttributeNames.call(node)) {
      if (/^on/i.test(name)) throw new Error('Inline handlers are unsupported')
    }
    if (node instanceof HTMLTemplateElement) rejectScripts(node.content)
  }
}

export function swap(target: Element, mode: string, content?: DocumentFragment) {
  if (mode === 'delete') return Element.prototype.remove.call(target)
  if (!content || mode === 'none') return
  const dom = Element.prototype
  switch (mode) {
    case 'innerHTML': dom.replaceChildren.call(target, content); break
    case 'outerHTML': dom.replaceWith.call(target, content); break
    case 'beforebegin': dom.before.call(target, content); break
    case 'afterbegin': dom.prepend.call(target, content); break
    case 'beforeend': dom.append.call(target, content); break
    case 'afterend': dom.after.call(target, content); break
  }
}

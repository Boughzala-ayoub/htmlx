import { attributes, domAttributes, feedback, liveAttributes, parse, pathPattern, selector, warn } from './attributes'
import { bindAttributes, restoreAttributes } from './dom'
import { connect, presentation } from './bindings'
import { aliases, anchorFor, block, inserted, removeItem } from './blocks'
import { calculate, calculated } from './calc'
import { declaration } from './persist'
import { changedDefinition, component, parentOf, refreshDefinitions, restoreComponent, scopeParent, storeParent } from './components'
import { connectFeedback, outputs, register } from './requests'
import { Router } from './router'
import { State, Ref, type Value } from './state'
import { initializeWatches } from './watch'

const scopes = new WeakMap<Element, State>()
const stores = new WeakMap<Element, State>()
const router = new Router(scan, unmount)
type Binding = {
  cleanup: Array<() => void>
  presentation?: Array<() => void>
  attributes?: Array<() => void>
  live?: { paused: boolean }
}
const bindings = new Map<Element, Binding>()
const dom = Element.prototype

function lookup(el: Element, path: string, declaring = false) {
  if (!pathPattern.test(path)) return
  const [name, ...fields] = path.split('.')
  for (let node: Element | null = el; node;) {
    const state = scopes.get(node)
    if (state && state.name === name) return new Ref(state, fields)
    const derived = calculated.get(node)
    if (derived && derived.state.name === name) return derived.child(...fields)
    const output = outputs.get(node)?.state
    if (output && output.name === name) return new Ref(output, fields)
    const alias = aliases.get(node)
    if (alias && alias.name === name) return alias.list.child(alias.row, ...fields)
    const parent = scopeParent(node)
    if (parent instanceof Map) {
      const prop = parent.get(name!)
      if (prop) return prop.child(...fields)
      break
    }
    node = parent
  }
  // A bare x-as="route" can declare a local output just like x-state="route".
  if (name === 'route' && running && (!declaring || fields.length)) return router.ref.child(...fields)
  if (name === 'store' && fields.length) {
    const [key, ...rest] = fields
    for (let node: Element | null = el; node; node = storeParent(node)) {
      const store = stores.get(node)
      if (store && store.name === key) return new Ref(store, rest)
    }
  }
}

function release(el: Element, mode: 'restore' | 'discard' | 'rebind' = 'restore') {
  const binding = bindings.get(el)
  bindings.delete(el)
  binding?.presentation?.forEach(dispose => dispose())
  binding?.attributes?.forEach(dispose => dispose())
  if (mode !== 'rebind') restoreAttributes(el, mode === 'discard')
  binding?.cleanup.forEach(dispose => dispose())
}

function resolver(target: Element) {
  return (path: string) => {
    const ref = lookup(target, path.trim())
    if (!ref) warn(target, 'Unknown state "' + path + '"')
    return ref
  }
}

function updatePresentation(el: Element, binding: Binding, resolve = resolver(el)) {
  binding.presentation?.forEach(dispose => dispose())
  binding.presentation = undefined
  presentation(el, resolve, dispose => (binding.presentation ??= []).push(dispose))
}

function updateAttributes(el: Element, binding: Binding, resolve = resolver(el)) {
  binding.attributes?.forEach(dispose => dispose())
  binding.attributes = undefined
  if (dom.matches.call(el, boundSelector)) {
    bindAttributes(el, resolve, dispose => (binding.attributes ??= []).push(dispose))
  } else restoreAttributes(el)
}

function unmount(root: Element, mode: 'discard' | 'restore' = 'discard') {
  const elements = [root, ...dom.querySelectorAll.call(root, '*')]
  for (const el of elements.reverse()) {
    router.retire(el)
    release(el, mode)
    restoreComponent(el)
    aliases.delete(el)
    scopes.delete(el)
    stores.delete(el)
  }
}

// A live subtree can become a component's slot content or a new structural
// template. Remove rendered rows and nested instances before cloning it.
function resetChildren(el: Element, mode: 'discard' | 'restore' = 'discard') {
  router.retire(el)
  const children: HTMLCollection = Reflect.get(dom, 'children', el)
  for (const child of [...children]) unmount(child, mode)
}

function bind(el: Element) {
  // release clears the old output before lookup, allowing a new outer scope
  // to take precedence when this element moves.
  const previousOutput = outputs.get(el)
  const previousLive = bindings.get(el)?.live
  const active = dom.matches.call(el, selector)
  const structural = dom.matches.call(el, '[x-if],[x-for]')
  release(el, active && !structural ? 'rebind' : 'restore')
  if (!active) {
    restoreComponent(el, resetChildren)
    scopes.delete(el)
    stores.delete(el)
    return
  }
  if (dom.matches.call(el, '[x-text]')) restoreComponent(el, resetChildren)
  if (!(el instanceof HTMLTemplateElement) && structural) {
    restoreComponent(el, resetChildren)
    resetChildren(el, 'restore')
  }
  const host = anchorFor(el)
  const target = host ?? el
  const binding: Binding = { cleanup: [] }
  const add = (fn: () => void) => binding.cleanup.push(fn)
  const resolve = resolver(target)
  bindings.set(target, binding)
  if (host) {
    scopes.delete(el)
    stores.delete(el)
    block(host, resolve, add, scan, unmount)
    return
  }
  const { name, store, raw, action, method, control } = parse(el)
  const persist = dom.getAttribute.call(el, 'x-persist')
  if (!name && !store && persist !== null) warn(el, 'x-persist requires x-state or x-store')
  if (name) scopes.set(el, declaration(el, name, raw, persist, scopes.get(el), add))
  else scopes.delete(el)
  if (store) stores.set(el, declaration(el, store, raw, persist, stores.get(el), add))
  else stores.delete(el)
  const formula = dom.getAttribute.call(el, 'x-calc')
  if (formula !== null) {
    if (method) warn(el, 'Put x-calc and requests on separate elements')
    else calculate(el, formula, resolve, add)
  }
  if (method && liveAttributes.some(key => dom.hasAttribute.call(el, key))) {
    binding.live = previousLive ?? { paused: false }
  }
  const activate = method && register(el, method, (path, declaring) => lookup(el, path, declaring),
    resolve, add, previousOutput, binding.live)
  // Establish native bounds before x-model assigns the value of a range.
  updateAttributes(el, binding, resolve)
  connect(el, action, resolve, add, ref => removeItem(el, ref))
  updatePresentation(el, binding, resolve)
  connectFeedback(el, control, add)
  router.link(el, resolve, add)
  activate?.()
  component(el, resolve, scan, resetChildren)
}

function scan(root: Element) {
  if (!document.contains(root)) return unmount(root)
  // Snapshot before binding. Structural directives mount their own children.
  const elements = [root, ...dom.querySelectorAll.call(root, selector)]
  for (const el of elements) if (document.contains(el)) bind(el)
}

const feedbackSelector = feedback.map(name => '[' + name + ']').join(',')
const boundSelector = domAttributes.map(name => '[' + name + ']').join(',')
const observer = new MutationObserver(records => {
  const roots = new Set<Element>()
  const internal = new Set<Element>()
  const individual = new Set<Element>()
  const changedAttributes = new Set<Element>()
  let definitionsChanged = false
  let routesChanged = false
  for (const record of records) {
    if (record.type === 'attributes') {
      const el = record.target as Element
      if (linkAttributes.includes(record.attributeName!)) {
        if (el instanceof HTMLAnchorElement) router.hrefChanged(el)
        continue
      }
      if (['x-route','x-router','x-title'].includes(record.attributeName!)) routesChanged = true
      if (el instanceof HTMLTemplateElement && ['x-component', 'x-props'].includes(record.attributeName!)) {
        definitionsChanged = true
      }
      // Restore before scan snapshots the subtree. Its children are already
      // part of that scan, so ignore the observer's insertion records.
      if (record.attributeName === 'x-use' && !dom.matches.call(el, '[x-use]') && document.contains(el)) {
        const restored = restoreComponent(el, resetChildren)
        for (const child of restored ?? []) if (child instanceof Element) inserted.set(child, el)
      }
      // A parent scan only finds matching elements. Retire deleted directives
      // even if this element and its ancestor changed in the same batch.
      if (!dom.matches.call(el, selector)) {
        release(el, document.contains(el) ? 'restore' : 'discard')
        scopes.delete(el)
        stores.delete(el)
      }
      // A presentation edit changes no scopes. Leave requests, calculations
      // and keyed descendants intact even on the element owning the scope.
      // Feedback and x-show compete for visibility. Recheck both on edits.
      if (domAttributes.includes(record.attributeName!)) changedAttributes.add(el)
      else if (record.attributeName === 'x-class' ||
          (record.attributeName === 'x-show' && !dom.matches.call(el, feedbackSelector))) individual.add(el)
      else roots.add(el)
    }
    for (const node of [...record.removedNodes, ...record.addedNodes]) {
      // A keyed move generates both removal and insertion records.
      if (!(node instanceof Element) || internal.has(node)) continue
      if (!routesChanged && (dom.matches.call(node, '[x-router],[x-route]') ||
          dom.querySelector.call(node, '[x-router]'))) routesChanged = true
      if (!definitionsChanged && changedDefinition(node)) definitionsChanged = true
      if (inserted.has(node) && inserted.get(node) === parentOf(node)) internal.add(node)
      else roots.add(node)
    }
  }
  for (const el of internal) inserted.delete(el)
  if (definitionsChanged) refreshDefinitions(roots)
  for (const el of new Set([...individual, ...changedAttributes])) {
    if (!document.contains(el)) continue
    let node: Element | null = el
    while (node && !roots.has(node)) node = parentOf(node)
    if (node) continue
    const binding = bindings.get(el)
    if (!binding) bind(el)
    else if (!dom.matches.call(el, '[x-if],[x-for]')) {
      if (individual.has(el)) updatePresentation(el, binding)
      if (changedAttributes.has(el)) updateAttributes(el, binding)
    }
  }
  // Resolve moves using the final DOM. Rebind a subtree at most once per batch.
  for (const root of roots) {
    let parent = parentOf(root)
    while (parent && !roots.has(parent)) parent = parentOf(parent)
    if (!parent) scan(root)
  }
  if (routesChanged) router.refresh()
})

let running = false
const linkAttributes = ['href', 'target', 'download', 'rel']

function start() {
  if (running) return
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true })
    return
  }
  running = true
  observer.observe(document, { childList: true, subtree: true, attributeFilter: [...attributes, ...linkAttributes] })
  router.start()
  initializeWatches(() => {
    scan(document.documentElement)
    router.refresh()
  })
}

function stop() {
  document.removeEventListener('DOMContentLoaded', start)
  observer.disconnect()
  router.stop()
  for (const el of bindings.keys()) {
    release(el)
    restoreComponent(el, resetChildren)
    scopes.delete(el)
    stores.delete(el)
  }
  running = false
}

function get(el: Element, name: string) {
  return lookup(el, name)?.value
}

function set(el: Element, name: string, value: Value) {
  const ref = lookup(el, name)
  if (!ref) throw new ReferenceError('HTMLX cannot find state "' + name + '"')
  ref.value = value
}

const api = { start, stop, get, set, navigate: router.navigate.bind(router) }

declare global {
  interface Window { HTMLX?: typeof api }
}

// Named elements and frames appear on window through its prototype.
if (!Object.prototype.hasOwnProperty.call(window, 'HTMLX')) {
  window.HTMLX = api
  start()
}

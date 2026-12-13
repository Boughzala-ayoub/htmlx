import { attr, namePattern, warn, type Resolve } from './attributes'
import { inserted } from './blocks'
import { Ref, State } from './state'

type Instance = {
  name: string
  template: HTMLTemplateElement | null
  defaults: string | null
  originals: Node[]
  props: Map<string, Ref>
}

const dom = Element.prototype
const instances = new Map<Element, Instance>()
const projected = new WeakMap<HTMLSlotElement, Element>()
const definition = 'template[x-component]'

export function parentOf(el: Element): Element | null {
  return Reflect.get(Node.prototype, 'parentElement', el)
}

// Supplied slot contents resolve against their author. Fallback contents
// stay inside the component, just like the rest of the template.
function callerOf(el: Element) {
  return el instanceof HTMLSlotElement ? projected.get(el) : undefined
}

function boundary(el: Element) {
  const instance = instances.get(el)
  return instance?.template ? instance.props : undefined
}

// Only crossing into a projected slot changes scope. Directives on the slot
// itself remain private. State and request feedback use the same traversal.
export function scopeParent(el: Element) {
  const parent = parentOf(el)
  if (!parent) return null
  return callerOf(parent) ?? boundary(parent) ?? parent
}

// Only an explicit store path may cross a private component boundary.
export function storeParent(el: Element) {
  const parent = parentOf(el)
  return parent && (callerOf(parent) ?? parent)
}

function find(name: string) {
  const el = document.querySelector('template[x-component="' + name + '"]')
  return el instanceof HTMLTemplateElement ? el : null
}

export function changedDefinition(el: Element) {
  return dom.matches.call(el, definition) || !!dom.querySelector.call(el, definition)
}

// Definitions can arrive after their users, including through an HTML swap.
export function refreshDefinitions(roots: Set<Element>) {
  for (const [el, instance] of instances) {
    const next = find(instance.name)
    if (instance.template !== next || (next && instance.defaults !== attr(next, 'x-props'))) roots.add(el)
  }
}

function literals(el: Element, props: Map<string, Ref>) {
  const raw = attr(el, 'x-props')
  if (raw === null) return
  try {
    const values = JSON.parse(raw)
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error()
    for (const [key, value] of Object.entries(values)) {
      if (!namePattern.test(key)) warn(el, 'Invalid prop name "' + key + '"')
      else props.set(key, new Ref(new State(key, JSON.stringify(value))).asProp())
    }
  } catch {
    warn(el, 'x-props expects a JSON object')
  }
}

function properties(el: Element, template: HTMLTemplateElement, resolve: Resolve) {
  const props = new Map<string, Ref>()
  literals(template, props)
  literals(el, props)
  const bindings = attr(el, 'x-bind')
  if (bindings !== null) {
    for (const pair of bindings.split(',')) {
      const [key, path = key, extra] = pair.split(':').map(s => s.trim())
      if (!key || !namePattern.test(key) || !path || extra !== undefined) {
        warn(el, 'Expected x-bind="prop: path, other"')
        continue
      }
      const source = resolve(path)
      if (source) props.set(key, source.asProp())
    }
  }
  return props
}

function owner(el: Element) {
  for (let node = parentOf(el); node; node = parentOf(node)) {
    const caller = callerOf(node)
    if (caller) node = caller
    else if (boundary(node)) return node
  }
}

function children(el: Element): Node[] {
  return Array.from(Reflect.get(Node.prototype, 'childNodes', el))
}

function render(el: Element, fragment: DocumentFragment, scan: (root: Element) => void) {
  const elements = [...fragment.children]
  dom.replaceChildren.call(el, fragment)
  for (const child of elements) {
    inserted.set(child, el)
    scan(child)
  }
}

function project(slot: HTMLSlotElement, scan: (root: Element) => void) {
  if (projected.has(slot)) return
  const host = owner(slot)
  if (!host) return
  const supplied = instances.get(host)!.originals.filter(child => child instanceof Element
    ? (attr(child, 'slot') ?? '') === slot.name
    : child instanceof Text && !slot.name)
  // Ignore indentation alone, but retain spaces between inline elements.
  if (!supplied.some(child => child instanceof Element || child.textContent?.trim())) return
  const fragment = document.createDocumentFragment()
  for (const child of supplied) fragment.append(Node.prototype.cloneNode.call(child, true))
  projected.set(slot, host)
  render(slot, fragment, scan)
}

export function restoreComponent(el: Element, resetChildren?: (host: Element) => void) {
  if (el instanceof HTMLSlotElement) projected.delete(el)
  const instance = instances.get(el)
  if (!instance) return
  instances.delete(el)
  // unmount already visits descendants first. A live replacement must
  // release them here, before the original nodes displace the rendered ones.
  resetChildren?.(el)
  dom.replaceChildren.call(el, ...instance.originals)
  return instance.originals
}

// Preserve the host and its original light DOM for stop(), removal or a
// definition switch. A normal rebind only needs to resolve the props again.
export function component(el: Element, resolve: Resolve, scan: (root: Element) => void,
  resetChildren: (host: Element, mode?: 'discard' | 'restore') => void) {
  if (el instanceof HTMLSlotElement) return project(el, scan)
  const name = attr(el, 'x-use')?.trim()
  if (name === undefined) return
  if (!namePattern.test(name) || el instanceof HTMLTemplateElement || attr(el, 'x-text') !== null) {
    restoreComponent(el, resetChildren)
    return warn(el, 'x-use needs a component name and a host without x-text')
  }
  const template = find(name)
  const current = instances.get(el)
  if (current?.name === name && current.template === template) {
    if (template) {
      current.props = properties(el, template, resolve)
      current.defaults = attr(template, 'x-props')
    }
    return
  }
  if (template) {
    for (let ancestor = owner(el); ancestor; ancestor = owner(ancestor)) {
      if (instances.get(ancestor)?.template === template) {
        restoreComponent(el, resetChildren)
        return warn(el, 'Recursive component "' + name + '"')
      }
    }
  }
  resetChildren(el, current ? 'discard' : 'restore')
  const originals = current?.originals ?? children(el)
  const props = template ? properties(el, template, resolve) : new Map<string, Ref>()
  instances.set(el, { name, template, props, defaults: template && attr(template, 'x-props'), originals })
  if (!template) {
    // Keep potential slot contents inert until a definition selects them.
    dom.replaceChildren.call(el)
    return warn(el, 'Unknown component "' + name + '"')
  }
  render(el, document.importNode(template.content, true), scan)
}

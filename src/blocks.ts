import { attr, condition, listAttributes, namePattern, pathPattern, warn, type Resolve, type Cleanup } from './attributes'
import { listView } from './lists'
import { copyList, read, Ref, rowKey, type Value } from './state'

type Key = string | number | symbol
type Row = { el: Element, index: number, initial: Value }
type Alias = { name: string, list: Ref, row: Row }
type Visit = (root: Element) => void

export const aliases = new WeakMap<Element, Alias>()
// Newly inserted blocks are bound immediately. Ignore the observer's echo.
export const inserted = new WeakMap<Element, Node>()

export function removeItem(el: Element, ref: Ref) {
  const position = ref.path[ref.path.length - 1]
  if (typeof position !== 'object') return warn(el, 'x-remove needs a row alias')
  const list = new Ref(ref.state, ref.path.slice(0, -1))
  if (Array.isArray(list.value)) list.value = copyList(list.value, position.index)
}

// An ordinary structural element is shorthand for a single-root template.
// Keeping the template in the DOM gives empty lists and false branches an anchor.
function templateFor(el: Element, directive: string) {
  if (el instanceof HTMLTemplateElement) return el
  const template = document.createElement('template')
  const copy = Element.prototype.cloneNode.call(el, true) as Element
  for (const name of [directive, 'x-key', 'slot', ...listAttributes]) {
    const value = attr(el, name)
    if (value !== null) template.setAttribute(name, value)
    Element.prototype.removeAttribute.call(copy, name)
  }
  template.content.append(copy)
  Element.prototype.replaceWith.call(el, template)
  inserted.set(template, template.parentNode!)
  return template
}

const modifiers = listAttributes.map(name => '[' + name + ']').join(',')

export function anchorFor(el: Element) {
  const each = attr(el, 'x-for') !== null
  const branch = attr(el, 'x-if') !== null
  if (!each && Element.prototype.matches.call(el, modifiers)) warn(el, 'List modifiers require x-for on the same element')
  if (!each && !branch) return
  if (each && branch) {
    warn(el, 'Nest x-if inside x-for on a separate element')
    return
  }
  return templateFor(el, each ? 'x-for' : 'x-if')
}

export function block(host: HTMLTemplateElement, resolve: Resolve, cleanup: Cleanup,
  mount: Visit, unmount: Visit) {
  const template = host.content.firstElementChild
  if (!template || host.content.childElementCount !== 1 ||
    Element.prototype.matches.call(template, '[x-if],[x-for]')) {
    return warn(host, 'Expected one root element without x-if or x-for inside the template')
  }
  const create = () => document.importNode(template, true)
  function insert(node: Element, before: Node) {
    const parent = host.parentElement!
    const move = Element.prototype.moveBefore
    if (move && Reflect.get(Node.prototype, 'parentNode', node) === parent) move.call(parent, node, before)
    else Node.prototype.insertBefore.call(parent, node, before)
    if (Reflect.get(Node.prototype, 'parentNode', node) === parent) inserted.set(node, parent)
  }
  function discard(node: Element) {
    unmount(node)
    Element.prototype.remove.call(node)
  }

  const branch = attr(host, 'x-if')
  if (branch !== null) {
    const check = condition(host, branch, resolve)
    if (!check) return
    let node: Element | undefined
    cleanup(check.ref.subscribe(() => {
      if (!document.contains(host)) return
      if (check.test()) {
        if (node && document.contains(node)) return
        const created = node = create()
        insert(created, host)
        if (node === created) mount(created)
      } else if (node) {
        const old = node
        node = undefined
        discard(old)
      }
    }))
    cleanup(() => { if (node) discard(node) })
    return
  }

  const parts = attr(host, 'x-for')!.trim().split(/\s+in\s+/)
  const [name, path] = parts
  if (!name || !namePattern.test(name) || !path || parts.length !== 2) {
    return warn(host, 'Expected x-for="item in items"')
  }
  const list = resolve(path)
  if (!list) return
  const key = attr(host, 'x-key')?.trim()
  if (key !== undefined && (!pathPattern.test(key) || key.split('.')[0] !== name)) {
    return warn(host, 'x-key must reference the row alias')
  }
  const keyPath = key?.split('.').slice(1)
  let rows = new Map<Key, Row>()
  let view: ReturnType<typeof listView> | undefined
  if (host.matches(modifiers)) {
    try { view = listView(host, list, resolve, () => rows.size) }
    catch (error) {
      if (error instanceof Error && error.message) warn(host, error.message)
      return
    }
  }
  // Filtering unmounts a row but must not change what x-reset means for it.
  let initials: Map<Key, Value> | undefined
  function clear() {
    const previous = rows
    rows = new Map()
    initials = undefined
    for (const row of previous.values()) discard(row.el)
  }
  function invalid(message: string) {
    clear()
    if (!rows.size && document.contains(host)) view?.report()
    warn(host, message)
  }

  function keyAt(items: Value[], index: number) {
    if (!keyPath) return rowKey(items, index)
    const id = read(items[index], keyPath)
    if (typeof id === 'string' || typeof id === 'number') return id
  }
  function intact() {
    // Another DOM owner may have removed a sibling, even in the same turn.
    for (const row of rows.values()) if (!document.contains(row.el)) return false
    return true
  }
  const render = (items: Value | undefined, editedRow?: number) => {
    if (!document.contains(host)) return
    if (!Array.isArray(items)) return invalid('x-for requires a list')
    // A write through a row alias cannot change order or length. Reconcile
    // only if it changed the key, or this view needs to recover a missing row.
    if (!view && editedRow !== undefined && items.length === rows.size) {
      const id = keyAt(items, editedRow)
      if (id !== undefined && rows.get(id)?.index === editedRow && intact()) return
    }
    const keyError = 'Each x-key must be a unique string or number'
    if (view) {
      // Validate the entire source, including hidden rows. Two items may
      // never take turns owning the same key and its reset snapshot.
      const all = new Map<Key, Value>()
      for (const [index, item] of items.entries()) {
        const id = keyAt(items, index)
        if (id === undefined || all.has(id)) return invalid(keyError)
        all.set(id, initials?.has(id) ? initials.get(id)! : item)
      }
      initials = all
    }
    const next = new Map<Key, Row>()
    for (const index of view?.select(items) ?? items.keys()) {
      const id = keyAt(items, index)
      if (id === undefined || next.has(id)) return invalid(keyError)
      const row = rows.get(id) ?? { el: create(), index, key: id, keyPath, initial: initials ? initials.get(id)! : items[index]! }
      row.index = index
      next.set(id, row)
    }
    // Publish ownership before triggering custom element callbacks. A nested
    // reconciliation replaces the map and takes over the remaining insertions.
    const previous = rows
    rows = next
    for (const [id, row] of previous) if (!next.has(id)) discard(row.el)
    if (rows !== next || !document.contains(host)) return
    let before: Node = host
    for (const row of [...next.values()].reverse()) {
      // Another DOM owner can have detached a row since the previous render.
      // Its listeners were released, so insert it through the mount path again.
      const needsMount = !document.contains(row.el)
      if (needsMount) aliases.set(row.el, { name, list, row })
      if (Reflect.get(Node.prototype, 'parentNode', before) !== host.parentElement) before = host
      if (Reflect.get(Node.prototype, 'nextSibling', row.el) !== before) insert(row.el, before)
      if (!document.contains(host)) return
      // A nested reconciliation may have kept this newly connected row.
      // Its original inserter still owns the initial binding pass.
      if (needsMount && aliases.get(row.el)?.row === row) mount(row.el)
      if (rows !== next || !document.contains(host)) return
      if (Reflect.get(Node.prototype, 'parentNode', row.el) === host.parentElement) before = row.el
    }
    view?.report()
  }

  // Install every listener before mounting. A connected callback can change
  // either the source or the query during the first render.
  let ready = false
  cleanup(list.subscribe((items, edit) => { if (ready) render(items, edit) }))
  if (view) for (const input of view.inputs) {
    cleanup(input.subscribe(() => { if (ready) render(list.value) }))
  }
  // An object reset can replace the output without changing any filter.
  if (view?.count) cleanup(view.count.subscribe(() => {
    if (ready && document.contains(host)) view.report()
  }))
  cleanup(clear)
  ready = true
  render(list.value)
}

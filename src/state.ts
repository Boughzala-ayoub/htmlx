export type Value = string | number | boolean | null | Value[] | { [key: string]: Value }
type Position = { index: number, initial: Value, key?: string | number | symbol, keyPath?: string[] }
type Segment = string | Position
type Preview = { path: Segment[], before: Value, draft: Value }
type Reader = (changed: Segment[], previous: Value) => void

// Different x-for views of a list have distinct position objects for the same index.
export function overlapsPath(a: Segment[], b: Segment[]) {
  for (let i = 0; i < a.length && i < b.length; i++) {
    const x = a[i]!, y = b[i]!
    if (x !== y && (typeof x === 'string' || typeof y === 'string' || x.index !== y.index)) return false
  }
  return true
}

// Snapshots protect resets and prevent callers mutating state behind our back.
// Reuse branches created by HTMLX when only one field of a list changes.
const owned = new WeakSet<object>()

function freeze(value: Value[] | { [key: string]: Value }) {
  owned.add(value)
  Object.freeze(value)
  return value
}

// Row identity stays outside the JSON. Each occurrence, including duplicate
// primitive values, has its own token shared by all views of the same list.
const identities = new WeakMap<Value[], symbol[]>()

export function rowKey(items: Value[], index: number) {
  let keys = identities.get(items)
  if (!keys) {
    keys = []
    identities.set(items, keys)
  }
  return keys[index] ??= Symbol()
}

export function copyList(items: Value[], removeAt?: number) {
  const copy = items.slice()
  const keys = identities.get(items)?.slice()
  if (removeAt !== undefined) {
    copy.splice(removeAt, 1)
    keys?.splice(removeAt, 1)
  }
  if (keys) identities.set(copy, keys)
  return copy
}

function snapshot(value: Value, visiting = new Set<object>()): Value {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))) return value
  if (typeof value !== 'object' || visiting.has(value)) throw new TypeError('Expected acyclic JSON data')
  if (owned.has(value)) return value
  visiting.add(value)
  let copy: Value
  if (Array.isArray(value)) {
    copy = Array.from(value, item => snapshot(item, visiting))
    const keys = identities.get(value)
    if (keys) identities.set(copy, keys)
  } else {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) throw new TypeError('Expected a plain record')
    copy = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, snapshot(item, visiting)]))
  }
  visiting.delete(value)
  return freeze(copy)
}

export function initialValue(raw: string | null): Value {
  if (raw === null) return 0
  try {
    return snapshot(JSON.parse(raw))
  } catch {
    return raw
  }
}

// A list can move or lose a row before its DOM subscribers run. Follow the
// original key, never the item that happened to take over the old index.
function owns(edit: Preview, root: Value) {
  let value: Value | undefined = root
  for (const part of edit.path) {
    if (typeof part === 'object' && part.key !== undefined) {
      if (!Array.isArray(value)) return false
      const items = value
      const key = (i: number) => part.keyPath ? read(items[i], part.keyPath) : rowKey(items, i)
      if (part.index < 0 || part.index >= items.length || key(part.index) !== part.key) {
        part.index = items.findIndex((_, i) => key(i) === part.key)
      }
      if (part.index < 0) return false
    }
    value = read(value, [part])
  }
  return Object.is(value, edit.draft)
}

// A splice or reorder can write the whole list without replacing the
// pending record. Capture its old position before owns() follows the key.
function retainedRow(edit: Preview, path: Segment[], previous: Value, updated: Value) {
  const row = edit.path[path.length]
  if (typeof row !== 'object') return false
  const index = row.index
  const record = edit.path.slice(0, path.length + 1)
  const before = read(previous, record)
  if (!owns(edit, updated)) return false
  const after = read(updated, record)
  return Object.is(before, after) ||
    (index !== row.index && JSON.stringify(before) === JSON.stringify(after))
}

export class State {
  storageKey?: string
  session = false
  save?: () => void
  private readers = new Set<{ reader: Reader, watched: Segment[] }>()
  private previews?: Set<Preview>
  private current: Value
  readonly initial: Value

  constructor(readonly name: string, readonly raw: string | null) {
    this.initial = this.current = initialValue(raw)
  }

  get value() { return this.current }

  set value(next: Value) {
    this.write([], next)
  }

  // Pending edits are visible in bindings but stay out of persistent storage.
  get confirmed() {
    let value = this.current
    this.previews?.forEach(edit => { value = replace(value, edit.path, edit.before) })
    return value
  }

  preview(path: Segment[], draft: Value) {
    const edit: Preview = {
      path: path.map(part => typeof part === 'string' ? part : { ...part }),
      before: read(this.current, path)!, draft: snapshot(draft),
    }
    return {
      apply: () => {
        if (!owns(edit, replace(this.current, edit.path, edit.draft))) {
          throw new Error('An optimistic update cannot change its row key')
        }
        this.previews ??= new Set()
        this.previews.add(edit)
        this.write(edit.path, edit.draft, 'preview')
      },
      finish: (success: boolean, data?: Value) => {
        if (!this.previews?.has(edit)) return
        // Validate server JSON before releasing the rollback snapshot.
        const value = success && data !== undefined ? snapshot(data) : edit.draft
        this.previews.delete(edit)
        if (!success) this.write(edit.path, edit.before, 'rollback')
        else if (Object.is(value, edit.draft)) this.save?.()
        else this.write(edit.path, value)
      },
    }
  }

  write(path: Segment[], next: Value, mode: 'edit' | 'reset' | 'preview' | 'rollback' = 'edit') {
    // Validate the incoming branch once. Untouched siblings are already frozen.
    const previous = this.current
    const same = Object.is(next, read(previous, path))
    const updated = same ? previous : replace(previous, path, snapshot(next))
    const commit = mode === 'edit' || mode === 'reset'
    let retired = false
    this.previews?.forEach(edit => {
      // An explicit edit wins even when it repeats the displayed value.
      const retain = commit && overlapsPath(path, edit.path)
        ? mode === 'edit' && !same && retainedRow(edit, path, previous, updated)
        : owns(edit, updated)
      if (!retain) {
        this.previews!.delete(edit)
        retired = true
      }
    })
    if (same) {
      if (retired || (mode === 'reset' && !path.length)) this.save?.()
      return
    }
    // A keyed view can move the live row while this write is being delivered.
    const changed = path.map(part => typeof part === 'string' ? part : { index: part.index, initial: part.initial })
    this.current = updated
    if (commit) this.save?.()
    // New rows subscribe and render immediately. Visit only readers that
    // existed before this write, unless an earlier reader disposed them.
    for (const entry of [...this.readers]) {
      if (overlapsPath(changed, entry.watched) && this.readers.has(entry)) {
        entry.reader(this.current === updated ? changed : [], previous)
      }
    }
  }

  subscribe(path: Segment[], reader: Reader) {
    const entry = { reader, watched: path }
    this.readers.add(entry)
    reader([], this.current)
    return () => this.readers.delete(entry)
  }
}

export function read(value: Value | undefined, path: Segment[]) {
  for (const part of path) {
    if (typeof part !== 'string') {
      value = Array.isArray(value) ? value[part.index] : undefined
    } else if (Array.isArray(value) || typeof value === 'string') {
      value = part === 'length' ? value.length : undefined
    } else if (value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, part)) {
      value = value[part]
    } else return undefined
  }
  return value
}

function replace(value: Value, [part, ...rest]: Segment[], next: Value): Value {
  if (part === undefined) return next
  if (typeof part === 'object' && Array.isArray(value) && part.index in value) {
    const copy = copyList(value)
    copy[part.index] = replace(value[part.index]!, rest, next)
    return freeze(copy)
  }
  if (typeof part === 'string' && value && typeof value === 'object' && !Array.isArray(value)
    && Object.prototype.hasOwnProperty.call(value, part)) {
    return freeze({ ...value, [part]: replace(value[part]!, rest, next) })
  }
  throw new TypeError('Only existing state fields can be changed')
}

// A row holds a mutable position so keyed reorders redirect all its bindings.
export class Ref {
  constructor(readonly state: State, readonly path: Segment[] = [], readonly locked = false) {}

  child(...parts: Segment[]) { return new Ref(this.state, [...this.path, ...parts], this.locked) }
  asProp() { return new Ref(this.state, this.path, true) }
  get value() { return read(this.state.value, this.path) }
  get writable() {
    if (this.locked || this.value === undefined) return false
    if (this.path[this.path.length - 1] !== 'length') return true
    const parent = read(this.state.value, this.path.slice(0, -1))
    return typeof parent !== 'string' && !Array.isArray(parent)
  }
  get initial() {
    const row = [...this.path].reverse().find(part => typeof part === 'object')
    return row ? read(row.initial, this.path.slice(this.path.lastIndexOf(row) + 1)) :
      read(this.state.initial, this.path)
  }
  reset() {
    const value = this.initial
    if (value === undefined || !this.writable) return
    this.state.write(this.path, value, 'reset')
  }
  set value(next: Value | undefined) {
    if (this.locked) throw new TypeError('Component props, calculations and routes are read-only')
    if (next === undefined) throw new TypeError('Undefined is not a state value')
    this.state.write(this.path, next)
  }

  subscribe(render: (value: Value | undefined, editedRow?: number) => void) {
    let first = true
    let last: Value | undefined
    return this.state.subscribe(this.path, (changed, previous) => {
      const value = this.value
      if (!first && Object.is(last, value)) return
      // A nested write can arrive before this view sees an earlier reorder.
      // Only a view of the immediately preceding list can skip reconciliation.
      const position = changed[this.path.length]
      const index = typeof position === 'object' && Object.is(last, read(previous, this.path))
        ? position.index : undefined
      first = false
      last = value
      render(value, index)
    })
  }
}

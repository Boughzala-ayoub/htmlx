import { attr, pathPattern, warn, type Resolve } from './attributes'
import { overlapsPath, read, type Ref, type Value } from './state'

function field(name: string) {
  if (name === '.') return []
  if (!pathPattern.test(name)) throw Error('Expected a row field or "."')
  return name.split('.')
}

function fold(value: Value | undefined) {
  if (value == null || typeof value === 'object') return ''
  return String(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function order(spec: string) {
  const reverse = spec.startsWith('-')
  return { path: field(reverse ? spec.slice(1) : spec), direction: reverse ? -1 : 1 }
}

let collator: Intl.Collator | undefined

function compare(a: Value | undefined, b: Value | undefined, direction: number) {
  // Missing and non-scalar fields always come last. Equal keys keep source order.
  const missingA = a == null || typeof a === 'object'
  const missingB = b == null || typeof b === 'object'
  if (missingA || missingB) return Number(missingA) - Number(missingB)
  if (typeof a === 'string' && typeof b === 'string') {
    collator ??= new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    return direction * collator.compare(a, b)
  }
  if (typeof a !== typeof b) return direction * (typeof a < typeof b ? -1 : 1)
  return direction * (Number(a) - Number(b))
}

// Compile the view once per anchor. A view can only change which source
// indices are shown and in what order. It never copies or sorts the state.
export function listView(host: Element, list: Ref, resolve: Resolve, size: () => number) {
  const refs = new Map<string, Ref>()
  function input(name: string) {
    const ref = refs.get(name) ?? resolve(name)
    if (!ref) throw Error() // resolve already reported the missing state
    refs.set(name, ref)
    return ref
  }

  const filter = attr(host, 'x-filter')
  const queryName = attr(host, 'x-query')
  if ((filter === null) !== (queryName === null)) throw Error('Use x-filter and x-query together')
  const fields = filter?.split(',').map(s => field(s.trim()))
  const query = queryName === null ? undefined : input(queryName.trim())
  const checks = attr(host, 'x-where')?.split(',').map(pair => {
    const [key, name, extra] = pair.split(':').map(s => s.trim())
    if (!key || !name || extra !== undefined) throw Error('Expected x-where="field: state"')
    return { path: field(key), ref: input(name) }
  }) ?? []

  const sort = attr(host, 'x-sort')?.trim()
  const dynamic = sort?.match(/^\{(.+)\}$/)
  const sortBy = dynamic ? input(dynamic[1]!.trim()) : undefined
  const fixed = sort === undefined || dynamic ? undefined : order(sort)
  const target = attr(host, 'x-count')
  const count = target === null ? undefined : resolve(target)
  if (target !== null && !count) throw Error()
  if (target !== null && (!count?.writable || typeof count.value !== 'number' ||
      [list, ...refs.values()].some(ref => ref.state === count.state && overlapsPath(ref.path, count.path)))) {
    throw Error('x-count needs a separate writable numeric field')
  }

  // Publish changes iteratively. A count listener may change the query,
  // including returning to a previous result size before it settles.
  let publishing = false
  function report() {
    if (!count || publishing || count.value === size()) return
    publishing = true
    try {
      for (let attempts = 0; document.contains(host) && count.value !== size(); attempts++) {
        if (attempts >= 8 || !count.writable || typeof count.value !== 'number') {
          return warn(host, 'Check x-count for a cycle, competing writer or invalid field')
        }
        const next = size()
        count.value = next
        if (count.value !== next && count.value !== size() && document.contains(host)) {
          return warn(host, 'Give each x-count its own numeric field')
        }
      }
    } finally { publishing = false }
  }

  function select(items: Value[]) {
    const text = fold(query?.value).trim()
    const criteria = checks.map(({ path, ref }) => ({ path, value: ref.value }))
    const indices: number[] = []
    for (const [index, item] of items.entries()) {
      if (text && !fields?.some(path => fold(read(item, path)).includes(text))) continue
      if (criteria.some(({ path, value }) => value !== '' && value != null &&
        (typeof value === 'object' || read(item, path) !== value))) continue
      indices.push(index)
    }
    let by = fixed
    if (sortBy) {
      const value = sortBy.value
      if (value != null) {
        try {
          if (typeof value !== 'string') throw Error()
          if (value.trim()) by = order(value.trim())
        } catch { warn(host, 'Invalid sort field, using source order') }
      }
    }
    if (by) {
      const { path, direction } = by
      indices.sort((a, b) => compare(read(items[a], path), read(items[b], path), direction))
    }
    return indices
  }

  return { inputs: refs.values(), select, report, count }
}

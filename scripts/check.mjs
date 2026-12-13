import { readFile } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parse, parseFragment } from 'parse5'
import { compile } from '../src/calc.ts'
import { swaps } from '../src/http.ts'
import {
  actions, attributes, bindable, customEvent, feedback, flags as formFlags, listAttributes, liveAttributes,
  methods, namePattern, pathPattern,
} from '../src/attributes.ts'

const known = new Set(attributes)
const hints = new Map([['x-data', 'x-state'], ['x-each', 'x-for'], ['x-click', 'x-on'],
  ['x-html', 'x-text'], ['x-show-if', 'x-show'], ['x-input', 'x-model']])
const paths = ['x-text', 'x-model', 'x-from', 'x-reset-after', 'x-body', ...actions.filter(a => a !== 'x-emit')]
const events = ['click', 'dblclick', 'change', 'input', 'submit']

// Parse source, including inert templates. Never load the document, its scripts or URLs.
export function check(file, source, standalone) {
  const issues = []
  function report(location, message) {
    issues.push({ file, line: location?.startLine ?? 1, column: location?.startCol ?? 1, message })
  }
  const read = /<!doctype\s+html|<html(?:\s|>)/i.test(source) ? parse : parseFragment
  const doc = read(source, {
    sourceCodeLocationInfo: true,
    onParseError(error) {
      if (error.code === 'duplicate-attribute') report(error, 'Duplicate attribute. The browser ignores the second value.')
    },
  })

  const components = new Set()
  const uses = []
  const runtimes = []
  // Keep the traversal off the JS call stack, even for deeply nested templates.
  // Descendants share one symbol table. An exit frame restores only the
  // bindings changed at this level before we visit the next sibling.
  const pending = [{ node: doc, scope: new Map() }]
  while (pending.length) {
    const { node, scope, channel, inert, restore } = pending.pop()
    if (restore) {
      for (const [name, previous] of restore) {
        if (previous === undefined) scope.delete(name)
        else scope.set(name, previous)
      }
      continue
    }
    const saved = new Map()
    const parent = { has: name => saved.has(name) ? saved.get(name) !== undefined : scope.has(name) }
    function declare(name, binding) {
      if (!saved.has(name)) saved.set(name, scope.get(name))
      scope.set(name, binding)
    }
    const attrs = new Map(node.attrs?.map(a => [a.name, a.value.trim()]))
    const has = key => attrs.has(key)
    const get = key => attrs.get(key)
    const first = names => names.find(has)
    const fail = (key, message) => report(node.sourceCodeLocation?.attrs?.[key] ?? node.sourceCodeLocation, message)
    const structural = first(['x-for', 'x-if', 'x-route'])
    const method = first(methods)
    const action = first(actions)
    const request = method ?? channel
    if (node.tagName === 'template' && has('x-component')) components.add(get('x-component'))
    if (has('x-use')) uses.push({ name: get('x-use'), fail })
    if (!inert && node.tagName === 'script' && /(?:^|\/)htmlx(?:\.min)?\.js(?:[?#]|$)/i.test(get('src') ?? '')) {
      runtimes.push(node.sourceCodeLocation)
    }

    function reference(key, value, names = scope) {
      if (!pathPattern.test(value)) return fail(key, 'Expected a state path in ' + key)
      const root = value.split('.')[0]
      // Component props and stores can be supplied by different callers.
      const name = root === 'store' && value.includes('.') ? value.split('.').slice(0, 2).join('.') : root
      if (!names.has(root) && !names.has(name) && !names.has('*') && root !== 'route') {
        fail(key, 'Unknown state "' + name + '" in ' + key + '. Declare it on an ancestor.')
      }
    }

    for (const key of attrs.keys()) {
      if (/^[@:]/.test(key)) fail(key, 'Unsupported shorthand ' + key + '. Use explicit HTMLX directives.')
      if (known.has(key) || !/^(?:x|hx)-/.test(key)) continue
      const hint = hints.get(key) ?? (key.startsWith('hx-') && known.has(key.slice(1)) ? key.slice(1) : undefined)
      fail(key, 'Unknown HTMLX attribute ' + key + (hint ? '. Try ' + hint + '.' : ''))
    }
    if (has('x-if') && has('x-for')) fail('x-if', 'Nest x-if inside x-for on a separate element.')
    if (has('x-route') && node.tagName !== 'template') fail('x-route', 'Use x-route on a template.')
    if (structural && node.tagName === 'template' && node.content) {
      const roots = node.content.childNodes.filter(n => n.tagName)
      if (roots.length !== 1 || (has('x-route') && roots[0].tagName === 'template') ||
          roots[0].attrs.some(a => ['x-if', 'x-for'].includes(a.name))) {
        fail(structural, 'Use one root element without x-if or x-for inside this template.')
      }
      if (structural !== 'x-route') for (const key of attrs.keys()) {
        if (known.has(key) && !['x-if', 'x-for', 'x-key', ...listAttributes].includes(key)) {
          fail(key, 'Move ' + key + ' onto the element inside the template.')
        }
      }
    }
    const modifier = first(['x-key', ...listAttributes])
    if (modifier && !has('x-for')) fail(modifier, modifier + ' needs x-for on the same element.')
    if (has('x-for')) {
      const [alias, path, extra] = get('x-for').split(/\s+in\s+/)
      if (!namePattern.test(alias) || !path || extra !== undefined) fail('x-for', 'Expected x-for="item in items".')
      else {
        reference('x-for', path, parent)
        declare(alias, { list: path })
        if (has('x-key') && (!pathPattern.test(get('x-key')) || get('x-key').split('.')[0] !== alias)) {
          fail('x-key', 'Use the row alias ' + alias + ' in x-key.')
        }
      }
      function field(key, value) {
        if (value !== '.' && !pathPattern.test(value)) return fail(key, 'Expected a field relative to the row.')
        const sample = scope.get(path)?.initial
        if (value.startsWith(alias + '.') && Array.isArray(sample) && sample.length &&
            sample.every(row => row == null || !Object.hasOwn(row, alias))) {
          fail(key, 'Use the row field ' + value.slice(alias.length + 1) + ' without the ' + alias + '. prefix.')
        }
      }
      if (has('x-filter')) for (const key of get('x-filter').split(',')) field('x-filter', key.trim())
      if (has('x-query') !== has('x-filter')) fail(first(['x-query', 'x-filter']), 'Use x-query and x-filter together.')
      for (const key of ['x-query', 'x-count']) if (has(key)) reference(key, get(key), parent)
      if (has('x-where')) for (const pair of get('x-where').split(',')) {
        const [key, value, extra] = pair.split(':').map(s => s.trim())
        field('x-where', key)
        if (!value || extra !== undefined) fail('x-where', 'Expected x-where="field: state".')
        else reference('x-where', value, parent)
      }
      const sort = get('x-sort')?.match(/^\{(.*)\}$/)
      if (sort) reference('x-sort', sort[1].trim(), parent)
      else if (has('x-sort')) field('x-sort', get('x-sort').replace(/^-/, ''))
    }

    if (has('x-state') && has('x-store')) fail('x-store', 'Put x-state and x-store on separate elements.')
    for (const key of ['x-state', 'x-store', 'x-emit']) {
      if (has(key) && !namePattern.test(get(key))) fail(key, 'Expected a name in ' + key)
    }
    if (!has('x-state') && !has('x-store')) for (const key of ['x-value', 'x-persist']) {
      if (has(key)) fail(key, key + ' needs x-state or x-store on the same element.')
    }
    if (has('x-store') && has('x-state')) declare('store.' + get('x-store'), {})
    if (has('x-state') || has('x-store')) {
      const name = get('x-state') ?? 'store.' + get('x-store')
      const raw = get('x-value') ?? '0'
      let initial = raw
      try { initial = JSON.parse(raw) } catch {
        if (/^[{[]/.test(raw)) fail('x-value', 'Use valid JSON for objects and lists. Quote keys and strings with double quotes.')
      }
      declare(name, { initial })
    }
    if (has('x-calc')) {
      // Compile using the browser grammar without evaluating the formula.
      try {
        compile(get('x-calc'), name => { reference('x-calc', name); return {} })
      } catch (error) { fail('x-calc', 'Invalid x-calc: ' + error.message) }
      if (!has('x-as') && (has('x-text') || has('x-use'))) fail('x-calc', 'Use a dedicated output for x-calc.')
    }
    if (has('x-as')) {
      const name = get('x-as')
      const existing = scope.get(name)
      if (existing?.initial !== undefined) declare(name, {})
      if (!method && !has('x-calc')) fail('x-as', 'x-as needs a request or x-calc.')
      else if (has('x-target')) fail('x-as', 'Choose x-as for JSON or x-target for trusted HTML.')
      else if (has('x-calc') && (!namePattern.test(name) || name === get('x-state'))) fail('x-as', 'Use a unique name for the calculation.')
      else if (!namePattern.test(name) || has('x-optimistic')) reference('x-as', name)
      else if (!existing) declare(name, {})
    }
    for (const key of paths) {
      if (!has(key)) continue
      if (key === 'x-from' && customEvent.test(get('x-on')) && /^\$event(?:\.|$)/.test(get(key)) &&
          pathPattern.test(get(key).slice(1))) continue
      reference(key, get(key))
    }
    if (has('x-remove') && scope.has(get('x-remove')) && !scope.get(get('x-remove')).list) fail('x-remove', 'x-remove needs a row alias.')
    if (has('x-model')) {
      const path = get('x-model').split('.')
      const root = path.splice(0, path[0] === 'store' && !scope.has('store') ? 2 : 1).join('.')
      let value = scope.get(root)?.initial
      if (value !== undefined) for (const key of path) {
        if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) {
          fail('x-model', 'Initialize the field "' + get('x-model') + '" in x-value before editing it.')
          break
        }
        value = value[key]
      }
    }
    for (const key of ['x-bind', 'x-attr']) {
      if (!has(key)) continue
      const seen = new Set()
      for (const pair of get(key).split(',')) {
        const [name, path, extra] = pair.split(':').map(value => value.trim())
        if (key === 'x-attr' && (!bindable(name.toLowerCase()) || seen.has(name.toLowerCase()))) {
          fail(key, 'Unsupported or duplicate x-attr name "' + name + '".')
        }
        seen.add(name.toLowerCase())
        if (!name || extra !== undefined || (key === 'x-attr' && !path)) fail(key, 'Expected name: path in ' + key)
        else reference(key, path ?? name)
      }
    }
    for (const key of [method, 'x-link', 'x-href', 'x-src', 'x-locale', 'x-currency']) {
      if (!key || !has(key)) continue
      const value = get(key)
      const parts = [...value.matchAll(/\{([^{}]*)\}/g)]
      if (key === 'x-src' || key === 'x-href') {
        if (node.tagName !== (key === 'x-src' ? 'img' : 'a')) fail(key, 'Use x-src on images and x-href on links.')
        if (!parts.length) reference(key, value)
      }
      for (const part of parts) reference(key, part[1].trim())
    }
    if (has('x-href') && has('x-link')) fail('x-link', 'Choose x-href or x-link.')
    if (has('x-link') && node.tagName !== 'a') fail('x-link', 'Use x-link on an anchor.')
    for (const [flag, tags] of formFlags) {
      if (has('x-' + flag) && !tags.split(',').includes(node.tagName)) fail('x-' + flag, 'Unsupported control for x-' + flag)
    }
    if (has('x-format')) {
      if (!has('x-text') && !(has('x-calc') && !has('x-as'))) fail('x-format', 'Use x-format with x-text or a displayed calculation.')
      if (!['number', 'currency', 'percent', 'date'].includes(get('x-format'))) fail('x-format', 'Expected number, currency, percent or date.')
    }
    function condition(key, rule) {
      const match = /^(!?)\s*([\w.-]+)(?:\s*(==|!=|>=|<=|>|<)\s*(.+))?$/.exec(rule)
      if (!match || (match[1] && match[3])) fail(key, 'Invalid condition in ' + key)
      else {
        reference(key, match[2], key === 'x-if' ? parent : scope)
        if (match[3]) {
          try {
            const literal = JSON.parse(match[4])
            if ((literal !== null && typeof literal === 'object') ||
                (!['==', '!='].includes(match[3]) && !Number.isFinite(literal))) throw Error()
          } catch { fail(key, 'Compare with a JSON scalar, or a number for ordering, in ' + key) }
        }
      }
    }
    for (const key of ['x-when', 'x-show', 'x-if', 'x-disabled', 'x-required', 'x-readonly']) {
      if (has(key)) condition(key, get(key))
    }
    if (has('x-class')) {
      const seen = new Set()
      const rules = get('x-class') + ','
      let start = 0
      for (const token of rules.matchAll(/"(?:\\.|[^"\\])*"|"|,/g)) {
        if (token[0] === '"') { fail('x-class', 'Unclosed quote in x-class.'); break }
        if (token[0] !== ',') continue
        const pair = /^\s*([A-Za-z_-][\w-]*)\s*:\s*(.+)$/s.exec(rules.slice(start, token.index))
        start = token.index + 1
        if (!pair || seen.has(pair[1])) fail('x-class', 'Use unique class names in x-class="name: condition".')
        else { seen.add(pair[1]); condition('x-class', pair[2].trim()) }
      }
    }
    const triggers = [...actions, ...methods, 'x-reload', 'x-cancel'].filter(has)
    if (triggers.length > 1) fail(triggers[1], 'Use only one action or request per element.')
    if (action && has('x-watch') && has('x-on')) fail('x-on', 'Choose x-watch or x-on for a local action.')
    if (has('x-on')) {
      const names = method ? get('x-on').split(/\s+/) : [get('x-on')]
      for (const event of names) {
        if (!events.includes(event) && !(event === 'load' && has('x-get')) &&
            !(customEvent.test(event) && action !== 'x-emit')) fail('x-on', 'Unsupported event "' + event + '".')
      }
      if (!action && !method) fail('x-on', 'x-on needs an action or request.')
    }
    if (has('x-watch')) {
      if (!action && !has('x-get')) fail('x-watch', 'x-watch needs a local action or x-get.')
      const outputs = [get('x-reset-after'), action === 'x-remove' ? scope.get(get(action))?.list :
        action === 'x-emit' ? undefined : get(action ?? 'x-as')].filter(Boolean)
      for (const path of get('x-watch').split(',').map(path => path.trim())) {
        reference('x-watch', path)
        if (outputs.some(out => out === path || out.startsWith(path + '.') || path.startsWith(out + '.'))) {
          fail('x-watch', 'Watch a different field from the one this action writes.')
        }
      }
    }
    if ((action === 'x-set' || action === 'x-append') && !has('x-to') && !has('x-from')) fail(action, action + ' needs x-from or x-to.')
    if (has('x-from') && has('x-to')) fail('x-to', 'Choose x-to or x-from.')
    if (has('x-reset-after') && action !== 'x-append') fail('x-reset-after', 'x-reset-after needs x-append.')
    if (has('x-model') && (!['input', 'select', 'textarea'].includes(node.tagName) ||
        (node.tagName === 'input' && ['file', 'button', 'image', 'reset', 'submit', 'hidden'].includes(get('type')?.toLowerCase())))) {
      fail('x-model', 'Use x-model on a supported input, textarea or select.')
    }
    if (method && !get(method)) fail(method, 'Missing request URL.')
    if (method && has('x-calc')) fail('x-calc', 'Keep x-calc and requests on separate elements.')
    if (has('x-pick') && !has('x-as')) fail('x-pick', 'x-pick needs x-as.')
    if (has('x-swap') && !has('x-target')) fail('x-swap', 'x-swap needs x-target.')
    if (has('x-swap') && !swaps.includes(get('x-swap'))) fail('x-swap', 'Unsupported x-swap mode.')
    if (has('x-body') && (!method || method === 'x-get')) fail('x-body', 'x-body needs a write request.')
    if (has('x-optimistic') && (!method || method === 'x-get' || !has('x-as'))) fail('x-optimistic', 'x-optimistic needs a write and an existing x-as destination.')
    if (get('x-optimistic') === '' && !has('x-body')) fail('x-optimistic', 'Supply x-body, a literal or {state} for x-optimistic.')
    if (first(liveAttributes) && !has('x-get')) fail(first(liveAttributes), 'Live updates need x-get.')
    if (has('x-sse') && (!get('x-sse') || /[{}#\\\x00-\x1f]/.test(get('x-sse')))) fail('x-sse', 'Use a literal same-origin stream URL.')
    if (has('x-sse-event') && (!/^[\w.:-]+$/.test(get('x-sse-event')) || ['open', 'error'].includes(get('x-sse-event')))) fail('x-sse-event', 'Invalid stream event name.')
    if (has('x-sse-event') && !has('x-sse')) fail('x-sse-event', 'x-sse-event needs x-sse.')
    const poll = get('x-poll')
    if (has('x-poll') && (!/^\d+$/.test(poll) || Number(poll) < 100 || Number(poll) > 2147483647)) fail('x-poll', 'Use 100 to 2147483647 milliseconds.')
    const flags = [...feedback, 'x-show'].filter(has)
    if (flags.length > 1) fail(flags[1], 'Use one visibility condition per element.')
    const control = first([...feedback, 'x-reload', 'x-cancel'])
    if (control && !request) fail(control, control + ' needs a surrounding request.')
    if (has('x-reload') && request && request !== 'x-get') fail('x-reload', 'x-reload requires a GET request.')

    const children = node.content?.childNodes ?? node.childNodes ?? []
    const component = has('x-component')
    if (saved.size) pending.push({ scope, restore: saved })
    const childScope = component ? new Map([['*', {}]]) : scope
    for (let i = children.length - 1; i >= 0; i--) {
      if (!children[i].tagName) continue
      pending.push({
        node: children[i], scope: childScope, channel: component ? undefined : request, inert: inert || !!node.content,
      })
    }
  }
  if (standalone) {
    if (!runtimes.length) report(null, 'Include a script named htmlx.min.js or htmlx.js.')
    if (runtimes.length > 1) report(runtimes[1], 'Load the HTMLX runtime only once.')
    for (const { name, fail } of uses) if (!components.has(name)) fail('x-use', 'Missing component "' + name + '" in this page.')
  }
  return issues.sort((a, b) => a.line - b.line || a.column - b.column)
}

export async function checkCLI(args, command = 'node dist/check.mjs') {
  const json = args.includes('--json')
  const files = args.filter(arg => arg !== '--json' && arg !== '--page')
  const issues = []
  let usageError = false
  if (!files.length || files.some(file => file.startsWith('-'))) {
    console.error('Usage: ' + command + ' [--page] [--json] FILE.html [MORE.html ...]')
    return 2
  }
  for (const file of files) {
    try {
      for (const issue of check(file, await readFile(file, 'utf8'), args.includes('--page'))) issues.push(issue)
    }
    catch (error) {
      issues.push({ file, line: 1, column: 1, message: error.message })
      usageError = true
    }
  }
  if (json) console.log(JSON.stringify(issues))
  else if (issues.length) for (const issue of issues) console.error(issue.file + ':' + issue.line + ':' + issue.column + ' ' + issue.message)
  else console.log('HTMLX checked ' + files.length + ' file(s). No issues found.')
  return usageError ? 2 : issues.length ? 1 : 0
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await checkCLI(process.argv.slice(2))
}

import { attr, condition, customEvent, namePattern, pathPattern, warn, type Action, type Cleanup, type Resolve } from './attributes'
import { copyList, initialValue, read, Ref, type Value } from './state'
import { asText, display } from './format'
import { watch } from './watch'

export function listen(el: Element, event: string, fn: EventListener, cleanup: Cleanup) {
  Element.prototype.addEventListener.call(el, event, fn)
  cleanup(() => Element.prototype.removeEventListener.call(el, event, fn))
}

// Native option values are strings. Use the model to distinguish IDs from
// numbers and booleans without guessing from the spelling of a string ID.
function choice(raw: string, sample: Value | undefined) {
  if (typeof sample === 'number' && raw.trim() && Number.isFinite(Number(raw))) return Number(raw)
  if (typeof sample === 'boolean' && (raw === 'true' || raw === 'false')) return raw === 'true'
  return raw
}

function choiceSample(values: Value | undefined) {
  if (!Array.isArray(values) || !values.length) return
  const first = values[0]
  if (values.every(value => typeof value === typeof first)) return first
}

function model(el: Element, ref: Ref, cleanup: Cleanup) {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)
    || ['file', 'button', 'image', 'reset', 'submit', 'hidden'].includes(el.type)) {
    return warn(el, 'x-model requires an editable form control')
  }
  const input = el instanceof HTMLInputElement ? el : null
  const numeric = input && ['number', 'range'].includes(input.type)
  const multiple = el instanceof HTMLSelectElement && el.multiple ? el : null
  const render = (value: Value | undefined) => {
    const text = asText(value)
    if (input?.type === 'checkbox') input.checked = Boolean(value)
    else if (input?.type === 'radio') input.checked = choice(input.value, value) === value
    else if (multiple) {
      const sample = choiceSample(value)
      const selected = new Set(Array.isArray(value) ? value : [])
      for (const option of multiple.options) option.selected = selected.has(choice(option.value, sample))
    } else if (el instanceof HTMLSelectElement) {
      const option = Array.from(el.options).find(opt => choice(opt.value, value) === value)
      el.value = option?.value ?? text
    } else if (el.value !== text && !(numeric && input.valueAsNumber === value)) el.value = text
  }
  cleanup(ref.subscribe(render))
  if (el instanceof HTMLSelectElement || input?.type === 'range') {
    // Options can arrive late, and browsers clamp sliders when bounds change.
    // Reapply the model without publishing the temporary native value.
    const changes = new MutationObserver(() => render(ref.value))
    changes.observe(el, el instanceof HTMLSelectElement
      ? { childList: true, subtree: true }
      : { attributeFilter: ['min','max','step'] })
    cleanup(() => changes.disconnect())
  }
  const update = (event: Event) => {
    if (event instanceof InputEvent && event.isComposing) return
    if (!ref.writable) {
      render(ref.value)
      return warn(el, 'x-model needs an existing writable field')
    }
    const current = ref.value
    if (input?.type === 'checkbox') ref.value = input.checked
    else if (input?.type === 'radio') {
      if (input.checked) ref.value = choice(input.value, current ?? ref.initial)
    } else if (multiple) {
      const sample = choiceSample(Array.isArray(current) && current.length ? current : ref.initial)
      const selected = Array.from(multiple.selectedOptions, option => choice(option.value, sample))
      if (!Array.isArray(current) || current.length !== selected.length ||
        selected.some((value, index) => value !== current[index])) ref.value = selected
    } else if (el instanceof HTMLSelectElement) ref.value = choice(el.value, current ?? ref.initial)
    else if (numeric) ref.value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : null
    else ref.value = el.value
  }
  listen(el, 'input', update, cleanup)
  listen(el, 'change', update, cleanup)
  listen(el, 'compositionend', update, cleanup)
}

export function visibility(el: HTMLElement | SVGElement, check: {ref: Ref, test: () => boolean}, cleanup: Cleanup) {
  const html = el instanceof HTMLElement
  const style: CSSStyleDeclaration = Reflect.get(html ? HTMLElement.prototype : SVGElement.prototype, 'style', el)
  const hidden = attr(el, 'hidden')
  const display = style.display
  const priority = style.getPropertyPriority('display')
  cleanup(check.ref.subscribe(() => {
    const show = check.test()
    if (html) Element.prototype.toggleAttribute.call(el, 'hidden', !show)
    if (!show) style.setProperty('display', 'none', 'important')
    else if (display === 'none') style.removeProperty('display')
    else style.setProperty('display', display, priority)
  }))
  cleanup(() => {
    if (html) {
      if (hidden === null) Element.prototype.removeAttribute.call(el, 'hidden')
      else Element.prototype.setAttribute.call(el, 'hidden', hidden)
    }
    style.setProperty('display', display, priority)
  })
}

type RemoveItem = (ref: Ref) => void

// Native submit already checks constraints. The same checks can guard
// other HTMLX events such as a preview button or a custom save event.
export function validate(el: Element, event?: Event) {
  if (attr(el, 'x-validate') === null) return true
  const form = el instanceof HTMLFormElement ? el :
    el instanceof HTMLButtonElement || el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement ||
    el instanceof HTMLFieldSetElement || el instanceof HTMLOutputElement
      ? el.form : Element.prototype.closest.call(el, 'form')
  if (!(form instanceof HTMLFormElement)) {
    warn(el, 'x-validate needs an associated form')
    return false
  }
  const submitter = event instanceof SubmitEvent ? event.submitter : el
  return attr(form, 'novalidate') !== null || (submitter && attr(submitter, 'formnovalidate') !== null) ||
    HTMLFormElement.prototype.reportValidity.call(form)
}

function classes(el: Element, source: string, resolve: Resolve, cleanup: Cleanup) {
  const tokens: DOMTokenList = Reflect.get(Element.prototype, 'classList', el)
  const seen = new Set<string>()
  // Keep commas in quoted comparison literals such as status == "A,B".
  let start = 0
  let quoted = false
  for (let i = 0; i <= source.length; i++) {
    if (quoted && source[i] === '\\' && i + 1 < source.length) { i++; continue }
    if (source[i] === '"') quoted = !quoted
    if (i < source.length && (quoted || source[i] !== ',')) continue
    if (quoted) return warn(el, 'Unclosed quote in x-class')
    const rule = source.slice(start, i)
    start = i + 1
    const pair = /^\s*([A-Za-z_-][\w-]*)\s*:\s*(.+)$/s.exec(rule)
    if (!pair || seen.has(pair[1]!)) {
      warn(el, 'Expected unique class names in x-class="name: condition"')
      continue
    }
    const name = pair[1]!
    seen.add(name)
    const check = condition(el, pair[2]!, resolve)
    if (!check) continue
    const original = tokens.contains(name)
    cleanup(check.ref.subscribe(() => tokens.toggle(name, check.test())))
    cleanup(() => tokens.toggle(name, original))
  }
}

export function presentation(el: Element, resolve: Resolve, cleanup: Cleanup) {
  const show = attr(el, 'x-show')
  if (show !== null && (el instanceof HTMLElement || el instanceof SVGElement)) {
    const check = condition(el, show, resolve)
    if (check) visibility(el, check, cleanup)
  }
  const rules = attr(el, 'x-class')
  if (rules !== null) classes(el, rules, resolve, cleanup)
}

export function connect(el: Element, action: Action | undefined, resolve: Resolve,
  cleanup: Cleanup, remove: RemoveItem) {
  const text = attr(el, 'x-text')
  if (text !== null && !Element.prototype.matches.call(el, 'script, style')) {
    const ref = resolve(text)
    const render = ref && display(el, resolve, cleanup)
    if (ref && render) cleanup(ref.subscribe(render))
  } else if (text === null && attr(el, 'x-format') !== null &&
      (attr(el, 'x-calc') === null || attr(el, 'x-as') !== null)) {
    warn(el, 'x-format needs x-text or a displayed x-calc')
  }

  const field = attr(el, 'x-model')
  if (field !== null) {
    const ref = resolve(field)
    if (ref) model(el, ref, cleanup)
  }
  if (!action) return
  const watched = attr(el, 'x-watch')
  if (watched !== null && attr(el, 'x-on') !== null) return warn(el, 'Choose x-watch or x-on for an action')
  const event = attr(el, 'x-on') ?? 'click'
  const custom = customEvent.test(event)
  if (!['click', 'dblclick', 'change', 'input', 'submit'].includes(event) && (!custom || action === 'x-emit')) {
    return warn(el, 'Unsupported event ' + event)
  }
  const target = attr(el, action)!.trim()
  if (action === 'x-emit' && !namePattern.test(target)) return warn(el, 'Invalid event name')
  const ref = action === 'x-emit' ? undefined : resolve(target)
  if (!ref && action !== 'x-emit') return
  const when = attr(el, 'x-when')
  const guard = when !== null ? condition(el, when, resolve) : undefined

  let source: Ref | undefined
  let detail: string[] | undefined
  let literal: Value = null
  const resetName = attr(el, 'x-reset-after')
  const reset = resetName !== null ? resolve(resetName) : undefined
  if (resetName !== null && (!reset || action !== 'x-append')) return warn(el, 'x-reset-after needs an append action and a state name')
  if (action === 'x-set' || action === 'x-append' || action === 'x-emit') {
    const from = attr(el, 'x-from')?.trim()
    const to = attr(el, 'x-to')
    if (from !== undefined && to !== null) return warn(el, 'Supply either x-from or x-to')
    if (custom && (from === '$event' || from?.startsWith('$event.'))) {
      if (!pathPattern.test(from.slice(1))) return warn(el, 'Invalid event payload path')
      detail = from.split('.').slice(1)
    } else if (from !== undefined) {
      source = resolve(from)
      if (!source) return
    } else if (to !== null) literal = initialValue(to)
    else if (action !== 'x-emit') return warn(el, 'Supply either x-from or x-to')
  }

  function run(e?: Event) {
    if (event === 'submit') e?.preventDefault()
    if (when !== null && !guard?.test()) return
    if (!validate(el, e)) return e?.preventDefault()
    const next = detail ? read((e as CustomEvent<Value>).detail, detail) : source ? source.value : literal
    if (action === 'x-emit') {
      if (next !== undefined) Element.prototype.dispatchEvent.call(el,
        new CustomEvent('htmlx:' + target, { bubbles: true, detail: next }))
      return
    }
    if (!ref) return
    if (!ref.writable) return warn(el, action + ' needs an existing writable field')
    const current = ref.value
    switch (action) {
      case 'x-reset':
        ref.reset()
        break
      case 'x-toggle':
        if (typeof current === 'boolean') ref.value = !current
        else warn(el, 'x-toggle requires boolean state')
        break
      case 'x-set':
        if (next !== undefined) ref.value = next
        break
      case 'x-append': {
        if (!Array.isArray(current) || next === undefined) return warn(el, 'x-append requires a list and a value')
        const items = copyList(current)
        items.push(next)
        ref.value = items
        reset?.reset()
        break
      }
      case 'x-remove':
        remove(ref)
        break
      default:
        if (typeof current === 'number') ref.value = current + (action === 'x-increment' ? 1 : -1)
        else warn(el, action + ' requires numeric state')
    }
  }
  if (watched === null) return listen(el, event, run, cleanup)
  // Removing a row writes a new array, including the watched length.
  const destination = action === 'x-remove' && ref && typeof ref.path[ref.path.length - 1] === 'object'
    ? new Ref(ref.state, ref.path.slice(0, -1)) : ref
  watch(el, watched, resolve, cleanup, [destination, reset], () => run(), { guard: guard?.test })
}

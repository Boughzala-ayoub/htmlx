// Keep keyboard users near their last action if its control becomes unavailable.
// The fallback is a named region or row, never another destructive action.
document.addEventListener('focusin', ({ target }) => {
  if (!target.matches('button, input, textarea, select, a[href]')) return
  const row = target.closest('li, article')
  let next = row?.nextElementSibling
  let previous = row?.previousElementSibling
  const region = target.closest('section[tabindex], form[tabindex], main[tabindex]')
  const stepper = target.closest('.stepper')

  function available(el) {
    return el?.isConnected && !el.matches(':disabled') && !el.closest('[hidden]')
  }

  function recover() {
    if (document.activeElement === target && available(target)) {
      // Remote edits can change a focused ticket's neighbors before its removal.
      next = row?.nextElementSibling
      previous = row?.previousElementSibling
      return
    }
    observer.disconnect()
    if (document.activeElement !== document.body && document.activeElement !== target) return
    if (available(target)) return
    const paired = stepper?.querySelector('button:enabled')
    const fallback = [paired, row, next, previous, region].find(el =>
      available(el) && (el === paired || el.hasAttribute('tabindex')))
    fallback?.focus()
  }

  // A removed control does not fire blur in every browser.
  const observer = new MutationObserver(recover)
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] })
  target.addEventListener('blur', () => queueMicrotask(recover), { once: true })
})

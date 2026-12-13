import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import puppeteer from 'puppeteer-core'
import { serve } from '../scripts/serve.mjs'

let server, url, browser, page, errors, warnings

before(async () => {
  if (process.env.HTMLX_SHOTS) await mkdir('responsive-shots', { recursive: true })
  server = serve()
  await once(server, 'listening')
  url = 'http://127.0.0.1:' + server.address().port
  browser = await puppeteer.launch(process.env.CHROME
    ? { executablePath: process.env.CHROME } : { channel: 'chrome' })
})

after(async () => {
  await browser?.close()
  server?.close()
})

beforeEach(async () => {
  page = await browser.newPage()
  errors = []
  warnings = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text())
    if (msg.type() === 'warn') warnings.push(msg.text())
  })
  assert.equal((await page.goto(url + '/counter.html')).status(), 200)
})

afterEach(async () => {
  await page.close()
  assert.deepEqual(errors, [])
  assert.deepEqual(warnings, [])
})

async function fixture(markup) {
  await page.evaluate(html => { document.body.innerHTML = html }, markup)
}

const displays = () => page.$$eval('[x-text]', nodes => nodes.map(el => el.textContent))

test('the demo runs the exact minified download without inline JavaScript', async () => {
  const scripts = await page.$$eval('script', nodes => nodes.map(el => el.src))
  const download = await page.$eval('a[download]', el => el.href)
  assert.deepEqual(scripts, [url + '/dist/htmlx.min.js'])
  assert.equal(download, scripts[0])
  const response = await fetch(download)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), await readFile('dist/htmlx.min.js', 'utf8'))
  await page.focus('[x-increment]')
  await page.keyboard.press('Enter')
  assert.deepEqual(await displays(), ['1', '1'])
  await page.click('[x-reset]')
  assert.deepEqual(await displays(), ['0', '0'])
})

test('the displayed HTML sample works on its own', async () => {
  await fixture(await page.$eval('pre code', node => node.textContent))
  await page.click('[x-decrement]')
  assert.deepEqual(await displays(), ['-1'])
  await page.click('[x-reset]')
  assert.deepEqual(await displays(), ['0'])
})

test('named HTML elements do not hide the runtime or its DOM methods', async () => {
  await page.goto('about:blank')
  await page.setContent(`
    <main id="HTMLX" x-state="n" x-value="4">
      <form x-state="label" x-value="Click">
        <input name="matches"><input name="parentElement">
        <input name="getAttribute"><input name="hasAttribute">
        <input name="querySelectorAll">
        <button type="button" x-text="label" x-increment="n"></button>
      </form>
      <output x-text="n"></output>
    </main>`)
  await page.addScriptTag({ path: 'dist/htmlx.min.js' })
  await page.addScriptTag({ path: 'dist/htmlx.min.js' })
  await page.evaluate(() => document.querySelector('form').setAttribute('x-value', 'New label'))
  await page.click('button')
  assert.deepEqual(await displays(), ['New label', '5'])
})

test('an iframe named HTMLX does not hide the API or disable startup', async () => {
  await page.goto('about:blank')
  await page.setContent(`
    <iframe name="HTMLX" sandbox></iframe>
    <output x-state="n" x-value="5" x-text="n"></output>`)
  await page.addScriptTag({ path: 'dist/htmlx.min.js' })
  assert.deepEqual(await displays(), ['5'])
  assert.equal(await page.evaluate(() => typeof window.HTMLX.get), 'function')
})

// Navigate to a real parser document. Only the test HTML is synthetic. Chrome
// loads the same external bundle as the demo, this time without defer.
async function earlyScript(afterLoad = '') {
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (request.url() !== url + '/early') return request.continue()
    return request.respond({
      contentType: 'text/html',
      body: `<!doctype html><head><link rel="icon" href="data:,">
        <script src="/dist/htmlx.min.js"></script>${afterLoad}</head>
        <body><div x-state="n" x-value="5">
          <span x-text="n">fallback<script></script> text</span>
        </div></body>`,
    })
  })
  await page.goto(url + '/early')
}

test('an early head script waits until the browser finishes parsing x-text', async () => {
  await earlyScript()
  assert.deepEqual(await displays(), ['5'])
})

test('stop cancels pending startup during parsing', async () => {
  await earlyScript('<script>HTMLX.stop()</script>')
  assert.deepEqual(await displays(), ['fallback text'])
  await page.evaluate(() => HTMLX.start())
  assert.deepEqual(await displays(), ['5'])
})

test('parses primitive initializers without executing expressions or injecting markup', async () => {
  const raw = [null, ' 3.5 ', 'false', 'true', 'null', '', 'hello', '"42"', '<b>hi</b>', '1 + 2']
  const values = await page.evaluate(async initializers => {
    const elements = initializers.map(raw => {
      const el = document.createElement('span')
      el.setAttribute('x-state', 'item')
      el.setAttribute('x-text', 'item')
      if (raw !== null) el.setAttribute('x-value', raw)
      return el
    })
    document.body.replaceChildren(...elements)
    await Promise.resolve()
    return elements.map(el => [HTMLX.get(el, 'item'), el.textContent, el.childElementCount])
  }, raw)
  const expected = [0, 3.5, false, true, null, '', 'hello', '42', '<b>hi</b>', '1 + 2']
  assert.deepEqual(values, expected.map(v => [v, String(v ?? ''), 0]))
})

test('inherits outer names, shadows locally and keeps siblings independent', async () => {
  await fixture(`
    <section x-state="n" x-value="8">
      <span x-text="n"></span>
      <div x-state="title" x-value="Level">
        <button id="outer" x-decrement="n" x-text="title"></button>
        <div x-state="n" x-value="2">
          <button id="inner" x-increment="n" x-text="n"></button>
          <button x-reset="n">Reset</button>
        </div>
      </div>
    </section>
    <div x-state="n" x-text="n"></div>`)
  await page.click('#outer')
  await page.click('#inner')
  assert.deepEqual(await displays(), ['7', 'Level', '3', '0'])
  await page.click('[x-reset]')
  assert.deepEqual(await displays(), ['7', 'Level', '2', '0'])
})

test('updates only subscribers and rejects invalid API writes', async () => {
  await fixture('<span x-state="a" x-text="a"></span><span x-state="b" x-text="b"></span>')
  const result = await page.evaluate(() => {
    const [a, b] = document.querySelectorAll('span')
    const original = b.firstChild
    HTMLX.set(a, 'a', 'new')
    const changed = a.firstChild
    HTMLX.set(a, 'a', 'new')
    const invalid = []
    const circular = {}
    circular.self = circular
    for (const value of [NaN, Infinity, circular, [undefined], undefined]) {
      try { HTMLX.set(a, 'a', value) } catch (error) { invalid.push(error.name) }
    }
    try { HTMLX.set(b, 'a', 1) } catch (error) { invalid.push(error.name) }
    return [a.textContent, a.firstChild === changed, b.firstChild === original, invalid]
  })
  assert.deepEqual(result, ['new', true, true, [...Array(5).fill('TypeError'), 'ReferenceError']])
})

test('moves, removes and reattaches bindings without leaking clicks or subscriptions', async () => {
  await fixture(`
    <section x-state="n" x-value="1"><button x-increment="n" x-text="n"></button></section>
    <section x-state="n" x-value="5"></section>`)
  const result = await page.evaluate(async () => {
    const [a, b] = document.querySelectorAll('section')
    const button = a.firstChild
    b.append(button)
    await Promise.resolve()
    button.click()
    const moved = [HTMLX.get(a, 'n'), HTMLX.get(b, 'n'), button.textContent]
    button.remove()
    await Promise.resolve()
    HTMLX.set(b, 'n', 8)
    button.click()
    const detached = [HTMLX.get(b, 'n'), button.textContent]
    a.append(button)
    await Promise.resolve()
    button.click()
    return [moved, detached, button.textContent]
  })
  assert.deepEqual(result, [[1, 6, '6'], [8, '6'], '2'])
})

test('removing and immediately clearing a wrapper releases all descendant bindings', async () => {
  await fixture(`
    <section x-state="count">
      <aside><div x-state="local">
        <span x-text="count"></span>
        <button x-increment="count"></button>
      </div></aside>
    </section>`)
  const result = await page.evaluate(async () => {
    const app = document.querySelector('section')
    const wrapper = app.querySelector('aside')
    const child = wrapper.querySelector('div')
    const out = child.querySelector('span')
    const button = child.querySelector('button')
    HTMLX.set(child, 'local', 7)
    wrapper.remove()
    wrapper.replaceChildren()
    await Promise.resolve()
    HTMLX.set(app, 'count', 1)
    button.click()
    const detached = [out.textContent, HTMLX.get(app, 'count'), HTMLX.get(child, 'local') === undefined]
    app.append(child)
    await Promise.resolve()
    return [detached, out.textContent, HTMLX.get(child, 'local')]
  })
  assert.deepEqual(result, [['0', 1, true], '1', 0])
})

test('rebinds edited attributes and preserves a moved scope', async () => {
  await fixture('<div x-state="item" x-value="1"><button x-text="item" x-increment="item"></button></div>')
  const result = await page.evaluate(async () => {
    const div = document.querySelector('div')
    const button = div.firstChild
    button.click()
    document.body.append(div)
    button.removeAttribute('x-increment')
    button.setAttribute('x-decrement', 'item')
    await Promise.resolve()
    const moved = button.textContent
    button.click()
    const edited = button.textContent
    div.setAttribute('x-value', '42')
    await Promise.resolve()
    button.removeAttribute('x-text')
    await Promise.resolve()
    button.click()
    return [moved, edited, button.textContent, HTMLX.get(button, 'item')]
  })
  assert.deepEqual(result, ['2', '1', '42', 41])
})

test('invalid directives report warnings and leave valid scopes interactive', async () => {
  await fixture(`
    <section x-state="n" x-value="text">
      <span x-text="n()"></span>
      <span x-text="absent"></span>
      <button id="both" x-increment="n" x-decrement="n"></button>
      <button id="string" x-increment="n"></button>
      <span x-text="n"></span>
    </section>
    <button id="ok" x-state="count" x-increment="count" x-text="count"></button>`)
  await page.evaluate(() => document.querySelectorAll('button').forEach(b => b.click()))
  assert.deepEqual(await displays(), ['', '', 'text', '1'])
  assert.equal(warnings.length, 4)
  assert.ok(warnings.every(msg => msg.startsWith('[HTMLX]')))
  warnings.length = 0
})

test('stop removes bindings and repeated start installs a single listener', async () => {
  const values = await page.evaluate(() => {
    const button = document.querySelector('[x-increment]')
    const output = document.querySelector('output')
    button.click()
    HTMLX.stop()
    button.click()
    const stopped = [output.textContent, HTMLX.get(button, 'count') === undefined]
    HTMLX.start()
    HTMLX.start()
    const restarted = output.textContent
    button.click()
    return [stopped, restarted, output.textContent]
  })
  assert.deepEqual(values, [['1', true], '0', '1'])
})

test('x-model syncs text, textarea, number, checkbox, radio and select controls', async () => {
  await fixture(`
    <section x-state="user" x-value='{"name":"Aya","age":3,"ready":false,"size":"M"}'>
      <input id="name" x-model="user.name"><textarea x-model="user.name"></textarea>
      <input type="number" x-model="user.age">
      <input type="checkbox" x-model="user.ready">
      <input type="radio" name="size" value="M" x-model="user.size">
      <input type="radio" name="size" value="L" x-model="user.size">
      <select x-model="user.size"><option>M</option><option>L</option></select>
      <span x-text="user.name"></span>
    </section>`)
  await page.type('#name', 'b')
  assert.deepEqual(await displays(), ['Ayab'])
  assert.equal(await page.$eval('textarea', el => el.value), 'Ayab')
  await page.click('[type=checkbox]')
  await page.click('[value=L]')
  assert.equal(await page.$eval('select', el => el.value), 'L')
  await page.select('select', 'M')
  assert.equal(await page.$eval('[value=M]', el => el.checked), true)
  const result = await page.evaluate(() => {
    const el = document.querySelector('[type=number]')
    el.value = ''
    el.dispatchEvent(new Event('input'))
    const empty = HTMLX.get(el, 'user.age')
    el.value = '2.5'
    el.dispatchEvent(new Event('input'))
    HTMLX.set(el, 'user.name', 'Ali')
    return [empty, HTMLX.get(el, 'user'), document.querySelector('#name').value]
  })
  assert.deepEqual(result, [null, { name: 'Ali', age: 2.5, ready: true, size: 'M' }, 'Ali'])
})

test('x-model handles multiselect, dynamic options and unfinished IME input', async () => {
  await fixture(`
    <div x-state="opts" x-value='["Red","Blue","Green"]'>
      <select multiple x-state="colors" x-value='["Blue"]' x-model="colors">
        <option x-for="color in opts" x-text="color"></option>
      </select>
      <input x-state="s" x-value="" x-model="s">
    </div>`)
  assert.equal(await page.$eval('select', el => el.value), 'Blue')
  await page.select('select', 'Red', 'Green')
  assert.deepEqual(await page.$eval('select', el => HTMLX.get(el, 'colors')), ['Red', 'Green'])
  const result = await page.$eval('input', el => {
    el.value = '京'
    el.dispatchEvent(new InputEvent('input', { isComposing: true }))
    const before = HTMLX.get(el, 's')
    el.dispatchEvent(new CompositionEvent('compositionend'))
    return [before, HTMLX.get(el, 's')]
  })
  assert.deepEqual(result, ['', '京'])
})

test('x-if remounts fresh state while x-show keeps the same element and draft', async () => {
  await fixture(`
    <div x-state="open" x-value="true">
      <button x-toggle="open">Toggle</button>
      <input id="preserve" x-show="open">
      <section x-if="open"><button id="fresh" x-state="n" x-text="n" x-increment="n"></button></section>
      <template x-if="!open"><p>Closed</p></template>
    </div>`)
  await page.type('#preserve', 'draft')
  await page.click('#fresh')
  const previous = await page.$('#fresh')
  await page.click('[x-toggle]')
  assert.equal(await page.$eval('p', el => el.textContent), 'Closed')
  assert.equal(await page.$('#fresh'), null)
  assert.equal(await previous.evaluate(el => HTMLX.get(el, 'n') === undefined), true)
  assert.equal(await page.$eval('#preserve', el => el.hidden && !el.getClientRects().length), true)
  await page.click('[x-toggle]')
  assert.equal(await page.$('p'), null)
  assert.equal(await page.$eval('#fresh', el => el.textContent), '0')
  assert.equal(await page.$eval('#preserve', el => !el.hidden && el.value), 'draft')
})

test('guards actions and handles explicit events and literal assignment', async () => {
  await fixture(`
    <div x-state="n" x-value="1">
      <button x-when="n > 0" x-decrement="n">Minus</button>
      <button x-on="dblclick" x-when="n == 0" x-set="n" x-to="3">Set</button>
      <label x-show="n >= 2">High</label>
      <output x-text="n"></output>
    </div>`)
  await page.click('[x-decrement]')
  await page.click('[x-decrement]')
  await page.click('[x-set]')
  assert.deepEqual(await displays(), ['0'])
  await page.click('[x-set]', { count: 2 })
  assert.deepEqual(await displays(), ['3'])
  assert.equal(await page.$eval('label', el => el.hidden), false)
})

test('keyed rows retain identity, selection and local state when edited, reordered and removed', async () => {
  await fixture(`
    <ul x-state="items" x-value='[{"id":1,"title":"Left"},{"id":2,"title":"Right"}]'>
      <li x-for="item in items" x-key="item.id">
        <input x-model="item.title">
        <span x-text="item.title"></span>
        <button x-state="n" x-increment="n" x-text="n"></button>
        <button x-remove="item">Remove</button>
      </li>
    </ul>`)
  const result = await page.evaluate(() => {
    const ul = document.querySelector('ul')
    const [first, second] = ul.querySelectorAll('li')
    const input = second.querySelector('input')
    second.querySelector('button').click()
    input.focus()
    input.setSelectionRange(2, 4)
    HTMLX.set(ul, 'items', [...HTMLX.get(ul, 'items')].reverse())
    const retained = [ul.firstElementChild === second, document.activeElement === input,
      input.selectionStart, input.selectionEnd, second.querySelector('button').textContent]
    input.value = 'Edited'
    input.dispatchEvent(new Event('input'))
    const edited = HTMLX.get(ul, 'items')
    first.querySelector('[x-remove]').click()
    return [retained, edited, HTMLX.get(ul, 'items'), second.querySelector('span').textContent]
  })
  assert.deepEqual(result, [[true, true, 2, 4, '1'],
    [{ id: 2, title: 'Edited' }, { id: 1, title: 'Left' }], [{ id: 2, title: 'Edited' }], 'Edited'])
})

test('nested lists and conditionals use the correct item and release detached actions', async () => {
  await fixture(`
    <div x-state="groups" x-value='[{"id":"a","list":[1,2]},{"id":"b","list":[3]}]'>
      <template x-for="group in groups" x-key="group.id">
        <section>
          <div x-if="group.list.length">
            <button x-for="n in group.list" x-text="n" x-increment="n"></button>
          </div>
        </section>
      </template>
      <output x-text="groups.length"></output>
    </div>`)
  assert.deepEqual(await displays(), ['1', '2', '3', '2'])
  const before = await page.$('button')
  await before.click()
  assert.deepEqual(await displays(), ['2', '2', '3', '2'])
  await page.evaluate(() => {
    const root = document.querySelector('div')
    const data = HTMLX.get(root, 'groups')
    HTMLX.set(root, 'groups', [data[1], { id: 'a', list: [] }])
  })
  await before.evaluate(button => button.click())
  assert.deepEqual(await displays(), ['3', '2'])
  await page.evaluate(() => { HTMLX.stop(); HTMLX.start() })
  assert.deepEqual(await displays(), ['1', '2', '3', '2'])
})

test('submit appends snapshots, resets the draft and renders user markup as text', async () => {
  await fixture(`
    <main x-state="items" x-value="[]">
      <form x-state="draft" x-value='{"name":""}' x-append="items" x-from="draft"
            x-when="draft.name" x-on="submit" x-reset-after="draft">
        <input x-model="draft.name"><button>Add</button>
      </form>
      <p x-if="!items.length">Empty</p>
      <div x-for="item in items"><span x-text="item.name"></span></div>
      <button x-reset="items">Reset</button>
    </main>`)
  await page.click('form button')
  assert.equal(await page.$eval('p', el => el.textContent), 'Empty')
  await page.type('input', '<b>Title</b>')
  await page.keyboard.press('Enter')
  assert.deepEqual(await displays(), ['<b>Title</b>'])
  assert.equal(await page.$('b'), null)
  assert.equal(await page.$('p'), null)
  assert.equal(await page.$eval('input', el => el.value), '')
  await page.click('[x-reset]')
  assert.deepEqual(await displays(), [])
  assert.equal(await page.$eval('p', el => el.textContent), 'Empty')
})

test('invalid conditions fail closed, duplicate keys recover and data stays immutable', async () => {
  await fixture(`
    <section x-state="rows" x-value='[{"id":1},{"id":1}]'>
      <div x-for="r in rows" x-key="r.id" x-text="r.id"></div>
      <button x-when="rows.pop()" x-reset="rows">Bad</button>
    </section>`)
  assert.deepEqual(await displays(), [])
  const frozen = await page.$eval('section', el => {
    const rows = [{ id: 3 }]
    HTMLX.set(el, 'rows', rows)
    rows[0].id = 42
    const data = HTMLX.get(el, 'rows')
    return Object.isFrozen(data) && Object.isFrozen(data[0])
  })
  assert.ok(frozen)
  await page.click('button')
  assert.deepEqual(await displays(), ['3'])
  assert.equal(warnings.length, 2)
  warnings.length = 0
})

test('the three displayed packing examples work together with an empty list', async () => {
  await page.goto(url)
  const html = await page.$$eval('pre code', blocks => blocks.map(block => block.textContent).join(''))
  await fixture('<section x-state="items" x-value="[]">' + html + '</section>')
  assert.equal(await page.$eval('p', el => el.textContent.trim()), 'Your list is empty.')
  await page.type('form input', 'Hat')
  await page.keyboard.press('Enter')
  await page.click('input[type=checkbox]')
  assert.deepEqual(await page.$eval('li', el => HTMLX.get(el, 'items')), [{ name: 'Hat', packed: true }])
  await page.click('[x-remove]')
  assert.equal(await page.$('li'), null)
})

test('packing list fits with all examples, long items, checked rows and the empty state', async () => {
  await page.goto(url)
  assert.deepEqual(await page.$$eval('script', nodes => nodes.map(el => el.src)), [url + '/dist/htmlx.min.js'])
  const check = async (width, state) => {
    const dimensions = await page.evaluate(() => {
      const root = document.documentElement
      const visible = [...document.querySelectorAll('a, button, input, pre, li, .live, .empty')]
        .filter(el => el.getClientRects().length)
      const offscreen = visible.filter(el => {
        const rect = el.getBoundingClientRect()
        return rect.left < 0 || rect.right > root.clientWidth || rect.width <= 0
      })
      return [root.clientWidth, root.scrollWidth <= root.clientWidth, offscreen.map(el => el.outerHTML)]
    })
    assert.deepEqual(dimensions, [width, true, []], state + ' at ' + width)
    if (process.env.HTMLX_SHOTS && ['form', 'empty'].includes(state)) {
      await page.screenshot({ path: 'responsive-shots/' + state + '-' + width + '.png', fullPage: true })
    }
  }
  for (const width of [320, 375, 449, 513, 768, 865, 1024, 1280]) {
    await page.setViewport({ width, height: 850 })
    await page.click('[value=rows]')
    await check(width, 'rows')
    await page.click('[value=form]')
    assert.equal(await page.$eval('pre:not([hidden])', el => el.dataset.example), 'form')
    await check(width, 'form')
    await page.focus('form input')
    await page.keyboard.sendCharacter('W'.repeat(80))
    await page.click('form button')
    assert.equal(await page.$eval('.live strong', el => el.textContent), '4')
    assert.equal(await page.$eval('form input', el => el.value), '')
    await page.click('li:nth-of-type(4) input')
    assert.ok(await page.$eval('li:nth-of-type(4)', el => HTMLX.get(el, 'item.packed')))
    await check(width, 'checked')
    await page.click('[value=empty]')
    for (let i = 0; i < 4; i++) await page.click('[x-remove]')
    assert.equal(await page.$eval('pre:not([hidden])', el => el.dataset.example), 'empty')
    assert.equal(await page.$eval('.empty', el => el.textContent), 'Your list is empty.')
    assert.equal(await page.$eval('.total', el => el.hidden), true)
    await check(width, 'empty')
    await page.click('[x-reset]')
    assert.equal(await page.$eval('.live strong', el => el.textContent), '3')
    assert.equal(await page.$('.empty'), null)
  }
  await Promise.all([page.waitForNavigation(), page.click('.other')])
  assert.equal(page.url(), url + '/counter.html')
  await Promise.all([page.waitForNavigation(), page.click('.other')])
  assert.equal(page.url(), url + '/index.html')
})

test('invalid writes cannot edit list length, missing keys or inherited properties', async () => {
  await fixture(`
    <div x-state="data" x-value='{"items":[1],"user":{}}'>
      <button x-increment="data.items.length"></button>
      <button x-set="data.user.missing" x-to="bad"></button>
      <button x-set="data.user.constructor" x-to="bad"></button>
      <input x-model="data.items.length">
    </div>`)
  const result = await page.evaluate(() => {
    document.querySelectorAll('button').forEach(btn => btn.click())
    const field = document.querySelector('input')
    field.value = '8'
    field.dispatchEvent(new Event('input'))
    return [HTMLX.get(field, 'data'), field.value]
  })
  assert.deepEqual(result, [{ items: [1], user: {} }, '1'])
  assert.equal(warnings.length, 4)
  warnings.length = 0
})

test('batched attribute removal retires old bindings even when the parent changes', async () => {
  await fixture('<div x-state="n"><button x-increment="n"></button></div>')
  const result = await page.evaluate(async () => {
    const parent = document.querySelector('div')
    const button = parent.firstChild
    parent.setAttribute('x-show', 'n == 0')
    button.removeAttribute('x-increment')
    await Promise.resolve()
    button.click()
    return HTMLX.get(parent, 'n')
  })
  assert.equal(result, 0)
})

test('updating state after removing a template in the same task leaves siblings active', async () => {
  await fixture(`
    <div x-state="items" x-value="[]">
      <template x-for="item in items"><span x-text="item"></span></template>
      <output x-text="items.length"></output>
    </div>`)
  await page.evaluate(() => {
    document.querySelector('template').remove()
    HTMLX.set(document.querySelector('div'), 'items', [1, 2])
  })
  assert.deepEqual(await displays(), ['2'])
})

test('rows removed by other code rebind on the next list update', async () => {
  await fixture('<section x-state="list" x-value="[1,2]"><button x-for="n in list" x-increment="n" x-text="n"></button></section>')
  const result = await page.evaluate(async () => {
    const scope = document.querySelector('section')
    const removed = scope.querySelector('button')
    removed.remove()
    await Promise.resolve()
    const released = HTMLX.get(removed, 'n') === undefined
    HTMLX.set(scope, 'list', [10, 20])
    const button = scope.querySelector('button')
    button.click()
    return [released, button.textContent, HTMLX.get(scope, 'list')]
  })
  assert.deepEqual(result, [true, '11', [11, 20]])
})

test('review: select, radio and multiple choices preserve state types through edits', async () => {
  await fixture(`
    <main x-state="data" x-value='{"tier":1,"active":true,"ids":[1,2],"flag":false,"code":"1"}'>
      <select id="tier" x-model="data.tier"><option>1</option><option>2</option></select>
      <p x-show="data.tier > 1">Pro</p>
      <select id="active" x-model="data.active"><option>true</option><option>false</option></select>
      <button x-toggle="data.active">Toggle</button>
      <select id="ids" x-model="data.ids" multiple><option>1</option><option>2</option><option>3</option></select>
      <input type="radio" name="flag" value="false" x-model="data.flag">
      <input type="radio" name="flag" value="true" x-model="data.flag">
      <select id="code" x-model="data.code"><option>1</option><option>2</option></select>
    </main>`)
  await page.select('#tier', '2')
  await page.select('#active', 'false')
  await page.select('#ids')
  await page.select('#ids', '1', '3')
  await page.click('input[value=true]')
  await page.select('#code', '2')
  const data = () => page.$eval('main', el => HTMLX.get(el, 'data'))
  assert.deepEqual(await data(), { tier: 2, active: false, ids: [1, 3], flag: true, code: '2' })
  assert.equal(await page.$eval('p', el => el.hidden), false)
  await page.click('button')
  await page.select('#tier', '1')
  assert.equal((await data()).active, true)
  assert.equal((await data()).tier, 1)
})

test('review: deleting an unkeyed item preserves the surviving node, draft and reset value', async () => {
  await fixture(`
    <main x-state="todos" x-value='[{"title":"Milk"},{"title":"Dog"}]'>
      <div x-for="todo in todos" x-state="open" x-value="false">
        <input x-model="todo.title">
        <button x-toggle="open"></button>
        <button x-reset="todo.title"></button>
        <button x-remove="todo"></button>
      </div>
      <em x-for="task in todos" x-text="task.title"></em>
    </main>`)
  const result = await page.evaluate(() => {
    const [first, survivor] = document.querySelectorAll('div')
    const secondView = document.querySelectorAll('em')[1]
    first.querySelector('[x-toggle]').click()
    HTMLX.set(survivor, 'todo.title', 'Dog walk')
    first.querySelector('[x-remove]').click()
    const row = document.querySelector('div')
    const before = [row === survivor, HTMLX.get(row, 'open'), row.querySelector('input').value,
      secondView === document.querySelector('em')]
    row.querySelector('[x-reset]').click()
    return [before, row.querySelector('input').value, HTMLX.get(row, 'todos')]
  })
  assert.deepEqual(result, [[true, false, 'Dog walk', true], 'Dog', [{ title: 'Dog' }]])
})

test('review: duplicate unkeyed values in a nested array retain distinct row identities', async () => {
  await fixture(`
    <main x-state="data" x-value='{"list":["A","A","A"]}'>
      <div x-for="name in data.list" x-state="count">
        <button x-increment="count" x-text="count">0</button>
        <button x-remove="name">Delete</button>
      </div>
      <button x-append="data.list" x-to="A">Add</button>
    </main>`)
  const result = await page.evaluate(() => {
    const [a, b, c] = document.querySelectorAll('div')
    c.querySelector('button').click()
    b.querySelector('[x-remove]').click()
    document.querySelector('[x-append]').click()
    const rows = document.querySelectorAll('div')
    return [rows[0] === a, rows[1] === c, !b.isConnected, HTMLX.get(rows[1], 'count'), HTMLX.get(rows[2], 'count')]
  })
  assert.deepEqual(result, [true, true, true, 1, 0])
})

test('review: named controls cannot shadow x-show or abort subsequent bindings', async () => {
  await fixture(`
    <div x-state="open" x-value="false">
      <form x-show="open"><input name="style"><input name="hidden"></form>
      <button x-toggle="open">Show</button>
    </div>
    <button x-state="n" x-increment="n" x-text="n">fallback</button>`)
  const hidden = () => page.$eval('form', el => getComputedStyle(el).display === 'none')
  assert.ok(await hidden())
  await page.click('[x-toggle]')
  assert.ok(!await hidden())
  await page.click('[x-increment]')
  assert.deepEqual(await displays(), ['1'])
})

test('review: form controls cannot shadow conditional insertion or keyed moves', async () => {
  await fixture(`
    <form x-state="list" x-value="[1,2]">
      <input name="insertBefore"><input name="moveBefore">
      <p x-if="list.length">List</p>
      <span x-for="n in list" x-key="n" x-text="n"></span>
    </form>`)
  assert.deepEqual(await displays(), ['1','2'])
  await page.$eval('form', form => HTMLX.set(form, 'list', [2,1]))
  assert.deepEqual(await displays(), ['2','1'])
  assert.equal(await page.$eval('p', el => el.textContent), 'List')
})

test('review: x-show reveals initially hidden HTML and toggles SVG, then restores both', async () => {
  await page.goto('about:blank')
  await page.setContent(`
    <section x-state="open" x-value="false">
      <div hidden style="display: none !important" x-show="open">Panel</div>
      <svg x-show="open" width="16" height="16"><circle r="6"></circle></svg>
      <button x-toggle="open">Toggle</button>
    </section>`)
  await page.addScriptTag({ path: 'dist/htmlx.min.js' })
  const visible = () => page.$$eval('[x-show]', nodes => nodes.map(node => getComputedStyle(node).display !== 'none'))
  const before = await visible()
  await page.click('button')
  assert.deepEqual([before, await visible()], [[false, false], [true, true]])
  await page.evaluate(() => HTMLX.stop())
  assert.deepEqual(await visible(), [false, true])
  assert.equal(await page.$eval('div', el => el.hidden && el.style.getPropertyPriority('display')), 'important')
})

test('a fresh array resets unkeyed row defaults without changing keyed reconciliation', async () => {
  await fixture(`
    <div x-state="items" x-value='[{"id":1,"title":"Before"}]'>
      <p x-for="item in items"><button x-reset="item.title" x-text="item.title"></button></p>
      <form x-for="item in items" x-key="item.id">
        <input name="parentNode"><input name="nextSibling">
        <span x-text="item.title"></span>
      </form>
    </div>`)
  const result = await page.evaluate(() => {
    const root = document.querySelector('div')
    const row = document.querySelector('p')
    const form = document.querySelector('form')
    const items = [{ id: 1, title: 'After' }, { id: 2, title: 'New' }]
    HTMLX.set(root, 'items', items)
    const button = document.querySelector('button')
    HTMLX.set(button, 'item.title', 'Edited')
    button.click()
    const value = button.textContent
    HTMLX.set(root, 'items', items.reverse())
    return [!row.isConnected, value, document.querySelectorAll('form')[1] === form]
  })
  assert.deepEqual(result, [true, 'After', true])
})

test('the README counter starts at one and a copied section has its own state', async () => {
  const readme = await readFile('README.md','utf8')
  const [, sample] = readme.match(/```html\r?\n([\s\S]*?)```/)
  const section = sample.match(/<section[\s\S]*?<\/section>/)[0]
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (request.url() === url + '/dist/cups.html') {
      void request.respond({ contentType: 'text/html', body: sample.replace(section,section + section) })
    } else void request.continue()
  })
  // Serve the example beside the built file exactly as the README describes.
  await page.goto(url + '/dist/cups.html')
  await page.click('button')
  await page.click('button')
  assert.deepEqual(await displays(),['3','1'])
})

test('documented HTML samples run with only the standalone script', async () => {
  const manual = await readFile('GUIDE.md', 'utf8')
  const [example, guest, tasks] = Array.from(manual.matchAll(/```html\r?\n([\s\S]*?)```/g), match => match[1])
  await page.goto('about:blank')
  await page.setContent(example.replace('<script src="htmlx.min.js" defer></script>', ''))
  await page.addScriptTag({ path: 'dist/htmlx.min.js' })
  await page.type('input', 'Charger')
  await page.keyboard.press('Enter')
  assert.equal(await page.$eval('li span', el => el.textContent), 'Charger')
  await page.click('[x-reset]')
  assert.equal(await page.$eval('p', el => el.textContent), 'Your list is empty.')
  await fixture(guest)
  await page.click('input[type=checkbox]')
  assert.equal(await page.$eval('p', el => !el.hidden && el.textContent), 'Welcome, Aya!')
  await fixture(tasks)
  await page.click('input')
  assert.equal(await page.$eval('li', el => HTMLX.get(el, 'task.done')), true)
  await page.click('[x-remove]')
  assert.equal(await page.$('li'), null)
})

test('all demo controls and both values fit desktop and phone layouts', async () => {
  for (const width of [320, 375, 449, 768, 865, 1024, 1280]) {
    await page.setViewport({ width, height: 850 })
    for (const [action, value] of [['decrement', '-1'], ['reset', '0'], ['increment', '1'], ['reset', '0']]) {
      await page.click('[x-' + action + ']')
      assert.deepEqual(await displays(), [value, value])
      const fits = await page.evaluate(() => {
        const root = document.documentElement
        return root.scrollWidth <= root.clientWidth &&
          [...document.querySelectorAll('a, button, pre, [x-text]')].every(el => {
            const rect = el.getBoundingClientRect()
            return rect.width > 0 && rect.left >= 0 && rect.right <= root.clientWidth
          })
      })
      assert.ok(fits, width + 'px after ' + action)
    }
  }
})

test('v0.6: only the edited row renders across keyed, unkeyed and nested views', async () => {
  await fixture(`<main x-state="app" x-value='{"groups":[],"other":0}'>
    <div x-for="group in app.groups" x-key="group.id">
      <p x-for="item in group.items" x-key="item.id"><input x-model="item.name"><b x-text="item.name"></b></p>
    </div>
    <section x-for="g in app.groups"><em x-for="it in g.items" x-text="it.name"></em></section>
    <output x-text="app.groups"></output>
  </main>`)
  const result = await page.evaluate(() => {
    const host = document.querySelector('main')
    const groups = [1,2].map(id => ({ id, items: [1,2].map(n => ({ id: n, name: id + '/' + n })) }))
    HTMLX.set(host, 'app.groups', groups)
    const old = HTMLX.get(host, 'app')
    const field = document.querySelectorAll('input')[2]
    const other = document.querySelector('p')
    const observer = new MutationObserver(() => {})
    observer.observe(host, { childList: true, subtree: true })
    HTMLX.set(field, 'item.name', 'changed')
    const mutations = observer.takeRecords().map(r => r.target.tagName).sort()
    HTMLX.set(host, 'app.other', 1)
    const unrelated = observer.takeRecords().length
    observer.disconnect()
    const next = HTMLX.get(host, 'app')
    const frozen = [next, next.groups, next.groups[1], next.groups[1].items, next.groups[1].items[0]].every(Object.isFrozen)
    const same = old.groups[0] === next.groups[0] && old.groups[1].items[1] === next.groups[1].items[1]
    const mirror = document.querySelectorAll('em')[2]
    HTMLX.set(mirror, 'it.name', 'mirror')
    const fieldRead = field.value
    HTMLX.set(field, 'item.id', 3)
    return { mutations, unrelated, frozen, same, fieldRead, previous: old.groups[1].items[0].name,
      replaced: !field.isConnected, other: other === document.querySelector('p'),
      mirror: document.querySelectorAll('em')[2] === mirror,
      label: JSON.parse(document.querySelector('output').textContent)[1].items[0].name }
  })
  assert.deepEqual(result, { mutations: ['B','EM','OUTPUT'], unrelated: 0, frozen: true, same: true,
    fieldRead: 'mirror', previous: '2/1', replaced: true, other: true, mirror: true, label: 'mirror' })
})

test('v0.6: row edits keep detached siblings recoverable and do not reuse disposed listeners', async () => {
  await fixture(`<main x-state="nums" x-value="[1,2,3]">
    <button x-for="n in nums" x-increment="n" x-text="n"></button>
  </main>`)
  const result = await page.evaluate(async () => {
    const [first, second] = document.querySelectorAll('button')
    first.remove()
    await Promise.resolve()
    first.click()
    second.click()
    document.querySelector('button').click()
    return [document.querySelectorAll('button').length, HTMLX.get(second, 'nums')]
  })
  assert.deepEqual(result, [3, [2,3,3]])
})

test('v0.6: list replacement, key edits and reordering match a plain array through repeated updates', async () => {
  await fixture(`<main x-state="rows" x-value="[]">
    <p x-for="row in rows" x-key="row.id"><button x-increment="row.n" x-text="row.n"></button></p>
    <i x-for="r in rows" x-text="r.n"></i>
  </main>`)
  const mismatch = await page.evaluate(() => {
    const host = document.querySelector('main')
    let rows = Array.from({ length: 12 }, (_, id) => ({ id, n: id }))
    const apply = () => HTMLX.set(host, 'rows', rows)
    apply()
    for (let i = 0; i < 160; i++) {
      const k = (i * 7) % rows.length
      const button = document.querySelectorAll('button')[k]
      if (i % 11 === 0) { rows.reverse(); apply() }
      else if (i % 9 === 0) { rows[k].id = i + 100; HTMLX.set(button, 'row.id', i + 100) }
      else if (i % 5 === 0) { rows.push(rows.shift()); apply() }
      else { rows[k].n++; button.click() }
      const expected = rows.map(r => String(r.n)).join(',')
      for (const selector of ['button','i']) {
        const rendered = [...host.querySelectorAll(selector)].map(el => el.textContent).join(',')
        if (rendered !== expected) return { i, expected, rendered }
      }
    }
    return null
  })
  assert.equal(mismatch, null)
})

test('v0.6: validation checks an associated form for actions and respects explicit opt-outs', async () => {
  await fixture(`<main x-state="n">
    <form id="input"><input type="email" required name="reportValidity"></form>
    <button type="button" form="input" x-increment="n" x-text="n" x-validate></button>
  </main>`)
  const values = await page.evaluate(() => {
    const form = document.querySelector('form')
    const field = document.querySelector('input')
    const button = document.querySelector('button')
    function tryClick() { button.click(); return button.textContent }
    const values = [tryClick(), document.activeElement === field]
    field.value = 'bad'
    values.push(tryClick())
    field.value = 'me@example.org'
    values.push(tryClick())
    field.value = ''
    form.noValidate = true
    values.push(tryClick())
    form.noValidate = false
    button.formNoValidate = true
    values.push(tryClick())
    return values
  })
  assert.deepEqual(values, ['0',true,'0','1','2','3'])
})

test('v0.6: the form validation guide uses native feedback and submits with Enter', async () => {
  const manual = await readFile('GUIDE.md', 'utf8')
  const [, sample] = manual.match(/## Form validation[\s\S]*?```html\r?\n([\s\S]*?)```/)
  await fixture(sample)
  await page.type('input','alice')
  await page.click('[x-validate]')
  assert.deepEqual(await displays(), ['', ''])
  assert.equal(await page.evaluate(() => document.activeElement.type), 'email')
  await page.type('input','@example.org')
  await page.click('[x-validate]')
  assert.deepEqual(await displays(), ['alice@example.org',''])
  await page.focus('input')
  await page.keyboard.press('Enter')
  assert.deepEqual(await displays(), ['alice@example.org','alice@example.org'])
})

const watchedRows = `<main x-state="items" x-value='[{"id":1,"name":"A"},{"id":2,"name":"B"},{"id":3,"name":"C"}]'>
  <change-hook x-text="items"></change-hook>
  <ul><li x-for="item in items" x-key="item.id"><b x-text="item.id"></b>:<span x-text="item.name"></span></li></ul>
  <ol><li x-for="item in items" x-key="item.id"><b x-text="item.id"></b>:<span x-text="item.name"></span></li></ol>
</main>`

async function watchList() {
  await page.evaluate(() => customElements.define('change-hook', class extends HTMLElement {
    set textContent(value) {
      super.textContent = value
      const action = window.changeOnce
      window.changeOnce = null
      action?.()
    }
  }))
  await fixture(watchedRows)
}

test('reentry: a nested field write cannot hide an earlier reorder from either list', async () => {
  await watchList()
  const result = await page.evaluate(() => {
    const main = document.querySelector('main')
    const [a,b,c] = HTMLX.get(main,'items')
    const old = [...document.querySelectorAll('li')]
    window.changeOnce = () => HTMLX.set(old[0], 'item.name', 'A!')
    HTMLX.set(main, 'items', [a,c,b])
    const order = [...document.querySelectorAll('li')].map(el => old.indexOf(el))
    HTMLX.set(document.querySelectorAll('ul li')[1], 'item.name', 'Edited')
    return [order, [...document.querySelectorAll('li')].map(el => el.textContent),
      HTMLX.get(main, 'items').map(it => it.name)]
  })
  assert.deepEqual(result, [[0,2,1,3,5,4], ['1:A!','3:Edited','2:B','1:A!','3:Edited','2:B'], ['A!','Edited','B']])
})

test('reentry: an intervening non-key edit cannot mask a duplicate key', async () => {
  await watchList()
  const count = await page.evaluate(() => {
    const [first,second] = document.querySelectorAll('li')
    window.changeOnce = () => HTMLX.set(first, 'item.name', 'Changed')
    HTMLX.set(second, 'item.id', 1)
    return document.querySelectorAll('li').length
  })
  assert.equal(count, 0)
  assert.equal(warnings.splice(0).filter(w => w.includes('unique')).length, 2)
  await page.$eval('main', el => HTMLX.set(el,'items',[{id:1,name:'Recovered'}]))
  assert.deepEqual(await page.$$eval('li', els => els.map(el => el.textContent)), ['1:Recovered','1:Recovered'])
})

async function listCallbacks() {
  await page.evaluate(() => {
    window.seen = []
    customElements.define('row-hook', class extends HTMLElement {
      connectedCallback() {
        window.seen.push(HTMLX.get(this, 'item')?.id)
        const action = window.connectOnce
        window.connectOnce = null
        action?.()
      }
      disconnectedCallback() {
        const action = window.disconnectOnce
        window.disconnectOnce = null
        action?.()
      }
    })
  })
  await fixture(`<main x-state="items" x-value='[{"id":1,"name":"A"}]'>
    <template x-for="item in items" x-key="item.id"><li><row-hook></row-hook><span x-text="item.name"></span></li></template>
  </main>`)
}

test('reentry: row aliases resolve during connectedCallback', async () => {
  await listCallbacks()
  assert.deepEqual(await page.evaluate(() => window.seen), [1])
})

test('reentry: appending from connectedCallback binds each row once and leaves no orphans', async () => {
  await listCallbacks()
  const result = await page.evaluate(() => {
    const host = document.querySelector('main')
    const append = (id, name) => HTMLX.set(host,'items',[...HTMLX.get(host,'items'),{id,name}])
    window.connectOnce = () => append(3,'C')
    append(2,'B')
    const names = [...document.querySelectorAll('li')].map(row => row.textContent)
    HTMLX.set(host,'items',[])
    const remaining = document.querySelectorAll('li').length
    HTMLX.stop()
    return [names, remaining, document.querySelectorAll('li').length]
  })
  assert.deepEqual(result, [['A','B','C'], 0, 0])
})

test('reentry: a disconnected row can empty the list during reconciliation', async () => {
  await listCallbacks()
  const count = await page.evaluate(() => {
    const host = document.querySelector('main')
    HTMLX.set(host,'items',[{id:1,name:'A'},{id:2,name:'B'}])
    window.disconnectOnce = () => HTMLX.set(host,'items',[])
    HTMLX.set(host,'items',[{id:1,name:'A'}])
    return document.querySelectorAll('li').length
  })
  assert.equal(count, 0)
})

test('reentry: recovery while clearing an invalid list stays tracked', async () => {
  await listCallbacks()
  const result = await page.evaluate(() => {
    const host = document.querySelector('main')
    window.disconnectOnce = () => HTMLX.set(host,'items',[{id:1,name:'Recovered'}])
    HTMLX.set(host,'items',null)
    const names = [...document.querySelectorAll('li')].map(el => el.textContent)
    HTMLX.set(host,'items',[])
    return [names, document.querySelectorAll('li').length]
  })
  assert.match(warnings.shift(), /requires a list/)
  assert.deepEqual(result, [['Recovered'], 0])
})

test('reentry: a conditional restored by a disconnect can still be removed', async () => {
  await page.evaluate(() => customElements.define('if-hook', class extends HTMLElement {
    disconnectedCallback() {
      if (window.restoreOnce) {
        window.restoreOnce = false
        HTMLX.set(document.querySelector('main'), 'show', true)
      }
    }
  }))
  await fixture(`<main x-state="show" x-value="true"><template x-if="show"><if-hook></if-hook></template></main>`)
  const result = await page.evaluate(() => {
    window.restoreOnce = true
    const toggle = value => {
      HTMLX.set(document.querySelector('main'), 'show', value)
      return document.querySelectorAll('if-hook').length
    }
    const sizes = [toggle(false), toggle(false), toggle(true)]
    HTMLX.stop()
    return [...sizes, document.querySelectorAll('if-hook').length]
  })
  assert.deepEqual(result, [1,0,1,0])
})

test('review 6: fieldset and output validate their external form owner', async () => {
  await fixture(`<main x-state="count">
    <form id="fields"><input required></form>
    <fieldset form="fields" x-validate x-increment="count"></fieldset>
    <output form="fields" x-validate x-increment="count" x-text="count"></output>
  </main>`)
  const result = await page.evaluate(() => {
    const tryBoth = () => {
      document.querySelector('fieldset').click()
      document.querySelector('output').click()
      return document.querySelector('output').textContent
    }
    const first = tryBoth()
    document.querySelector('input').value = 'OK'
    return [first, tryBoth()]
  })
  assert.deepEqual(result, ['0','2'])
})

test('reentry: a write in one keyed view cannot reuse retired nodes in a second view', async () => {
  await page.evaluate(() => customElements.define('label-hook', class extends HTMLElement {
    set textContent(value) {
      super.textContent = value
      if (value === 'trigger') HTMLX.set(this,'item.tag','edited')
    }
  }))
  await fixture(`<main x-state="items" x-value='[{"id":1},{"id":2},{"id":3}]'>
    <div x-for="item in items" x-key="item.id"><label-hook x-text="item.name"></label-hook></div>
    <p x-for="item in items" x-key="item.id"><b x-text="item.id"></b><i x-text="item.tag"></i></p>
  </main>`)
  const result = await page.evaluate(() => {
    const old = [...document.querySelectorAll('p')]
    HTMLX.set(document.querySelector('main'),'items',[{id:1,name:'trigger',tag:''},{id:4},{id:5}])
    const current = [...document.querySelectorAll('p')]
    return [current.map(el => old.indexOf(el)), current.map(el => el.textContent)]
  })
  assert.deepEqual(result, [[0,-1,-1],['1edited','4','5']])
})

test('reentry: replacing several rows mid-insert leaves only the final rows bound', async () => {
  await listCallbacks()
  const result = await page.evaluate(() => {
    const host = document.querySelector('main')
    const set = ids => HTMLX.set(host,'items',ids.map(id => ({id, name: 'Row ' + id})))
    window.connectOnce = () => set([4,2,5])
    set([1,2,3])
    const final = [...document.querySelectorAll('li')]
    HTMLX.set(final[1],'item.name','Changed')
    HTMLX.set(final[2],'item.name','Last')
    const labels = final.map(row => row.textContent)
    HTMLX.stop()
    return [labels, document.querySelectorAll('li').length]
  })
  assert.deepEqual(result, [['Row 4','Changed','Last'],0])
})

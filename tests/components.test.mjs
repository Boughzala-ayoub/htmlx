import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import puppeteer from 'puppeteer-core'
import { serve } from '../scripts/serve.mjs'

let server, base, browser, page, warnings, errors, calls, hold
before(async () => {
  if (process.env.HTMLX_SHOTS) await mkdir('responsive-shots', { recursive: true })
  server = serve(0, async (req, res, url) => {
    calls.push(url.pathname)
    if (url.pathname === '/api/slow') await hold.promise
    if (res.destroyed) return
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(url.pathname === '/api/welcome' ? '<div x-use="welcome" x-bind="who: user"></div>' : 'Done')
  })
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
  browser = await puppeteer.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  server?.close()
})
beforeEach(async () => {
  calls = []
  hold = Promise.withResolvers()
  page = await browser.newPage()
  warnings = []
  errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    if (msg.type() === 'warn') warnings.push(msg.text())
    if (msg.type() === 'error') errors.push(msg.text())
  })
  assert.equal((await page.goto(base + '/counter.html')).status(), 200)
})
afterEach(async () => {
  hold.resolve()
  await page.close()
  assert.deepEqual(errors, [])
  assert.deepEqual(warnings, [])
})
async function fixture(html) {
  await page.evaluate(html => { document.body.innerHTML = html }, html)
}
const text = selector => page.$$eval(selector, els => els.map(el => el.textContent.trim()))
const click = selector => page.$eval(selector, el => el.click())
const get = (selector, name) => page.$eval(selector, (el, name) => HTMLX.get(el, name), name)
const set = (selector, name, value) => page.$eval(selector, (el, name, value) => HTMLX.set(el, name, value), name, value)

test('forward definitions, defaults, literal overrides, live props and private instance state', async () => {
  await fixture(`
    <main x-state="user" x-value='{"name":"Aya"}'>
      <div x-use="card" x-props='{"title":"Static"}'></div>
      <div x-use="card" x-bind="title: user.name"></div>
      <div x-use="card"></div>
    </main>
    <template x-component="card" x-props='{"title":"Guest"}'>
      <h2 x-text="title"></h2>
      <button x-state="count" x-increment="count" x-text="count"></button>
    </template>`)
  assert.deepEqual(await text('h2'), ['Static', 'Aya', 'Guest'])
  await click('div:nth-child(2) button')
  await set('main', 'user.name', '<b>Mina</b>')
  assert.deepEqual(await text('h2'), ['Static', '<b>Mina</b>', 'Guest'])
  assert.equal(await page.$('h2 b'), null)
  assert.deepEqual(await text('button'), ['0', '1', '0'])
  assert.equal(await get('h2', 'user'), undefined)
  assert.equal(await get('main', 'count'), undefined)
})

test('bound props and list aliases stay read-only through nested components, actions, models and the public API', async () => {
  await fixture(`
    <template x-component="outer">
      <section x-use="inner" x-bind="record"></section>
    </template>
    <template x-component="inner">
      <input x-model="record.title">
      <button x-set="record.title" x-to="No">Write</button>
      <div x-for="item in record.items"><button x-remove="item">Remove</button><b x-text="item.name"></b></div>
    </template>
    <main x-state="record" x-value='{"title":"Stay","items":[{"name":"One"}]}'>
      <article x-use="outer" x-bind="record"></article>
    </main>`)
  await assert.rejects(set('b', 'item.name', 'Changed'), /read-only/)
  await click('[x-set]')
  await click('[x-remove]')
  await page.$eval('input', el => {
    el.value = 'Changed'
    el.dispatchEvent(new InputEvent('input'))
  })
  assert.deepEqual(await get('main', 'record'), { title: 'Stay', items: [{ name: 'One' }] })
  assert.equal(await page.$eval('input', el => el.value), 'Stay')
  assert.equal(warnings.length, 3)
  for (const message of warnings.splice(0)) assert.match(message, /writable/)
  await set('main', 'record.title', 'Updated')
  assert.equal(await page.$eval('input', el => el.value), 'Updated')
})

test('named and default slots use caller scope, fallbacks use private scope and whitespace does not hide them', async () => {
  await fixture(`
    <template x-component="panel">
      <section x-state="name" x-value="private">
        <slot name="top"><strong x-text="name"></strong></slot>
        <slot><b x-text="name"></b></slot>
      </section>
    </template>
    <main x-state="name" x-value="caller">
      <article x-use="panel">
        <strong slot="top" x-text="name"></strong>
        <b x-text="name"></b><button x-set="name" x-to="updated">Change</button>
      </article>
      <article x-use="panel">   </article>
    </main>`)
  assert.deepEqual(await text('strong'), ['caller', 'private'])
  await click('button')
  assert.deepEqual(await text('b'), ['updated', 'private'])
  assert.deepEqual(await text('strong'), ['updated', 'private'])
  assert.equal(await get('main', 'name'), 'updated')
})

test('events carry typed data to host and ancestor actions, honor guards and update sibling components', async () => {
  await fixture(`
    <template x-component="item">
      <div x-state="ready" x-value="false">
        <button x-toggle="ready">Ready</button>
        <button x-emit="pick" x-when="ready" x-from="product">Pick</button>
      </div>
    </template>
    <template x-component="receipt"><strong x-text="chosen.title"></strong></template>
    <main x-state="log" x-value="[]" x-on="htmlx:pick" x-append="log" x-from="$event.id">
      <section x-state="chosen" x-value="null">
        <article x-use="item" x-props='{"product":{"title":"Mug","id":7}}'
          x-on="htmlx:pick" x-set="chosen" x-from="$event"></article>
        <aside x-use="receipt" x-bind="chosen"></aside>
      </section>
    </main>`)
  await click('[x-emit]')
  assert.deepEqual(await get('main', 'log'), [])
  await click('[x-toggle]')
  await click('[x-emit]')
  assert.deepEqual(await get('main', 'log'), [7])
  assert.deepEqual(await text('strong'), ['Mug'])
  assert.deepEqual(await get('section', 'chosen'), { title: 'Mug', id: 7 })
})

test('keyed instances and slotted row actions follow edits, reorders and removals', async () => {
  await fixture(`
    <template x-component="row">
      <p x-text="label"></p><button x-state="n" x-increment="n" x-text="n"></button><slot></slot>
    </template>
    <main x-state="items" x-value='[{"id":1,"title":"A"},{"id":2,"title":"B"}]'>
      <article x-for="item in items" x-key="item.id" x-use="row" x-bind="label: item.title">
        <button x-remove="item" x-text="item.title"></button>
      </article>
    </main>`)
  await click('[x-increment]')
  await set('main', 'items', [{ id: 2, title: 'Bee' }, { id: 1, title: 'A' }])
  assert.deepEqual(await text('p'), ['Bee', 'A'])
  assert.deepEqual(await text('[x-increment]'), ['0', '1'])
  assert.deepEqual(await text('[x-remove]'), ['Bee', 'A'])
  await click('[x-remove]')
  assert.deepEqual(await text('[x-increment]'), ['1'])
  assert.deepEqual(await get('main', 'items'), [{ id: 1, title: 'A' }])
})

test('component hosts start fresh after x-if, and stop restores the original authored content', async () => {
  await fixture(`
    <template x-component="box"><button x-state="n" x-increment="n" x-text="n"></button><slot></slot></template>
    <main x-state="visible" x-value="true">
      <article x-use="box"><i>Original</i></article>
      <section x-if="visible" x-use="box"></section>
    </main>`)
  await click('section button')
  await set('main', 'visible', false)
  assert.equal(await page.$('section'), null)
  await set('main', 'visible', true)
  assert.deepEqual(await text('button'), ['0', '0'])
  await page.evaluate(() => {
    window.retired = document.querySelector('article button')
    HTMLX.stop()
    window.retired.click()
  })
  assert.deepEqual(await text('article > i'), ['Original'])
  assert.equal(await page.$('button'), null)
  assert.equal(await page.evaluate(() => window.retired.textContent), '0')
  await page.evaluate(() => { HTMLX.start(); HTMLX.start() })
  await click('article button')
  assert.deepEqual(await text('button'), ['1', '0'])
  assert.deepEqual(await text('slot i'), ['Original'])
})

test('HTML fragments activate instances with live data from the receiving page', async () => {
  await fixture(`
    <template x-component="welcome"><span x-text="who"></span></template>
    <main x-state="user" x-value="Salma" x-get="/api/welcome" x-target="#result">
      <div id="result"></div>
    </main>`)
  await page.waitForSelector('#result span')
  assert.deepEqual(await text('span'), ['Salma'])
  await set('main', 'user', 'Rami')
  assert.deepEqual(await text('span'), ['Rami'])
})

test('postcard demo shares a prop, keeps flips private and handles choices at every width', async () => {
  async function check(view) {
    for (const width of [320,375,449,513,705,768,865,993,1024,1280]) {
      await page.setViewport({ width, height: 860 })
      const result = await page.evaluate(() => {
        const root = document.documentElement
        const controls = document.querySelectorAll('input, button, a, summary, pre, .paper, .message, .caption, .summary')
        const clipped = [...controls].filter(el => {
          if (!el.getClientRects().length) return false
          const rect = el.getBoundingClientRect()
          return rect.left < 0 || rect.right > root.clientWidth || !rect.width ||
            el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
        })
        return [root.clientWidth, root.scrollWidth <= root.clientWidth, clipped.map(el => el.outerHTML.slice(0,140))]
      })
      assert.deepEqual(result, [width, true, []], view + ' at ' + width)
      if (process.env.HTMLX_SHOTS && [320,449,705,993,1280].includes(width)) {
        await page.screenshot({ path: 'responsive-shots/postcard-' + view + '-' + width + '.png', fullPage: true })
      }
    }
  }
  assert.equal((await page.goto(base + '/components.html')).status(), 200)
  assert.deepEqual(await text('article h2'), ['Sidi Bou Saïd','Kyoto','Lofoten'])
  assert.deepEqual(await text('article p strong'), ['Sam','Sam','Sam'])
  assert.equal((await page.$$('.art svg')).length, 3)
  await check('front')
  await page.$eval('input', el => el.select())
  await page.keyboard.type('Lina')
  assert.deepEqual(await text('article p strong'), ['Lina','Lina','Lina'])
  await page.click('article:nth-child(2) [x-toggle]')
  assert.deepEqual(await page.$$eval('.message', els => els.map(el => el.hidden)), [true, false, true])
  await page.click('article:nth-child(2) [x-emit]')
  assert.equal(await page.$eval('.summary strong:not([hidden])', el => el.innerText), 'Kyoto for Lina')
  await page.click('summary')
  await check('choice')
  await page.click('article:first-child [x-toggle]')
  await page.click('article:last-child [x-toggle]')
  await set('main', 'recipient', 'AbcdefghijklmnopqrstuvwxyzAB')
  await page.click('article:first-child [x-emit]')
  await check('long')
  await page.click('aside button')
  assert.deepEqual(await text('.summary strong:not([hidden])'), ['Choose a postcard'])
  await page.click('.toolbar button')
  assert.equal(await page.$eval('input', el => el.value), 'Sam')
  await set('main', 'recipient', '')
  await check('blank')
  const example = (await text('pre code')).join('\n')
  await fixture(example)
  await click('button')
  assert.deepEqual(await text('div > b'), ['Kyoto'])
})

test('guide example runs unmodified and each note toggles independently', async () => {
  const manual = await readFile('GUIDE.md', 'utf8')
  const [, sample] = manual.match(/## Components[\s\S]*?```html\r?\n([\s\S]*?)```/)
  await fixture(sample)
  assert.deepEqual(await text('h2'), ['Kyoto','Lofoten'])
  assert.deepEqual(await text('slot[name]'), ['Postcard','Norway'])
  await set('main','recipient','Rina')
  assert.deepEqual(await text('article strong'), ['Rina','Rina'])
  await click('article:nth-child(2) [x-toggle]')
  assert.deepEqual(await page.$$eval('p[x-show]', els => els.map(el => el.hidden)), [true, false])
  await click('article:nth-child(2) [x-emit]')
  assert.deepEqual(await text('[aria-live] strong'), ['Lofoten'])
})

test('late definitions, replacement, removal and reuse restore caller markup', async () => {
  await fixture('<main x-state="value" x-value="outer"><article x-use="late"><i x-text="value"></i></article></main>')
  assert.match(warnings.shift(), /Unknown component/)
  assert.equal(await page.$('article > i'), null)
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
    '<template x-component="late"><b>First</b><slot></slot></template>'))
  assert.deepEqual(await text('article b'), ['First'])
  assert.deepEqual(await text('article slot i'), ['outer'])
  await page.$eval('template', el => { el.outerHTML = '<template x-component="late"><b>Second</b></template>' })
  assert.deepEqual(await text('article b'), ['Second'])
  await page.$eval('template', el => el.remove())
  assert.match(warnings.shift(), /Unknown component/)
  assert.equal(await page.$('article > i'), null)
  await page.$eval('article', el => el.removeAttribute('x-use'))
  assert.deepEqual(await text('article > i'), ['outer'])
  await set('main', 'value', 'new')
  assert.deepEqual(await text('article > i'), ['new'])
})

test('changing declarations and moving an instance rebind sources without resetting its local counter', async () => {
  await fixture(`
    <template x-component="card" x-props='{"label":"Tea"}'>
      <button x-state="n" x-increment="n" x-text="n"></button>
      <b x-text="label"></b><i x-text="drink"></i>
    </template>
    <main x-state="order" x-value="first"><div x-use="card" x-bind="drink: order"></div></main>
    <aside x-state="order" x-value="second"></aside>`)
  await click('button')
  await page.$eval('template', el => el.setAttribute('x-props', '{"label":"Coffee"}'))
  assert.deepEqual(await text('b'), ['Coffee'])
  await page.$eval('div', el => el.setAttribute('x-props', '{"label":"Mint"}'))
  await page.evaluate(() => document.querySelector('aside').append(document.querySelector('div')))
  assert.deepEqual(await text('button'), ['1'])
  assert.deepEqual(await text('b'), ['Mint'])
  assert.deepEqual(await text('i'), ['second'])
  await set('main', 'order', 'stale')
  assert.deepEqual(await text('i'), ['second'])
  await click('button')
  assert.deepEqual(await text('button'), ['2'])
})

test('nested component slots can forward content across scopes and conditionals', async () => {
  await fixture(`
    <template x-component="inner"><section x-state="name" x-value="inner"><slot></slot></section></template>
    <template x-component="outer">
      <article x-state="name" x-value="outer">
        <div x-use="inner">
          <b x-text="name"></b><slot name="label"><i x-text="name"></i></slot>
        </div>
        <div x-if="shown"><slot></slot></div>
      </article>
    </template>
    <main x-state="name" x-value="page">
      <div x-state="shown" x-value="true">
        <aside x-use="outer" x-bind="shown">
          <i slot="label" x-text="name"></i><span x-text="name"></span>
        </aside>
      </div>
    </main>`)
  assert.deepEqual(await text('b'), ['outer'])
  assert.deepEqual(await text('i'), ['page'])
  assert.deepEqual(await text('span'), ['page'])
  await set('main > div', 'shown', false)
  assert.equal(await page.$('span'), null)
  await set('main > div', 'shown', true)
  await set('main', 'name', 'changed')
  assert.deepEqual(await text('i,span'), ['changed', 'changed'])
})

test('recursion and invalid bindings warn without blocking valid siblings', async () => {
  await fixture(`
    <template x-component="one"><section x-use="two"></section></template>
    <template x-component="two"><section x-use="one"></section></template>
    <div x-use="one" x-bind="broken: a: b" x-props="not-json"></div>
    <button x-state="n" x-increment="n" x-text="n"></button>`)
  await click('button')
  assert.deepEqual(await text('button'), ['1'])
  assert.equal((await page.$$('section')).length, 2)
  assert.match(warnings.shift(), /JSON object/)
  assert.match(warnings.shift(), /Expected x-bind/)
  assert.match(warnings.shift(), /Recursive component/)
})

test('literal and empty events fire once, submit stays on the page and detached nodes lose listeners', async () => {
  await fixture(`
    <main x-state="log" x-value="[]" x-on="htmlx:send" x-append="log" x-from="$event">
      <template x-component="sender">
        <form x-emit="send" x-on="submit" x-to="false"><button>Send</button></form>
        <button x-emit="send">Blank</button>
      </template>
      <div x-use="sender"></div>
    </main>`)
  await click('form button')
  await click('button[x-emit]')
  assert.deepEqual(await get('main', 'log'), [false, null])
  await page.evaluate(() => {
    window.old = document.querySelector('button[x-emit]')
    document.querySelector('div').remove()
  })
  const fired = await page.evaluate(() => {
    let count = 0
    window.old.addEventListener('htmlx:send', () => count++)
    window.old.click()
    return count
  })
  assert.equal(fired, 0)
})

test('turning an active list into a component and then a conditional never copies generated rows', async () => {
  await fixture(`
    <template x-component="wrap"><section><slot></slot></section></template>
    <main x-state="items" x-value="[1,2]">
      <div><b x-for="item in items" x-text="item"></b></div>
    </main>`)
  assert.deepEqual(await text('b'), ['1', '2'])
  await page.$eval('main > div', el => el.setAttribute('x-use', 'wrap'))
  assert.deepEqual(await text('slot b'), ['1', '2'])
  await page.$eval('main > div', el => el.setAttribute('x-if', 'items.length'))
  assert.equal((await page.$$('section')).length, 1)
  assert.deepEqual(await text('slot b'), ['1', '2'])
  await set('main', 'items', [])
  assert.equal(await page.$('section'), null)
  await set('main', 'items', [3])
  assert.deepEqual(await text('slot b'), ['3'])
})

test('replacing x-use with x-text in one batch lets the new directive own the host', async () => {
  await fixture(`
    <template x-component="wrap"><slot></slot></template>
    <main x-state="label" x-value="current"><div x-use="wrap"><i>Original</i></div></main>`)
  await page.$eval('div', el => {
    el.removeAttribute('x-use')
    el.setAttribute('x-text', 'label')
  })
  assert.deepEqual(await text('div'), ['current'])
  assert.equal(await page.$('div i'), null)
})

test('a component event triggers a parent HTTP request that mounts another component', async () => {
  await fixture(`
    <template x-component="loader"><button x-emit="load-card">Show card</button></template>
    <template x-component="welcome"><span x-text="who"></span></template>
    <main x-state="user" x-value="Amina" x-on="htmlx:load-card" x-get="/api/welcome" x-target="#result">
      <div x-use="loader"></div><div id="result"></div>
    </main>`)
  assert.equal(await page.$('main[data-request]'), null)
  await click('button')
  await page.waitForSelector('main[data-request=success] #result span')
  assert.deepEqual(await text('span'), ['Amina'])
  await set('main', 'user', 'Aziz')
  assert.deepEqual(await text('span'), ['Aziz'])
})

for (const mode of ['remove', 'switch', 'replace']) {
  test('review: ' + mode + ' retires nested listeners and releases a pending write before the next click', async () => {
    await fixture(`
      <template x-component="control">
        <button class="old" x-post="/api/slow" x-target="#dest" x-timeout="0">Save</button>
        <button class="counter" x-state="n" x-increment="n" x-text="n"></button>
      </template>
      <template x-component="writer"><section x-use="control"></section></template>
      <template x-component="new"><button class="new" x-post="/api/new" x-target="#dest">New</button></template>
      <article x-use="writer"></article><div id="dest">Old</div>
      <button class="other" x-post="/api/new" x-target="#dest">Other</button>`)
    const started = page.waitForRequest(base + '/api/slow')
    await click('.old')
    await started
    const result = await page.evaluate(async mode => {
      const old = document.querySelector('.old')
      const counter = document.querySelector('.counter')
      const host = document.querySelector('article')
      if (mode === 'switch') host.setAttribute('x-use', 'new')
      if (mode === 'remove') {
        host.removeAttribute('x-use')
        host.remove()
      }
      if (mode === 'replace') {
        const replacement = document.querySelector('[x-component=new]').cloneNode(true)
        replacement.setAttribute('x-component', 'writer')
        document.querySelector('[x-component=writer]').replaceWith(replacement)
      }
      await Promise.resolve()
      counter.click()
      const next = document.querySelector(mode === 'remove' ? '.other' : '.new')
      next.click()
      return [counter.textContent, old.hasAttribute('aria-busy'), next.dataset.request]
    }, mode)
    assert.deepEqual(result, ['0', false, 'loading'])
    await page.waitForFunction(() => document.querySelector('#dest').textContent === 'Done')
    assert.ok(calls.includes('/api/new'))
  })
}

test('review: restored light DOM binds exactly once with or without remaining props', async () => {
  for (const props of ['', 'x-props="{}"']) {
    await fixture(`
      <template x-component="card"><strong>Card</strong></template>
      <main x-state="tags" x-value='["one"]'><article x-use="card" ${props}>
        <b x-for="tag in tags" x-text="tag"></b>
      </article></main>`)
    const result = await page.$eval('article', async el => {
      el.removeAttribute('x-use')
      await Promise.resolve()
      const first = el.querySelector('b')
      const value = first?.textContent
      await Promise.resolve()
      return [value, first === el.querySelector('b')]
    })
    assert.deepEqual(result, ['one', true])
  }
})

test('review: slot directives see private props while supplied children skip the slot state', async () => {
  await fixture(`
    <template x-component="card">
      <slot x-show="show" x-state="secret" x-value="private"></slot>
    </template>
    <main x-state="secret" x-value="caller">
      <article x-use="card" x-props='{"show":true}'><span x-text="secret"></span></article>
    </main>`)
  assert.deepEqual(await text('span'), ['caller'])
  assert.equal(await get('slot', 'secret'), 'private')
  assert.equal(await get('slot', 'show'), true)
  await page.$eval('article', el => el.setAttribute('x-props', '{"show":false}'))
  assert.equal(await page.$eval('slot', el => el.hidden), true)
  assert.equal(await get('span', 'show'), undefined)
})

test('review: supplied feedback and controls follow the caller request through a private request', async () => {
  const slow = page.waitForRequest(base + '/api/slow')
  await fixture(`
    <template x-component="panel">
      <div x-get="/api/slow"><slot></slot><b x-loading>Private</b></div>
    </template>
    <main x-get="/api/caller"><article x-use="panel">
      <span x-loading>Caller</span><button x-reload>Reload</button><button x-cancel>Cancel</button>
    </article></main>`)
  await slow
  await page.waitForSelector('main[data-request="success"]')
  assert.deepEqual(await page.$$eval('span,b', els => els.map(el => el.hidden)), [true, false])
  await click('[x-cancel]')
  assert.equal(await page.$eval('div', el => el.dataset.request), 'loading')
  await click('[x-reload]')
  await page.waitForSelector('main[data-request="success"]')
  assert.equal(calls.filter(url => url === '/api/caller').length, 2)
  assert.equal(calls.filter(url => url === '/api/slow').length, 1)
})

test('review: private request controls cannot cancel the enclosing page request', async () => {
  await fixture(`
    <template x-component="panel"><button x-cancel>Cancel</button></template>
    <main x-get="/api/slow"><article x-use="panel"></article></main>`)
  await click('button')
  assert.equal(await page.$eval('main', el => el.dataset.request), 'loading')
  assert.match(warnings.shift(), /surrounding request/)
})

test('review: unresolved hosts defer requests and keep named conditional and repeated content', async () => {
  await fixture(`
    <main x-state="tags" x-value='["hot","new"]'>
      <section x-state="vip" x-value="true">
        <article x-use="late"><span slot="badge" x-if="vip">VIP</span>
          <em slot="tags" x-for="t in tags" x-text="t"></em>
          <div slot="info" x-get="/api/probe"></div><div slot="unused" x-get="/api/unused"></div>
        </article>
      </section>
    </main>`)
  assert.match(warnings.shift(), /Unknown component/)
  assert.equal(await page.$('[data-request]'), null)
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', `
    <template x-component="late">
      <slot name="badge">No badge</slot><slot name="tags">No tags</slot>
      <slot name="info"></slot><slot>Default</slot>
    </template>`))
  await page.waitForSelector('slot[name=info] [data-request=success]')
  assert.deepEqual(await text('slot'), ['VIP','hotnew','','Default'])
  assert.deepEqual(calls, ['/api/probe'])
})

test('review: a live named list retains its slot when the parent becomes a component', async () => {
  await fixture(`
    <template x-component="wrap"><slot name="tags">None</slot><slot>Body</slot></template>
    <main x-state="tags" x-value='["hot","new"]'>
      <article><em slot="tags" x-for="tag in tags" x-text="tag"></em></article>
    </main>`)
  await page.$eval('article', el => el.setAttribute('x-use', 'wrap'))
  assert.deepEqual(await text('slot'), ['hotnew','Body'])
})

test('review: projection keeps spaces between words but whitespace alone uses fallback', async () => {
  await fixture(`
    <template x-component="phrase"><slot>Fallback</slot></template>
    <div x-use="phrase"><strong>Hello</strong> <em>world</em></div>
    <div x-use="phrase">  <!-- none -->  </div>`)
  assert.deepEqual(await text('slot'), ['Hello world', 'Fallback'])
})

test('a private slot handler stays private on rebind and retired slot children lose their caller', async () => {
  await fixture(`
    <template x-component="card">
      <div x-state="picked" x-value="private">
        <slot x-on="htmlx:pick" x-set="picked" x-from="$event"></slot>
        <b x-text="picked"></b>
      </div>
    </template>
    <main x-state="picked" x-value="caller">
      <article x-use="card"><button x-emit="pick" x-to="chosen" x-text="picked"></button></article>
    </main>`)
  await page.$eval('article', el => el.setAttribute('x-props', '{}'))
  await click('button')
  assert.deepEqual(await text('b'), ['chosen'])
  assert.deepEqual(await text('button'), ['caller'])
  await page.evaluate(() => {
    window.oldButton = document.querySelector('button')
    document.querySelector('article').removeAttribute('x-use')
  })
  assert.equal(await page.evaluate(() => HTMLX.get(window.oldButton, 'picked')), undefined)
  assert.equal(await get('article > button', 'picked'), 'caller')
})

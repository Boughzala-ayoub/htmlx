import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import puppeteer from 'puppeteer-core'
import { serve } from '../scripts/serve.mjs'

let browser, server, base, page, errors, warnings, hold
before(async () => {
  if (process.env.HTMLX_SHOTS) await mkdir('responsive-shots', { recursive: true })
  server = serve(0, async (_req, res, url) => {
    if (url.pathname === '/api/slow') await hold.promise
    if (res.destroyed) return
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ path: url.pathname }))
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
  errors = []
  warnings = []
  hold = Promise.withResolvers()
  page = await browser.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', msg => {
    if (msg.type() === 'warn') warnings.push(msg.text())
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource:')) errors.push(msg.text())
  })
  assert.equal((await page.goto(base + '/counter.html')).status(), 200)
})
afterEach(async () => {
  hold.resolve()
  await page.close()
  assert.deepEqual(errors, [])
  assert.deepEqual(warnings, [])
})

async function fixture(html, path = '/app') {
  await page.evaluate((html, path) => {
    history.replaceState({ initial: true }, '', path)
    document.body.innerHTML = html
  }, html, path)
}
const click = selector => page.$eval(selector, el => el.click())
const text = selector => page.$$eval(selector, els => els.map(el => el.textContent.trim()))
const get = (sel, key) => page.$eval(sel, (el, key) => HTMLX.get(el, key), key)
const set = (sel, key, value) => page.$eval(sel, (el, key, value) => HTMLX.set(el, key, value), key, value)
const go = (path, replace = false) => page.evaluate((path, replace) => HTMLX.navigate(path, { replace }), path, replace)

const routes = `
  <div x-store="cart" x-value='{"count":0}'>
    <nav><a x-link href="/app">Home</a><a x-link href="/app/new">New</a>
      <a x-link href="/app/book">Book</a><output x-text="store.cart.count"></output></nav>
    <main x-router>
      <template x-route="*"><p x-text="route.path"></p></template>
      <template x-route="/app/:id" x-title="Detail">
        <article><b x-text="route.params.id"></b><i x-text="route.query.q"></i>
          <button x-increment="store.cart.count">Add</button></article>
      </template>
      <template x-route="/app/new" x-title="Create"><h2>Create</h2></template>
      <template x-route="/app"><h2>Welcome</h2></template>
    </main>
  </div>`

test('static routes win over params and wildcard, navigation updates titles, focus and current links', async () => {
  const title = await page.title()
  await fixture(routes)
  assert.deepEqual(await text('h2'), ['Welcome'])
  assert.deepEqual(await text('[aria-current=page]'), ['Home'])
  await click('a[href="/app/new"]')
  assert.equal(page.url(), base + '/app/new')
  assert.deepEqual(await text('h2'), ['Create'])
  assert.equal(await page.title(), 'Create')
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H2')
  assert.deepEqual(await text('[aria-current=page]'), ['New'])
  await go('/app/new/')
  assert.deepEqual(await text('h2'), ['Create'])
  await go('/app/deep/missing')
  assert.deepEqual(await text('p'), ['/app/deep/missing'])
  assert.equal(await page.title(), title)
  assert.deepEqual(await text('[aria-current]'), [])
})

test('route values are decoded, read-only and safe as text, even across query-only transitions', async () => {
  await fixture(routes, '/app/Caf%C3%A9%2Ftea?q=one&q=milk+%26+tea#tea%20time')
  assert.deepEqual(await text('b,i'), ['Café/tea','milk & tea'])
  assert.equal(await get('main', 'route.hash'), 'tea time')
  assert.equal(await get('main', 'route.path'), '/app/Caf%C3%A9%2Ftea')
  await assert.rejects(set('main', 'route.params.id', 'x'), /read-only/)
  assert.equal(await go('?q=%3Cb%3E&__proto__=ok'), true)
  assert.deepEqual(await text('i'), ['<b>'])
  assert.equal(await get('main', 'route.query.__proto__'), 'ok')
  assert.equal(await page.$('i b'), null)
  assert.equal(await go('/app/%ZZ'), true)
  assert.deepEqual(await text('b'), ['%ZZ'])
})

test('Back, Forward, replace and repeated navigation preserve the page and store', async () => {
  await fixture(routes)
  const start = await page.evaluate(() => {
    window.sentinel = 'same document'
    return history.length
  })
  await click('a[href="/app/book"]')
  await click('button')
  await go('/app/book')
  await go('/app/other', true)
  assert.equal(await page.evaluate(() => history.length), start + 1)
  await page.goBack()
  await page.waitForSelector('h2')
  assert.equal(page.url(), base + '/app')
  assert.deepEqual(await text('output'), ['1'])
  assert.deepEqual(await page.evaluate(() => history.state), { initial: true })
  await page.goForward()
  await page.waitForSelector('article')
  assert.deepEqual(await text('b'), ['other'])
  assert.equal(await page.evaluate(() => window.sentinel), 'same document')
  assert.equal(await get('article','store.cart.count'), 1)
})

test('native links, modifiers, downloads, alternate targets and unhandled URLs keep browser behavior', async () => {
  await fixture(`
    <a id="plain" href="/app/page">Plain</a>
    <a id="link" href="/app/page" x-link>Go</a>
    <a id="tab" href="/app/page" target="_blank" x-link>Tab</a>
    <a id="file" href="/app/page" download x-link>Download</a>
    <a id="rel" href="/app/page" rel="external" x-link>External</a>
    <a id="away" href="https://example.com/" x-link>Away</a>
    <a id="other" href="/other" x-link>Other</a>
    <a id="fragment" href="#notes" x-link>Notes</a>
    <main x-router><template x-route="/app/page"><h2>Page</h2></template></main>`)
  const handled = await page.evaluate(() => {
    const results = []
    window.addEventListener('click', e => {
      results.push(e.defaultPrevented)
      e.preventDefault()
    })
    const dispatch = (id, flags) => document.getElementById(id).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, ...flags }))
    for (const id of ['plain','tab','file','rel','away','other','fragment']) dispatch(id)
    for (const flag of ['ctrlKey','altKey','shiftKey','metaKey']) dispatch('link', { [flag]: true })
    dispatch('link', { button: 1 })
    dispatch('link')
    return results
  })
  assert.deepEqual(handled, [...Array(12).fill(false), true])
  assert.equal(await go('https://example.com/app/page'), false)
  assert.equal(await go('/other'), false)
  assert.equal(page.url(), base + '/app/page')
})

test('generated links encode row values, react to updates and support x-replace', async () => {
  await fixture(`
    <div x-state="items" x-value='[{"key":1,"slug":"a/b ?"}]'>
      <a x-for="item in items" x-key="item.key" x-link="/app/{item.slug}" x-replace x-text="item.slug"></a>
    </div>` + routes)
  const before = await page.evaluate(() => history.length)
  assert.equal(await page.$eval('[x-replace]', el => el.getAttribute('href')), '/app/a%2Fb%20%3F')
  await click('[x-replace]')
  assert.deepEqual(await text('b'), ['a/b ?'])
  assert.equal(await page.evaluate(() => history.length), before)
  await set('[x-state]', 'items', [{ key: 1, slug: 'new' }])
  assert.equal(await page.$eval('[x-replace]', el => el.pathname), '/app/new')
  await click('[x-replace]')
  assert.deepEqual(await text('h2'), ['Create'])
  await set('[x-state]', 'items', [{ key: 1, slug: '..' }])
  assert.equal(await page.$('[x-replace][href]'), null)
})

test('a store crosses component boundaries, respects nested scopes and keeps supplied slots in caller scope', async () => {
  await fixture(`
    <template x-component="panel">
      <b x-text="store.settings.name"></b>
      <section x-store="settings" x-value='{"name":"inner"}'>
        <input x-model="store.settings.name"><i x-text="store.settings.name"></i>
        <slot></slot>
      </section>
    </template>
    <main x-store="settings" x-value='{"name":"outer"}'>
      <div x-use="panel"><em x-text="store.settings.name"></em></div>
      <button x-reset="store.settings.name">Reset</button>
    </main>`)
  await set('main','store.settings.name','Lina')
  assert.deepEqual(await text('b,i,em'), ['Lina','inner','Lina'])
  await page.$eval('input', el => { el.value = 'local'; el.dispatchEvent(new InputEvent('input')) })
  await click('button')
  assert.deepEqual(await text('b,i,em'), ['outer','local','outer'])
  assert.equal(await get('body','store.settings'), undefined)
})

test('leaving a route cancels old requests and releases its listeners before mounting the next view', async () => {
  const started = page.waitForRequest(base + '/api/slow')
  await fixture(`
    <main x-router x-store="data" x-value='{"path":"before"}'>
      <template x-route="/app">
        <div x-get="/api/slow" x-as="store.data">
          <button x-set="store.data.path" x-to="stale">Stale</button>
        </div>
      </template>
      <template x-route="/app/:id">
        <section x-get="/api/{route.params.id}" x-as="store.data"><p x-text="store.data.path"></p></section>
      </template>
    </main>`)
  await started
  await page.evaluate(() => {
    const old = document.querySelector('button')
    HTMLX.navigate('/app/fresh')
    old.click()
  })
  assert.equal(await get('main','store.data.path') === 'stale', false)
  await page.waitForSelector('section[data-request=success]')
  hold.resolve()
  assert.deepEqual(await text('p'), ['/api/fresh'])
  await go('/app/second')
  await page.waitForSelector('section[data-request=success]')
  assert.deepEqual(await text('p'), ['/api/second'])
})

test('stop releases the view, restores title and links, and restart uses the current URL once', async () => {
  const title = await page.title()
  await fixture(routes, '/app/book')
  await click('button')
  await page.evaluate(() => HTMLX.stop())
  assert.equal(await page.$('article'), null)
  assert.equal(await page.$('[aria-current]'), null)
  assert.equal(await page.title(), title)
  assert.equal(await go('/app'), false)
  assert.equal(await get('main', 'store.cart'), undefined)
  await page.evaluate(() => {
    history.replaceState(null, '', '/app/restarted')
    HTMLX.start()
    HTMLX.start()
  })
  assert.deepEqual(await text('b'), ['restarted'])
  assert.deepEqual(await text('output'), ['0'])
  await click('button')
  assert.deepEqual(await text('output'), ['1'])
})

test('the trail planner keeps a named trip across routes and serves direct URLs on refresh', async () => {
  async function check(view) {
    for (const width of [320,375,449,513,673,705,768,865,961,993,1024,1280]) {
      await page.setViewport({ width, height: 860 })
      const result = await page.evaluate(() => {
        const root = document.documentElement
        const items = document.querySelectorAll('a, button, input, summary, pre, .inspector, .caption, .stats, li')
        const clipped = [...items].filter(el => {
          if (!el.getClientRects().length) return false
          const rect = el.getBoundingClientRect()
          return !rect.width || rect.left < 0 || rect.right > root.clientWidth ||
            (!(el instanceof HTMLInputElement) && el.scrollWidth > el.clientWidth + 1)
        })
        return [root.clientWidth, root.scrollWidth <= root.clientWidth, clipped.map(el => el.outerHTML.slice(0,120))]
      })
      assert.deepEqual(result, [width, true, []], view + ' at ' + width)
      if (process.env.HTMLX_SHOTS && [320,449,673,961,1280].includes(width)) {
        await page.screenshot({ path: 'responsive-shots/trip-' + view + '-' + width + '.png', fullPage: true })
      }
    }
  }
  assert.equal((await page.goto(base + '/trails')).status(), 200)
  await page.waitForSelector('.trail[href]')
  assert.deepEqual(await text('.trail h2'), ['Pine Lake','Red Arch','Gull Point'])
  await page.click('summary')
  await check('catalog')
  await page.click('.trail[href="/trails/red-arch"] svg')
  await page.waitForSelector('.details[data-request=success]')
  assert.deepEqual(await text('.detail h2'), ['Red Arch'])
  assert.equal(await page.$eval('[x-error]', el => el.hidden), true)
  assert.equal(page.url(), base + '/trails/red-arch')
  await page.click('button.primary')
  assert.deepEqual(await text('.count'), ['1'])
  await check('added')
  await page.click('a.primary')
  await page.waitForSelector('.plan input')
  await page.$eval('input', el => el.select())
  await page.keyboard.type('October on the coast')
  await page.click('.tools a')
  await page.waitForSelector('.trail[href]')
  await page.click('.trail[href="/trails/gull-point"]')
  await page.waitForSelector('.details[data-request=success]')
  await page.click('button.primary')
  await page.click('nav a[href="/trails/plan"]')
  assert.deepEqual(await text('li strong'), ['Red Arch','Gull Point'])
  assert.equal(await page.$eval('input', el => el.value), 'October on the coast')
  await check('plan')
  await set('main','store.trip.name','A'.repeat(60))
  await check('long')
  await page.click('li button')
  assert.deepEqual(await text('li strong'), ['Gull Point'])
  await page.click('.tools button')
  assert.deepEqual(await text('.count'), ['0'])
  await check('empty')
  await page.goBack()
  await page.waitForSelector('.details[data-request=success]')
  assert.deepEqual(await text('.detail h2'), ['Gull Point'])
  await page.goForward()
  await page.waitForSelector('.plan input')
  assert.equal(await page.$eval('input', el => el.value), 'A'.repeat(60))
  assert.equal((await page.reload()).status(), 200)
  assert.equal(await page.$eval('input', el => el.value), 'Weekend away')
  assert.equal((await page.goto(base + '/trails/pine-lake')).status(), 200)
  await page.waitForSelector('.details[data-request=success]')
  assert.deepEqual(await text('.detail h2'), ['Pine Lake'])
  await go('/trails/no-such-trail')
  await page.waitForSelector('.details[data-request=error]')
  await check('error')
  await go('/trails/unknown/subpage')
  await check('missing')
  assert.equal(await page.title(), 'Page not found · HTMLX')
  const length = await page.evaluate(() => history.length)
  await page.click('.notice a')
  await page.waitForSelector('.trail[href]')
  assert.equal(await page.evaluate(() => history.length), length)
})

test('the routing guide runs as written, including Back and the wildcard recovery link', async () => {
  const guide = await readFile(new URL('../GUIDE.md', import.meta.url), 'utf8')
  const [, sample] = guide.match(/## Routing and shared state[\s\S]*?```html\r?\n([\s\S]*?)```/)
  await fixture(sample, '/guide')
  await click('a[href="/guide/Kyoto"]')
  assert.deepEqual(await text('h2'), ['Kyoto'])
  await click('button')
  await page.goBack()
  await page.waitForSelector('strong')
  assert.deepEqual(await text('strong'), ['1'])
  await go('/missing')
  await click('a[x-replace]')
  assert.deepEqual(await text('strong'), ['1'])
})

test('fragment navigation preserves local state and keeps the active anchor in sync', async () => {
  await fixture(`<nav><a x-link href="#notes">Notes</a></nav>
    <main x-router><template x-route="/app">
      <section id="notes" x-state="edits">
        <button x-increment="edits" x-text="edits"></button><b x-text="route.hash"></b>
      </section>
    </template></main>`)
  await click('button')
  await click('nav a')
  await page.waitForSelector('a[aria-current=page]')
  assert.deepEqual(await text('button,b'), ['1','notes'])
  await page.goBack()
  await page.waitForSelector('a:not([aria-current])')
  assert.deepEqual(await text('button,b'), ['1',''])
})

test('renaming a path parameter updates the matched view and retired routes release their state', async () => {
  await fixture(routes, '/app/coffee')
  await page.$eval('template[x-title=Detail]', template => {
    template.setAttribute('x-route','/app/:slug')
    template.content.querySelector('b').setAttribute('x-text','route.params.slug')
  })
  assert.deepEqual(await get('main', 'route.params'), { slug: 'coffee' })
  assert.deepEqual(await text('b'), ['coffee'])
  await page.$eval('template[x-title=Detail]', template => template.remove())
  assert.deepEqual(await text('p'), ['/app/coffee'])
  await page.evaluate(() => {
    HTMLX.stop()
    document.querySelector('main').remove()
    HTMLX.start()
  })
  assert.equal(await get('nav', 'route.path'), '')
  assert.equal(await go('/app'), false)
})

test('interpolated links never create an external URL or throw on unsuitable fields', async () => {
  await fixture(`<div x-state="path" x-value=""><a x-link="/{path}/example.org"></a></div>` + routes)
  assert.equal(await page.$('[x-state] a[href]'), null)
  for (const value of [null, { toString: 3 }, '\uD800']) {
    await set('[x-state]', 'path', value)
    assert.equal(await page.$('[x-state] a[href]'), null)
  }
  await set('[x-state]', 'path', 'again')
  assert.equal(await page.$eval('[x-state] a', el => el.href), base + '/again/example.org')
})

test('navigation checks the live template before changing history and can replace a missing view', async () => {
  await fixture(`<main x-router>
    <template x-route="/app"><h2>Home</h2></template>
    <template x-route="/next"><p>Next</p></template>
  </main>`)
  const result = await page.evaluate(() => {
    const length = history.length
    document.querySelector('template[x-route="/next"]').remove()
    const moved = HTMLX.navigate('/next')
    return [moved, location.pathname, history.length - length]
  })
  assert.deepEqual(result, [false, '/app', 0])
  await page.$eval('h2', el => el.remove())
  assert.equal(await go('/app'), true)
  assert.deepEqual(await text('h2'), ['Home'])
})

test('a local request named route still works and cannot overwrite navigation state', async () => {
  await fixture(`<section x-get="/api/info" x-as="route"><b x-text="route.path"></b></section>` + routes)
  await page.waitForSelector('section[data-request]')
  await page.waitForSelector('section:not([data-request=loading])')
  assert.deepEqual(await text('b'), ['/api/info'])
  assert.equal(await get('main','route.path'), '/app')
  await go('/app/book')
  assert.equal(await get('main','route.path'), '/app/book')
  assert.equal(await get('section','route.path'), '/api/info')
})

test('review: wrapping a live router never copies its generated view', async () => {
  await fixture(`<template x-component="wrap"><section><slot></slot></section></template>
    <aside x-state="visible" x-value="true"><div id="box">` + routes + '</div></aside>')
  for (const [name, value] of [['x-use','wrap'], ['x-if','visible']]) {
    await page.$eval('#box', (el, k, v) => el.setAttribute(k, v), name, value)
    assert.deepEqual(await text('main h2'), ['Welcome'])
    await go('/app/new')
    assert.deepEqual(await text('main h2'), ['Create'])
    await go('/app')
  }
})

test('review: path segments reject missing and collapsed keys, query and hash allow dots', async () => {
  await fixture(`<section x-state="slug" x-value="">
    <a x-link="/app/{slug}"></a><a x-link="/app/{slug}/edit"></a>
    <a x-link="/app/..{slug}"></a><a x-link="/app?q={slug}#{slug}"></a>
  </section>` + routes)
  const links = () => page.$$eval('section a', els => els.map(el => el.getAttribute('href')))
  assert.deepEqual(await links(), [null, null, null, '/app?q=#'])
  await set('section','slug','..')
  assert.deepEqual(await links(), [null, null, '/app/....', '/app?q=..#..'])
  await set('section','slug','a/b')
  assert.deepEqual(await links(), ['/app/a%2Fb', '/app/a%2Fb/edit', '/app/..a%2Fb', '/app?q=a%2Fb#a%2Fb'])
})

test('review: replacing a same-page fragment preserves the prior history entry', async () => {
  await fixture('<a id="notes" x-link x-replace href="#notes">Notes</a>' + routes)
  await go('/app/book')
  const length = await page.evaluate(() => history.length)
  await click('#notes')
  assert.equal(await page.evaluate(() => history.length), length)
  assert.equal(await get('main','route.hash'), 'notes')
  await page.goBack()
  assert.equal(page.url(), base + '/app')
})

test('review: a synchronous redirect wins over the original navigation', async () => {
  await page.evaluate(() => customElements.define('x-guard', class extends HTMLElement {
    connectedCallback() { HTMLX.navigate('/app/new', { replace: true }) }
  }))
  await fixture(`<template x-if='route.path == "/app/book"'><x-guard></x-guard></template>` + routes)
  await go('/app/book')
  assert.deepEqual([page.url(), await page.title(), await text('h2'), await text('[aria-current]')],
    [base + '/app/new', 'Create', ['Create'], ['New']])
})

test('review: a route subscriber can detach the router before its next view mounts', async () => {
  await page.evaluate(() => customElements.define('x-detach', class extends HTMLElement {
    connectedCallback() { document.querySelector('main').remove() }
  }))
  await fixture(`<template x-if='route.path == "/app/new"'><x-detach></x-detach></template>` + routes)
  const mounted = await page.evaluate(() => {
    const host = document.querySelector('main')
    HTMLX.navigate('/app/new')
    return [!!host.querySelector('h2'), document.title === 'Create']
  })
  assert.deepEqual(mounted, [false, false])
})

test('review: an empty href stays in the app and mixed-case external links opt out', async () => {
  await fixture(`<section>
    <a x-link href="">Empty</a><a x-link>None</a><a x-link rel="help ExTeRnAl" href="/app/new">Out</a>
  </section>` + routes)
  const clicks = await page.evaluate(() => {
    const result = []
    window.addEventListener('click', e => { result.push(e.defaultPrevented); e.preventDefault() })
    for (const el of document.querySelectorAll('section a')) el.click()
    return result
  })
  assert.deepEqual(clicks, [true, false, false])
  assert.deepEqual(await text('section [aria-current]'), ['Empty'])
})

test('review: an invalid generated link releases current state and routing', async () => {
  await fixture(routes)
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
    '<a id="bad" x-link="invalid" aria-current="page">Invalid</a>'))
  assert.equal(warnings.splice(0).length, 1)
  assert.equal(await page.$('#bad[aria-current]'), null)
  await page.$eval('#bad', el => el.setAttribute('href','/app'))
  assert.equal(await page.$('#bad[aria-current]'), null)
})

test('review: only eligible local links are current, including equivalent encoded paths', async () => {
  await fixture(`<section>
    <a x-link href="/app/caf%c3%a9">Café</a>
    <a x-link href="/app/caf%C3%A9" download>File</a>
    <a x-link href="/app/caf%C3%A9" target="_blank">Tab</a>
    <a x-link href="/app/caf%C3%A9" rel="external">Away</a>
    <a x-link href="` + base.replace('://', '://name@') + `/app/caf%C3%A9">Auth</a>
  </section>` + routes, '/app/caf%C3%A9')
  assert.deepEqual(await text('section [aria-current]'), ['Café'])
  await page.$eval('section a', el => el.setAttribute('download',''))
  assert.deepEqual(await text('section [aria-current]'), [])
})

test('v0.6: a conditional router can stay hidden until Back restores its route', async () => {
  await fixture(`<div x-if='route.path != "/app/new"'>` + routes + '</div><code x-text="route.path"></code>')
  await page.waitForSelector('h2')
  await go('/app/new')
  assert.equal(await page.$('main'), null)
  assert.deepEqual(await text('code'), ['/app/new'])
  await page.goBack()
  await page.waitForSelector('main h2')
  assert.deepEqual(await text('h2'), ['Welcome'])
  assert.deepEqual(await text('code'), ['/app'])
})

test('review 6: same-path navigation during insertion still binds the route view once', async () => {
  await page.evaluate(() => customElements.define('route-hook', class extends HTMLElement {
    connectedCallback() { HTMLX.navigate('/app#notes', { replace: true }) }
  }))
  await fixture(`<main x-router><template x-route="/app">
    <section x-state="count"><route-hook></route-hook><output x-text="count">unbound</output>
      <button x-increment="count">Add</button></section>
  </template></main>`)
  await click('button')
  assert.deepEqual(await text('output'), ['1'])
  assert.equal(await get('main','route.hash'), 'notes')
})

test('review 6: stopping prevents navigation from a disconnect callback', async () => {
  await page.evaluate(() => customElements.define('leave-hook', class extends HTMLElement {
    disconnectedCallback() { window.navigated = HTMLX.navigate('/other') }
  }))
  await fixture(`<main x-router>
    <template x-route="/app"><section><leave-hook></leave-hook></section></template>
    <template x-route="/other"><section>Other</section></template>
  </main>`)
  const result = await page.evaluate(() => {
    HTMLX.stop()
    return [window.navigated, location.pathname, document.querySelectorAll('main section').length]
  })
  assert.deepEqual(result, [false,'/app',0])
})

test('review 6: an unmatched replacement router retires old parameters', async () => {
  await fixture(routes, '/app/book')
  assert.deepEqual(await get('main', 'route.params'), {id:'book'})
  await page.$eval('main', host => {
    host.outerHTML = '<main x-router><template x-route="/other"><h2>Other</h2></template></main>'
  })
  assert.deepEqual(await get('main', 'route.params'), {})
  assert.equal(await get('main','route.path'), '/app/book')
})

import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { serve } from '../scripts/serve.mjs'
import { createQueueApi } from '../scripts/queue.mjs'

let server, base, browser, page, messages, calls, hold
const queue = createQueueApi()

// Use real HTTP for timeouts, cancellation, encoding and response parsing.
async function api(req, res, url) {
  let body = ''
  if (url.pathname.startsWith('/api/test') && req.method !== 'GET') {
    for await (const chunk of req) body += chunk
  }
  if (hold && hold.path === url.pathname) await hold.promise
  if (res.destroyed) return
  if (!url.pathname.startsWith('/api/test')) return queue(req, res, url)
  const params = url.searchParams
  const call = { method: req.method, headers: req.headers, path: url.pathname, query: [...params], body }
  calls.push(call)
  const value = params.get('value') ?? 'ready'
  const send = (data, type = 'application/json') => {
    if (params.get('format') === 'echo') res.setHeader('Access-Control-Allow-Origin', '*')
    res.writeHead(Number(params.get('code') ?? 200), {
      'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
    })
    res.end(data)
  }
  if (params.has('slow')) await pause(Number(params.get('slow')))
  switch (params.get('format')) {
    case 'broken': return send('{')
    case 'html': return send('<button x-state="n" x-increment="n" x-text="n"></button>', 'text/html')
    case 'blank': return send('  \n ', 'text/html')
    case 'template': return send('<template><script>window.bad = true</script></template>', 'text/html')
    case 'handler': return send('<b onclick="bad()">Bad</b>', 'text/html')
    case 'plain': return send(value, 'text/plain')
    case 'list': return send(JSON.stringify({ payload: { records: [{ title: '<b>Hi</b>' }] } }), 'application/vnd.api+json')
    case 'empty': return send('[]')
    case 'echo': return send(JSON.stringify(call))
    default: return send(JSON.stringify(value))
  }
}

before(async () => {
  if (process.env.HTMLX_SHOTS) await mkdir('responsive-shots', { recursive: true })
  server = serve(0, api)
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
  browser = await puppeteer.launch(process.env.CHROME
    ? { executablePath: process.env.CHROME } : { channel: 'chrome' })
})

after(async () => {
  await browser?.close()
  server?.close()
})

beforeEach(async () => {
  calls = []
  messages = []
  page = await browser.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => messages.push(error.message))
  page.on('console', msg => {
    if (msg.type() === 'warn' || (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource:'))) {
      messages.push(msg.text())
    }
  })
  assert.equal((await page.goto(base + '/counter.html')).status(), 200)
})
afterEach(async () => {
  hold?.resolve()
  hold = undefined
  await page.close()
  assert.deepEqual(messages, [])
})

async function fixture(html) {
  await page.evaluate(markup => {
    document.querySelector('link[rel=stylesheet]')?.remove()
    document.body.innerHTML = markup
  }, html)
}
const phase = (selector, value) => page.waitForSelector(selector + '[data-request="' + value + '"]')
const textAt = selector => page.$eval(selector, el => el.textContent)
const state = (selector, path) => page.$eval(selector, (el, name) => HTMLX.get(el, name), path)

test('GET exposes nested JSON to a list, shows progress and supports manual reload', async () => {
  hold = { path: '/api/test', ...Promise.withResolvers() }
  await fixture(`
    <section x-get="/api/test?format=list" x-delay="75" x-as="rows" x-pick="payload.records">
      <p x-loading>Loading</p><p x-error>Error</p><p x-success>Loaded</p>
      <div x-for="row in rows" x-text="row.title"></div>
      <button x-reload>Reload</button>
    </section>`)
  await phase('section', 'loading')
  assert.ok(await page.$eval('[x-loading]', node => !node.hidden))
  hold.resolve()
  await phase('section', 'success')
  assert.deepEqual(await page.$$eval('p', nodes => nodes.map(n => n.hidden)), [true, true, false])
  assert.equal(await textAt('div'), '<b>Hi</b>')
  assert.equal(await page.$('b'), null)
  assert.equal(calls.length, 1)
  await page.click('[x-reload]')
  await phase('section', 'success')
  assert.equal(calls.length, 2)
  assert.ok(await page.$eval('section', el => !el.hasAttribute('aria-busy')))
})

test('forms include successful controls, repeated query names and the clicked submitter', async () => {
  await fixture(`
    <form x-get="/api/test?format=echo" x-as="reply">
      <input name="q" value="café &amp; tea">
      <input name="tag" value="a"><input name="tag" value="b">
      <input disabled name="skip"><input name="action">
      <button name="sort" value="new">Send</button>
    </form>`)
  assert.equal(calls.length, 0)
  await page.click('button')
  await phase('form', 'success')
  const reply = await state('form', 'reply')
  assert.deepEqual(reply.query, [['format','echo'], ['q','café & tea'], ['tag','a'], ['tag','b'], ['action',''], ['sort','new']])
  assert.equal(reply.method, 'GET')
  assert.equal(reply.body, '')
  assert.equal(reply.headers['x-htmlx-request'], 'true')
})

test('JSON writes, encoded resource paths, multipart forms and no-content deletes', async () => {
  await fixture(`
    <main x-state="draft" x-value='{"id":"a/b ?","title":"One","count":2}'>
      <section x-state="reply" x-value="previous">
        <button x-put="/api/test/{draft.id}?format=echo" x-body="draft" x-as="reply">Put</button>
        <button x-patch="/api/test/{draft.id}?format=echo" x-body="draft.title" x-as="reply">Patch</button>
        <form x-post="/api/test?format=echo" x-as="reply" enctype="multipart/form-data">
          <input name="note" value="hello"><button name="mode" value="post">Post</button>
        </form>
        <button x-delete="/api/test?code=204" x-as="reply">Delete</button>
      </section>
    </main>`)
  for (const [selector, method] of [['[x-put]','PUT'], ['[x-patch]','PATCH'], ['form button','POST'], ['[x-delete]','DELETE']]) {
    await page.click(selector)
    await phase('[x-' + method.toLowerCase() + ']', 'success')
    assert.equal(calls.at(-1).method, method)
  }
  assert.equal(calls[0].path, '/api/test/a%2Fb%20%3F')
  assert.equal(calls[0].headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(calls[0].body), { id: 'a/b ?', title: 'One', count: 2 })
  assert.equal(calls[1].body, '"One"')
  assert.match(calls[2].headers['content-type'], /^multipart\/form-data; boundary=/)
  assert.match(calls[2].body, /name="note"\r\n\r\nhello/)
  assert.match(calls[2].body, /name="mode"\r\n\r\npost/)
  assert.equal((await state('section', 'reply')).method, 'POST')
})

test('non-2xx, malformed JSON, bad MIME and missing fields preserve prior state', async () => {
  for (const spec of ['?code=422', '?format=broken', '?format=plain', '?format=html', '?format=list" x-pick="unknown']) {
    await fixture(`<div x-state="items" x-value="saved" x-get="/api/test${spec}" x-as="items">
      <i x-error>Retry</i><b x-text="items"></b></div>`)
    await phase('div', 'error')
    assert.equal(await textAt('b'), 'saved')
    assert.equal(await page.$eval('i', el => el.hidden), false)
  }
  await fixture('<section x-get="/api/test?format=empty" x-as="data"><p x-empty>Empty</p></section>')
  await phase('section', 'empty')
  assert.equal(await page.$eval('p', el => el.hidden), false)
})

test('HTML responses activate new directives and support all insertion positions', async () => {
  for (const mode of ['innerHTML', 'outerHTML', 'beforebegin', 'afterbegin', 'beforeend', 'afterend']) {
    await fixture(`<main><a href="/missing" x-get="/api/test?format=html" x-target="#slot" x-swap="${mode}">Load</a>
      <div id="slot"><i>original</i></div></main>`)
    await page.click('a')
    await phase('a', 'success')
    await page.click('[x-increment]')
    assert.equal(await textAt('[x-increment]'), '1')
    const structure = await page.$eval('main', root => [...root.querySelectorAll('div,i,button')].map(el => el.tagName))
    assert.deepEqual(structure, {
      innerHTML: ['DIV','BUTTON'], outerHTML: ['BUTTON'], beforebegin: ['BUTTON','DIV','I'],
      afterbegin: ['DIV','BUTTON','I'], beforeend: ['DIV','I','BUTTON'], afterend: ['DIV','I','BUTTON'],
    }[mode])
    assert.equal(await page.$eval('button', el => el.parentElement.tagName),
      ['innerHTML','afterbegin','beforeend'].includes(mode) ? 'DIV' : 'MAIN')
  }
  await fixture('<p>Remove me</p><button x-delete="/api/test?code=204" x-target="p" x-swap="delete">Delete</button>')
  await page.click('button')
  await phase('button', 'success')
  assert.equal(await page.$('p'), null)
})

test('HTML targets reject a JSON response, inline handlers and scripts in templates', async () => {
  for (const format of ['list','handler','template']) {
    await fixture(`<section x-get="/api/test?format=${format}" x-target="aside"></section><aside>keep</aside>`)
    await phase('section', 'error')
    assert.equal(await textAt('aside'), 'keep')
    if (format === 'handler') {
      // Chrome can report the page CSP while parsing the rejected template.
      messages = messages.filter(message => !message.startsWith('Executing inline event handler violates'))
    }
  }
})

test('a later GET wins across controls writing the same field', async () => {
  await fixture(`
    <main x-state="model" x-value='{"text":"before"}'>
      <button id="slow" x-get="/api/test?slow=240&value=older" x-as="model.text"></button>
      <button id="fast" x-get="/api/test?value=newer" x-as="model.text"></button>
      <span x-text="model.text"></span>
    </main>`)
  const started = page.waitForRequest(req => req.url().includes('slow=240'))
  await page.evaluate(() => document.getElementById('slow').click())
  await started
  await page.evaluate(() => document.getElementById('fast').click())
  await phase('#fast', 'success')
  await pause(260)
  assert.equal(await textAt('span'), 'newer')
  assert.equal(await page.$eval('#slow', node => node.hasAttribute('aria-busy')), false)
})

test('changing an input debounces requests, checks guards and uses current x-model', async () => {
  await fixture(`
    <div x-state="term" x-value="">
      <input x-model="term" x-get="/api/test/{term}?format=echo" x-as="data"
             x-on="input" x-delay="60" x-when="term">
    </div>`)
  await page.$eval('input', el => {
    for (const value of ['a','ab','','abc']) {
      el.value = value
      el.dispatchEvent(new InputEvent('input'))
    }
  })
  await phase('input','success')
  assert.deepEqual(calls.map(call => call.path), ['/api/test/abc'])
})

test('cancellation, timeout, removal and stop prevent pending results from committing', async () => {
  for (const action of ['cancel','timeout','remove','stop']) {
    hold = { path: '/api/test/' + action, ...Promise.withResolvers() }
    const url = base + hold.path
    const started = page.waitForRequest(url)
    const canceled = new Promise(resolve => {
      function failed(req) {
        if (req.url() !== url) return
        page.off('requestfailed', failed)
        resolve(req.failure()?.errorText)
      }
      page.on('requestfailed', failed)
    })
    await fixture(`
      <main x-state="value" x-value="old">
        <section x-get="${hold.path}" x-as="value" x-timeout="${action === 'timeout' ? 300 : 0}">
          <button x-cancel>Cancel</button>
        </section>
        <p x-text="value"></p>
      </main>`)
    await started
    if (action !== 'timeout') await phase('section','loading')
    await page.evaluate(action => {
      if (action === 'cancel') document.querySelector('button').click()
      if (action === 'remove') document.querySelector('section').remove()
      if (action === 'stop') HTMLX.stop()
    }, action)
    if (action === 'timeout') await phase('section','error')
    hold.resolve()
    assert.equal(await Promise.race([canceled, pause(3000, 'request was not canceled', { ref: false })]), 'net::ERR_ABORTED')
    assert.equal(await textAt('p'), 'old')
    assert.equal(await page.$('[aria-busy=true]'), null)
  }
})

test('duplicate clicks send a write only once while the first is pending', async () => {
  await fixture('<button x-post="/api/test?slow=90" x-as="value">Submit</button>')
  await page.$eval('button', el => { el.click(); el.click() })
  await phase('button','success')
  assert.equal(calls.length, 1)
})

test('record queue demo searches JSON, handles failures and updates live HTML at every width', async () => {
  async function check(view) {
    for (const width of [320, 375, 449, 513, 768, 865, 1024, 1280]) {
      await page.setViewport({ width, height: 850 })
      const result = await page.evaluate(() => {
        const root = document.documentElement
        const clipped = [...document.querySelectorAll('button, input, a, pre, summary')].filter(el => {
          if (!el.getClientRects().length) return false
          const rect = el.getBoundingClientRect()
          return !rect.width || rect.left < 0 || rect.right > root.clientWidth ||
            (el.tagName === 'PRE' && el.scrollWidth > el.clientWidth)
        })
        return [root.clientWidth, root.scrollWidth <= root.clientWidth, clipped.map(el => el.outerHTML)]
      })
      assert.deepEqual(result, [width, true, []], view + ' at ' + width)
      if (process.env.HTMLX_SHOTS && [320,449,865,1280].includes(width)) {
        await page.screenshot({ path: 'responsive-shots/catalog-' + view + '-' + width + '.png', fullPage: true })
      }
    }
  }
  const search = value => page.$eval('input', (el, value) => {
    el.value = value
    el.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }, value)
  const titles = selector => page.$$eval(selector + ' strong', nodes => nodes.map(el => el.textContent))

  assert.equal((await page.goto(base + '/requests.html')).status(), 200)
  await phase('.catalog', 'success')
  await phase('.player', 'success')
  assert.equal((await titles('.catalog')).length, 4)
  await page.waitForSelector('#queue .empty')
  await check('initial')
  await page.click('[x-post]')
  await page.waitForSelector('#queue [x-delete]')
  await page.click('.catalog li:nth-of-type(2) [x-post]')
  await page.waitForSelector('#queue li:nth-child(2)')
  assert.deepEqual(await titles('#queue'), ['Night Bus', 'Orange Grove'])
  await page.click('summary')
  await check('open')
  await page.click('summary')

  hold = { path: '/api/tracks', ...Promise.withResolvers() }
  await search('nothing')
  await phase('form', 'loading')
  await check('loading')
  await page.click('[x-cancel]')
  hold.resolve()
  assert.equal(await page.$('form[aria-busy]'), null)
  assert.equal((await titles('.catalog')).length, 4)
  await page.click('.search button')
  await phase('form', 'empty')
  assert.deepEqual(await titles('.catalog'), [])
  await check('empty')
  await page.click('[name=fail]')
  await phase('form', 'error')
  await check('error')
  await page.click('form [x-error] [x-reload]')
  await phase('form', 'empty')
  await search('Echo')
  await phase('form', 'success')
  assert.deepEqual(await titles('.catalog'), ['Night Bus', 'Violet Hour'])
  await page.click('#queue [x-delete]')
  await page.waitForFunction(() => document.querySelectorAll('#queue li').length === 1)
  assert.deepEqual(await titles('#queue'), ['Orange Grove'])
  await page.click('.player .tools [x-delete]')
  await page.waitForSelector('#queue .empty')
  await page.click('.player .tools [x-reload]')
  await phase('.player', 'success')
  assert.deepEqual(await titles('#queue'), [])
})

test('the guide request sample works with the demo API', async () => {
  const manual = await readFile('GUIDE.md', 'utf8')
  const sample = manual.match(/## Requests[\s\S]*?```html\r?\n([\s\S]*?)```/)[1]
  await fixture(sample)
  await phase('section', 'success')
  await page.type('input', 'Echo')
  await phase('form', 'success')
  assert.deepEqual(await page.$$eval('li span', els => els.map(el => el.textContent)), ['Night Bus', 'Violet Hour'])
  await page.click('li button')
  await page.waitForSelector('#queue [x-delete]')
  assert.equal(await textAt('#queue strong'), 'Night Bus')
  await page.click('#queue button')
  await page.waitForSelector('#queue .empty')
})

test('an HTML response cannot update a different element reusing a removed target ID', async () => {
  hold = { path: '/api/test', ...Promise.withResolvers() }
  const started = page.waitForRequest(req => req.url().includes('format=html'))
  await fixture('<div x-get="/api/test?format=html" x-target="#slot"></div><aside id="slot"></aside>')
  await started
  await page.$eval('aside', el => { el.outerHTML = '<aside id="slot">replacement</aside>' })
  hold.resolve()
  await page.waitForFunction(() => !document.querySelector('div').hasAttribute('aria-busy'))
  assert.equal(await textAt('aside'), 'replacement')
})

test('a request can update its own contents, leave markup unchanged or use status alone', async () => {
  await fixture(`
    <section x-get="/api/test?format=html" x-target="this">fallback</section>
    <div x-get="/api/test" x-target="this" x-swap="none">keep</div>
    <article x-get="/api/test?code=204"><b x-success hidden>Saved</b></article>`)
  for (const el of ['section', 'div', 'article']) await phase(el, 'success')
  assert.equal(await textAt('section button'), '0')
  assert.equal(await textAt('div'), 'keep')
  assert.equal(await page.$eval('b', el => el.hidden), false)
})

test('a late read of a parent object cannot overwrite a newer field response', async () => {
  hold = { path: '/api/test/parent', ...Promise.withResolvers() }
  const started = page.waitForRequest(req => req.url().includes('/api/test/parent'))
  await fixture(`
    <main x-state="record" x-value='{"title":"original"}'>
      <section x-get="/api/test/parent?format=list" x-as="record"></section>
      <button x-get="/api/test/title?value=new" x-as="record.title">Change title</button>
    </main>`)
  await started
  await page.click('button')
  await phase('button', 'success')
  hold.resolve()
  await page.waitForFunction(() => !document.querySelector('section').hasAttribute('aria-busy'))
  assert.deepEqual(await state('main', 'record'), { title: 'new' })
})

test('a second origin can read permitted JSON but cannot send writes or insert fragments', async () => {
  const remote = serve(0, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'demo=test; Path=/' })
    res.end(`<!doctype html><link rel="icon" href="data:,"><script src="/dist/htmlx.min.js" defer></script>
      <section x-get="${base}/api/test?format=echo" x-as="reply"></section>
      <aside x-get="${base}/api/test?format=html" x-target="this">Local</aside>
      <button x-post="${base}/api/test" x-as="reply">Submit</button>`)
  })
  try {
    await once(remote, 'listening')
    const origin = 'http://127.0.0.1:' + remote.address().port
    await page.goto(origin + '/api/page')
    await phase('section', 'success')
    await phase('aside', 'error')
    await page.click('button')
    await phase('button', 'error')
    const reply = await state('section', 'reply')
    assert.equal(reply.headers.origin, origin)
    assert.equal(reply.headers.cookie, undefined)
    assert.equal(reply.headers['x-htmlx-request'], undefined)
    assert.equal(await textAt('aside'), 'Local')
    assert.deepEqual(calls.map(call => call.method), ['GET'])
    assert.equal(messages.length, 2)
    for (const message of messages) assert.match(message, /Only JSON reads can cross origins/)
    messages = []
  } finally {
    remote.close()
  }
})

test('review: a pending HTML read cannot resurrect a deleted row or interrupt its deletion', async () => {
  for (const first of ['read', 'write']) {
    hold = { path: '/api/test/' + first, ...Promise.withResolvers() }
    const started = page.waitForRequest(req => req.url().includes(hold.path))
    await fixture(`
      <button x-get="/api/test/read?format=html" x-target="#list">Reload</button>
      <button x-delete="/api/test/write?code=204" x-target="#item" x-swap="delete">Remove</button>
      <section id="list"><p id="item">Old</p><i>Keep</i></section>`)
    await page.click(first === 'read' ? '[x-get]' : '[x-delete]')
    await started
    await page.click(first === 'read' ? '[x-delete]' : '[x-get]')
    if (first === 'read') await phase('[x-delete]', 'success')
    hold.resolve()
    await page.waitForFunction(() => !document.querySelector('[aria-busy]'))
    assert.equal(await textAt('#list'), 'Keep')
    assert.equal(await page.$('[x-get][data-request]'), null)
  }
})

test('review: changing unrelated attributes keeps local results and avoids redundant loads', async () => {
  await fixture(`
    <main x-state="visible" x-value="true">
      <button x-post="/api/test?format=echo" x-as="reply"><span x-text="reply.method"></span></button>
      <section x-get="/api/test?format=list" x-as="rows" x-pick="payload.records">
        <p x-for="row in rows" x-key="row.title" x-text="row.title"></p>
      </section>
    </main>`)
  await phase('section', 'success')
  await page.$eval('button', el => el.click())
  await phase('button', 'success')
  await page.evaluate(() => {
    window.row = document.querySelector('p')
    document.querySelector('main').setAttribute('x-show', 'visible')
  })
  assert.equal(await textAt('span'), 'POST')
  assert.equal(await page.evaluate(() => window.row === document.querySelector('p')), true)
  await page.$eval('button', el => el.setAttribute('x-delay', '50'))
  assert.equal((await state('button', 'reply')).method, 'POST')
  await page.$eval('section', el => el.setAttribute('x-timeout', '5000'))
  assert.equal(await textAt('p'), '<b>Hi</b>')
  await phase('section', 'success')
  assert.equal(calls.length, 2)
  await page.evaluate(() => { document.querySelector('button').removeAttribute('x-post') })
  assert.equal(await state('button', 'reply'), undefined)
  assert.match(messages.shift(), /Unknown state "reply.method"/)
})

test('review: empty HTML shows x-empty while no-content and element-only responses succeed', async () => {
  await fixture(`
    <section x-get="/api/test?format=blank" x-target="#dest">
      <span x-empty>Nothing</span><span x-success>Success</span>
      <div id="dest">Previous</div>
    </section>`)
  await page.waitForFunction(() => !document.querySelector('section').hasAttribute('aria-busy'))
  assert.equal(await page.$eval('section', el => el.dataset.request), 'empty')
  assert.deepEqual(await page.$$eval('span', els => els.map(el => el.hidden)), [false,true])
  assert.equal((await textAt('#dest')).trim(), '')
  await page.$eval('section', el => el.setAttribute('x-get', '/api/test?code=205'))
  await phase('section', 'success')
  await page.$eval('section', el => el.setAttribute('x-get', '/api/test?format=html'))
  await phase('section', 'success')
  assert.equal(await textAt('#dest button'), '0')
})

test('review: forms respect enctype and the submitter override, Accept matches the expected response', async () => {
  await fixture(`
    <form x-post="/api/test?format=echo" x-as="out">
      <input name="enctype" value="A &amp; B">
      <input name="tag" value="one"><input name="tag" value="two">
      <button id="url">Send</button>
      <button id="multi" formenctype="multipart/form-data">Upload</button>
      <button id="plain" formenctype="text/plain">Plain text</button>
    </form>
    <button x-state="draft" x-value="true" x-post="/api/test" x-body="draft" id="save">Save</button>
    <button id="del" x-delete="/api/test?code=204" x-target="aside" x-swap="delete">Remove</button>
    <aside></aside>`)
  for (const selector of ['#url','#multi','#plain','#save','#del']) {
    await page.click(selector)
    await phase(['#save','#del'].includes(selector) ? selector : 'form', 'success')
  }
  assert.match(calls[0].headers['content-type'], /^application\/x-www-form-urlencoded/)
  assert.equal(calls[0].body, 'enctype=A+%26+B&tag=one&tag=two')
  assert.equal(calls[0].headers.accept, 'application/json')
  assert.match(calls[1].headers['content-type'], /^multipart\/form-data; boundary=/)
  assert.match(calls[2].headers['content-type'], /^text\/plain/)
  assert.equal(calls[2].body, 'enctype=A & B\r\ntag=one\r\ntag=two\r\n')
  assert.equal(calls[3].headers.accept, '*/*')
  assert.equal(calls[4].headers.accept, '*/*')
})

test('editing a keyed row supersedes its list read, while unrelated sibling fields load independently', async () => {
  hold = { path: '/api/test/list', ...Promise.withResolvers() }
  const started = page.waitForRequest(req => req.url().includes('/api/test/list'))
  await fixture(`
    <main x-state="todos" x-value='[{"id":1,"title":"old","note":"old"}]'>
      <section x-get="/api/test/list?format=empty" x-as="todos"></section>
      <div x-for="todo in todos" x-key="todo.id">
        <button x-patch="/api/test/{todo.id}?value=new" x-as="todo.title">Save</button>
        <button x-get="/api/test/note?value=note" x-as="todo.note">Load note</button>
      </div>
    </main>`)
  await started
  await page.evaluate(() => {
    document.querySelector('[x-patch]').click()
    document.querySelector('button[x-get]').click()
  })
  await phase('[x-patch]', 'success')
  await phase('button[x-get]', 'success')
  hold.resolve()
  assert.equal(await page.$('section[aria-busy]'), null)
  assert.deepEqual(await state('main', 'todos'), [{ id: 1, title: 'new', note: 'note' }])
})

test('rebound requests follow a new URL or outer state and discard local results on unmount', async () => {
  await fixture(`
    <main x-state="id" x-value="one">
      <section x-get="/api/test?value={id}" x-as="reply"><p x-text="reply"></p></section>
      <button x-post="/api/test" x-as="reply">Send</button>
    </main>
    <aside x-state="reply" x-value="outer"></aside>`)
  await phase('section', 'success')
  assert.equal(await textAt('p'), 'one')
  await page.$eval('main', el => el.setAttribute('x-value', 'two'))
  await phase('section', 'success')
  assert.equal(await textAt('p'), 'two')
  await page.click('button')
  await phase('button', 'success')
  assert.equal(await state('button', 'reply'), 'ready')
  await page.evaluate(() => document.querySelector('aside').append(document.querySelector('button')))
  assert.equal(await state('button', 'reply'), 'outer')
  await page.evaluate(() => {
    window.removed = document.querySelector('button')
    window.removed.remove()
  })
  await page.evaluate(() => document.querySelector('main').append(window.removed))
  assert.deepEqual(await state('button', 'reply'), [])
})

test('a real file selects multipart encoding even when the form has no enctype', async () => {
  await fixture(`
    <form x-post="/api/test?format=echo" x-as="reply">
      <input type="file" name="file"><button>Send file</button>
    </form>`)
  await page.$eval('input', el => {
    const files = new DataTransfer()
    files.items.add(new File(['track data'], 'demo.txt', { type: 'text/plain' }))
    el.files = files.files
  })
  await page.click('button')
  await phase('form', 'success')
  assert.match(calls[0].headers['content-type'], /^multipart\/form-data; boundary=/)
  assert.match(calls[0].body, /name="file"; filename="demo.txt"/)
  assert.match(calls[0].body, /track data/)
})

test('v0.6: a custom event request validates the form before sending and can retry after correction', async () => {
  await fixture(`<form x-post="/api/test?format=echo" x-as="reply" x-on="htmlx:save" x-validate>
    <input name="code" pattern="[A-Z]{2}" required>
    <button type="button" x-emit="save">Save</button>
    <p x-success>Sent</p>
  </form>`)
  await page.type('input', 'ab')
  await page.click('button')
  assert.equal(await page.$('form[data-request]'), null)
  assert.equal(await page.evaluate(() => document.activeElement.name), 'code')
  await page.$eval('input', el => { el.value = 'AB' })
  await page.click('button')
  await phase('form','success')
  assert.deepEqual(calls.map(call => call.body), ['code=AB'])
  assert.equal(await state('form','reply.body'), 'code=AB')
})

test('v0.6: invalid submit is blocked, a native draft submitter can bypass validation', async () => {
  await fixture(`<form x-post="/api/test" x-validate>
    <input required name="email" type="email">
    <button>Submit</button><button name="draft" value="yes" formnovalidate>Save draft</button>
  </form>`)
  await page.click('button')
  assert.equal(await page.$('form[data-request]'), null)
  await page.click('button[name=draft]')
  await phase('form', 'success')
  assert.deepEqual(calls.map(call => call.body), ['email=&draft=yes'])
})

test('v0.6: x-validate without a form fails closed and removal allows a new request', async () => {
  await fixture(`<button x-post="/api/test" x-validate>Go</button>`)
  await page.click('button')
  assert.equal(await page.$('button[data-request]'), null)
  assert.match(messages.shift(), /needs an associated form/)
  await page.$eval('button', el => el.removeAttribute('x-validate'))
  await page.click('button')
  await phase('button', 'success')
  assert.equal(calls.length, 1)
})

test('v0.6: invalid input cancels an earlier pending read without scheduling another', async () => {
  hold = { path: '/api/test/find', ...Promise.withResolvers() }
  await fixture(`<form><input required name="q" x-validate x-get="/api/test/find" x-on="input" x-as="results"></form>`)
  const first = page.waitForRequest(r => r.url().includes('/api/test/find?q=a'))
  await page.type('input', 'a')
  await first
  await page.keyboard.press('Backspace')
  const busy = await page.$eval('input', el => el.getAttribute('data-request'))
  hold.resolve()
  assert.equal(busy, null)
  assert.deepEqual(await state('input', 'results'), [])
})

test('watched GETs read the latest parameters, coalesce and respect guards and reload', async () => {
  await fixture(`<main x-state="s" x-value='{"q":"start","page":1,"open":true}'>
    <section x-get="/api/test?q={s.q}&amp;p={s.page}&amp;format=echo" x-as="data"
      x-watch="s.q,s.page,s.open" x-delay="40" x-when="s.open">
      <button x-reload></button>
    </section>
  </main>`)
  await phase('section','success')
  assert.equal(calls.length,1)
  await page.$eval('main', el => {
    HTMLX.set(el,'s.q','A & B')
    HTMLX.set(el,'s.page',2)
  })
  await phase('section','success')
  assert.equal(calls.length,2)
  assert.deepEqual(calls[1].query.slice(0,2),[['q','A & B'],['p','2']])
  await page.$eval('main', el => {
    HTMLX.set(el,'s.q','pending')
    HTMLX.set(el,'s.open',false)
  })
  await page.click('[x-reload]')
  assert.equal(calls.length,2)
  await page.$eval('main',el=>HTMLX.set(el,'s.open',true))
  await phase('section','success')
  await page.click('[x-reload]')
  await phase('section','success')
  assert.equal(calls.length,4)
})

test('watched reads supersede stale responses, support explicit triggers and cancel before dispatch', async () => {
  hold = { path: '/api/test/first', ...Promise.withResolvers() }
  await fixture(`<main x-state="q" x-value="idle">
    <section x-get="/api/test/{q}?value={q}" x-watch="q" x-on="click" x-as="value">
      <button x-cancel></button>
    </section>
  </main>`)
  assert.equal(calls.length,0)
  const first = page.waitForRequest(req=>req.url().includes('/api/test/first'))
  await page.$eval('main', el=>HTMLX.set(el,'q','first'))
  await first
  await page.$eval('main', el=>HTMLX.set(el,'q','second'))
  await phase('section','success')
  hold.resolve()
  await page.$eval('main', el=>{
    HTMLX.set(el,'q','third')
    el.querySelector('button').click()
  })
  assert.equal(await state('section','value'),'second')
  assert.deepEqual(calls.map(call=>call.path),['/api/test/second'])
  await page.$eval('section',el=>el.click())
  await phase('section','success')
  assert.equal(await state('section','value'),'third')
})

test('watched network feedback loops stop across asynchronous responses', async () => {
  await fixture(`<main x-state="s" x-value='{"a":"a","b":"b"}'>
    <i x-watch="s.a" x-get="/api/test?value=one" x-as="s.b" x-on="click"></i>
    <b x-watch="s.b" x-get="/api/test?value=two" x-as="s.a" x-on="click"></b>
  </main>`)
  await page.$eval('main', el=>HTMLX.set(el,'s.a','new'))
  await phase('b','success')
  assert.deepEqual(await state('main','s'),{a:'two',b:'one'})
  assert.match(messages.shift(),/cycle/)
  assert.equal(calls.length,2)
})

test('optimistic writes preview a captured body, commit server JSON and keep newer drafts', async () => {
  hold = { path: '/api/test/save', ...Promise.withResolvers() }
  await fixture(`<main x-state="s" x-value='{"draft":"Tentative","saved":"Previous","another":0}' x-persist="session:pending">
    <button x-patch="/api/test/save?value=Canonical" x-body="s.draft" x-as="s.saved" x-optimistic>Save</button>
    <output x-text="s.saved"></output>
  </main>`)
  await page.click('button')
  await phase('button','loading')
  assert.equal(await textAt('output'),'Tentative')
  await page.$eval('main',el=>{
    HTMLX.set(el,'s.draft','Another draft')
    HTMLX.set(el,'s.another',2)
    el.querySelector('button').click()
  })
  const stored = () => page.evaluate(()=>JSON.parse(sessionStorage.getItem('htmlx:pending')))
  assert.deepEqual(await stored(),{draft:'Another draft',saved:'Previous',another:2})
  hold.resolve()
  await phase('button','success')
  assert.equal(await textAt('output'),'Canonical')
  assert.deepEqual(calls.map(call=>call.body),['"Tentative"'])
  assert.equal((await stored()).saved,'Canonical')
})

test('optimistic literals, object references and no-content replies support concurrent sibling writes', async () => {
  hold = { path: '/api/test/slow', ...Promise.withResolvers() }
  await fixture(`<main x-state="s" x-value='{"flag":false,"copy":null,"draft":{"name":"Aya"}}'>
    <button id="a" x-put="/api/test/slow?code=204" x-as="s.flag" x-optimistic="true">Flag</button>
    <button id="b" x-post="/api/test?code=205" x-as="s.copy" x-optimistic="{s.draft}">Copy</button>
  </main>`)
  await page.click('#a')
  await page.click('#b')
  await phase('#b','success')
  assert.equal(await state('main','s.flag'),true)
  assert.deepEqual(await state('main','s.copy'),{name:'Aya'})
  hold.resolve()
  await phase('#a','success')
  assert.equal(await state('main','s.flag'),true)
})

test('failed HTTP, invalid JSON and timeout restore the previous value', async () => {
  for (const query of ['code=409','format=broken','slow=400']) {
    await fixture(`<main x-state="n" x-value="4">
      <button x-post="/api/test?` + query + `" x-as="n" x-optimistic="99" x-timeout="` +
        (query.startsWith('slow') ? 30 : 8000) + `">Save</button>
    </main>`)
    const immediate = await page.$eval('button',el=>{ el.click(); return HTMLX.get(el,'n') })
    assert.equal(immediate,99)
    await phase('button','error')
    assert.equal(await state('main','n'),4)
  }
})

test('cancel, removal and stop discard previews before they reach storage', async () => {
  await fixture(`<main x-state="s" x-value='"old"' x-persist="session:pending">
    <section x-delete="/api/test" x-as="s" x-delay="5000" x-optimistic="null"><button x-cancel></button></section>
  </main>`)
  for (const action of ['cancel','remove','stop']) {
    const preview = await page.$eval('section',el=>{ el.click(); return HTMLX.get(el,'s') })
    assert.equal(preview,null)
    await page.$eval('section',(el,action)=>{
      if (action === 'cancel') el.querySelector('button').click()
      if (action === 'remove') { el.remove(); queueMicrotask(()=>document.querySelector('main').append(el)) }
      if (action === 'stop') { HTMLX.stop(); HTMLX.start() }
    },action)
    assert.equal(await state('main','s'),'old')
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('htmlx:pending')),null)
  }
  assert.equal(calls.length,0)
})

test('late success and failure leave a superseding edit alone, even if the value changes back', async () => {
  for (const code of [200,409]) {
    hold = { path: '/api/test', ...Promise.withResolvers() }
    await fixture(`<main x-state="n" x-value="4">
      <button x-put="/api/test?code=` + code + `" x-as="n" x-optimistic="8"></button>
    </main>`)
    await page.$eval('button',el=>{
      el.click()
      HTMLX.set(el,'n',6)
      HTMLX.set(el,'n',8)
    })
    hold.resolve()
    await phase('button',code === 200 ? 'success' : 'error')
    assert.equal(await state('main','n'),8)
  }
})

test('a rollback follows the original row key and skips a removed row with a lookalike neighbor', async () => {
  await fixture(`<main x-state="rows" x-value='[{"id":1,"n":1},{"id":2,"n":7}]'>
    <section x-for="row in rows" x-key="row.id" x-attr="data-id:row.id" x-delete="/api/test" x-as="row.n"
      x-optimistic="7" x-delay="5000"><button x-cancel></button></section>
  </main>`)
  await page.$eval('section',el=>el.click())
  await page.$eval('main',el=>HTMLX.set(el,'rows',[...HTMLX.get(el,'rows')].reverse()))
  await page.click('[data-id="1"] button')
  assert.deepEqual(await state('main','rows'),[{id:2,n:7},{id:1,n:1}])
  await page.$eval('[data-id="1"]',el=>{
    el.click()
    HTMLX.set(el,'rows',[{id:2,n:7},{id:3,n:7}])
  })
  assert.deepEqual(await state('main','rows'),[{id:2,n:7},{id:3,n:7}])
  assert.equal(calls.length,0)
})

test('invalid watch and optimistic combinations fail before the network or a state change', async () => {
  await fixture(`<main x-state="n" x-value="5">
    <i x-watch="n" x-get="/api/test" x-as="n"></i>
    <button x-watch="n" x-post="/api/test"></button>
    <button x-get="/api/test" x-as="n" x-optimistic="7"></button>
    <button x-patch="/api/test" x-as="n" x-optimistic></button>
    <button x-delete="/api/test" x-as="unknown" x-optimistic="false"></button>
    <button x-put="/api/test" x-target="main" x-optimistic="true"></button>
  </main>`)
  await page.$$eval('button', buttons=>buttons.forEach(button=>button.click()))
  assert.equal(await state('main','n'),5)
  assert.equal(messages.splice(0).length,6)
  assert.equal(calls.length,0)
})

test('the member card checks handles, previews saves and rolls back without losing the draft', async () => {
  const viewport = async (stage) => {
    for (const width of [320,375,449,768,897,1024,1280]) {
      await page.setViewport({width,height:900})
      const clipped = await page.evaluate(() => {
        const root = document.documentElement
        const elements = document.querySelectorAll('article,.recipient,button,summary,pre,.serial,fieldset,label,header>a')
        return [root.clientWidth,root.scrollWidth,Array.from(elements).filter(el=>{
          if (!el.getClientRects().length) return false
          const rect = el.getBoundingClientRect()
          return rect.left < 0 || rect.right > root.clientWidth || el.scrollWidth > el.clientWidth + 1
        }).map(el=>el.outerHTML.slice(0,60))]
      })
      assert.deepEqual(clipped,[width,width,[]],stage+' '+width+' '+JSON.stringify(clipped))
      if (process.env.HTMLX_SHOTS && [320,449,897,1280].includes(width) && ['open','error'].includes(stage)) {
        await page.screenshot({path:'responsive-shots/member-'+stage+'-'+width+'.png',fullPage:true})
      }
    }
  }
  const edit = (selector,value) => page.$eval(selector,(input,next)=>{
    input.value = next
    input.dispatchEvent(new InputEvent('input',{bubbles:true}))
  },value)
  const saved = () => state('main','member')
  const image = () => page.$eval('.stamp img', async img=>{ await img.decode(); return img.getAttribute('src') })
  assert.equal((await page.goto(base+'/member.html')).status(),200)
  await phase('#availability','success')
  assert.equal(await image(),'prints/sidi.svg')
  await page.click('summary')
  await viewport('open')
  for (const invalid of ['..','club']) {
    await edit('#handle',invalid)
    assert.ok(await page.$eval('.save',el=>el.disabled))
    await phase('#availability','success')
    assert.ok(await page.$eval('#availability .taken',el=>!el.hidden))
    await page.$eval('form',el=>el.requestSubmit())
    assert.equal(await page.$('form[data-request]'),null)
  }
  await viewport('taken')
  await edit('#handle','NOUR_26')
  await edit('#name','Nour')
  await page.click('[value=fuji]')
  await phase('#availability','success')
  assert.equal(await page.$eval('.save',el=>el.disabled),false)
  assert.equal(await image(),'prints/sidi.svg')
  await page.click('.save')
  await phase('form','loading')
  assert.equal(await image(),'prints/fuji.svg')
  await page.click('[x-cancel]')
  assert.equal(await image(),'prints/sidi.svg')
  assert.equal(await state('form','draft.cover'),'fuji')
  await page.click('.save')
  await phase('form','success')
  assert.deepEqual(await saved(),{name:'Nour',handle:'nour_26',cover:'fuji'})
  await viewport('success')

  // Hold this response in Chrome until every pending layout has been checked.
  await page.setRequestInterception(true)
  const pending = page.waitForRequest(req => req.url().includes('/api/member?fail=true'))
  page.on('request',request => {
    if (!request.url().includes('/api/member?fail=true')) void request.continue()
  })
  await page.click('.simulate input')
  await page.click('[value=arch]')
  await edit('#name','M'.repeat(32))
  await page.click('.save')
  await phase('form','loading')
  const request = await pending
  assert.equal(await image(),'prints/arch.svg')
  await viewport('loading')
  await request.continue()
  await phase('form','error')
  assert.equal(await image(),'prints/fuji.svg')
  assert.equal((await saved()).name,'Nour')
  assert.equal(await state('form','draft.cover'),'arch')
  await viewport('error')
})

test('guide watched filters, handle lookup and optimistic form run as written', async () => {
  const manual = await readFile('GUIDE.md','utf8')
  const section = manual.split('## Watch state changes')[1].split('## Routing and shared state')[0]
  const [filters, handle, form] = [...section.matchAll(/```html\r?\n([\s\S]*?)```/g)].map(match=>match[1])
  await fixture(filters)
  assert.equal(await textAt('output'),'3')
  await page.select('select','print')
  assert.equal(await textAt('output'),'1')
  await fixture(handle)
  await phase('div','success')
  assert.equal(await textAt('[x-success]'),'@lina is available.')
  await page.$eval('input', input=>{
    input.value = 'club'
    input.dispatchEvent(new Event('input'))
  })
  await phase('div','success')
  assert.match(await textAt('[x-success]'),/taken/)
  await fixture(form)
  await page.type('input',' B')
  await page.click('button')
  await phase('form','loading')
  assert.equal(await textAt('strong'),'Lina B')
  await phase('form','success')
  assert.equal(await textAt('strong'),'Lina B')
})

test('phase ten review: equal local edits, resets and parent replacements supersede outstanding saves', async () => {
  await fixture(`<main>
    <div id="flag" x-state="flag" x-value="false" x-persist="session:flag">
      <section x-post="/api/test" x-delay="20000" x-as="flag" x-optimistic="true"><button x-cancel></button></section>
      <button x-set="flag" x-to="true"></button>
    </div>
    <div id="counter" x-state="n" x-value="10" x-persist="session:n">
      <section x-post="/api/test" x-delay="20000" x-as="n" x-optimistic="10"><button x-cancel></button></section>
      <button x-reset="n"></button>
    </div>
    <div id="item" x-state="item" x-value='{"done":false,"n":1}' x-persist="session:item">
      <section x-post="/api/test" x-delay="20000" x-as="item.done" x-optimistic="true"><button x-cancel></button></section>
      <button x-set="item" x-to='{"done":true,"n":2}'></button>
    </div>
  </main>`)
  const snapshot = await page.evaluate(()=>{
    const values = () => ['flag','n','item'].map(key=>JSON.parse(sessionStorage.getItem('htmlx:'+key)))
    HTMLX.set(document.querySelector('#counter'),'n',5)
    document.querySelectorAll('section').forEach(el=>el.click())
    const pending = values()
    document.querySelectorAll('div > button').forEach(el=>el.click())
    const edited = values()
    document.querySelectorAll('[x-cancel]').forEach(el=>el.click())
    return [pending,edited,values()]
  })
  const expected = [true,null,{done:true,n:2}]
  assert.deepEqual(snapshot, [[null,5,null],expected,expected])
  assert.equal(await state('#flag','flag'),true)
  assert.equal(await state('#counter','n'),10)
  assert.deepEqual(await state('#item','item'),{done:true,n:2})
})

test('phase ten review: an explicit equal HTMLX.set also defeats a late canonical response', async () => {
  hold = {path:'/api/test',...Promise.withResolvers()}
  await fixture(`<button x-state="saved" x-value="old" x-put="/api/test?value=canonical"
      x-as="saved" x-optimistic="mine"></button>`)
  await page.$eval('button',el=>{ el.click(); HTMLX.set(el,'saved','mine') })
  hold.resolve()
  await phase('button','success')
  assert.equal(await state('button','saved'),'mine')
})

test('phase ten review: a failed optimistic request cannot start a retry loop through rollback', async () => {
  // Bound the number of requests even if cycle detection regresses.
  await fixture(`<main x-state="a" x-value="0"><div x-state="b" x-value="0">
    <section x-on="htmlx:go" x-when="a < 6" x-post="/api/test?code=500" x-as="b" x-optimistic="1">
      <span x-watch="a" x-emit="go" x-from="a"></span>
    </section>
    <i x-watch="b" x-increment="a"></i>
  </div></main>`)
  await page.$eval('main',el=>HTMLX.set(el,'a',1))
  await phase('section','error')
  const warnings = messages.splice(0)
  assert.ok(warnings.length && warnings.every(w=>w.includes('cycle')))
  assert.equal(await state('div','b'),0)
  assert.equal(await state('main','a'),3)
  assert.equal(calls.length,1)
})

test('phase ten review: bare route can supply either a JSON body or an explicit optimistic reference', async () => {
  await fixture(`<main x-state="saved" x-value="null">
    <div x-router><template x-route="/counter.html"><p>Ready</p></template></div>
    <button id="body" x-post="/api/test?code=204" x-as="saved" x-body="route" x-optimistic></button>
    <button id="ref" x-patch="/api/test?code=205" x-as="saved" x-optimistic="{route}"></button>
  </main>`)
  for (const selector of ['#body','#ref']) {
    const path = await page.$eval(selector,el=>{
      HTMLX.set(el,'saved',null)
      el.click()
      return HTMLX.get(el,'saved.path')
    })
    assert.equal(path,'/counter.html')
    await phase(selector,'success')
    assert.deepEqual(await state('main','saved'),await state('main','route'))
  }
  assert.deepEqual(JSON.parse(calls[0].body),await state('main','route'))
})

test('phase ten review: a same-URL invalidation wins over a cached rebind in the same turn', async () => {
  await fixture(`<main x-state="nonce" x-value="0">
    <section x-get="/api/test" x-as="result" x-watch="nonce"></section>
  </main>`)
  await phase('section','success')
  await page.$eval('main',async el=>{
    el.setAttribute('x-when','nonce')
    await Promise.resolve()
    HTMLX.set(el,'nonce',1)
  })
  await phase('section','success')
  assert.equal(calls.length,2)
})

test('phase ten review: explicit events and reload start watched request chains too', async () => {
  await fixture(`<main x-state="q" x-value="1">
    <section x-watch="q" x-get="/api/test?value={q}" x-on="load click" x-as="result">
      <i x-watch="result" x-increment="q"></i><button x-reload>Reload</button>
    </section>
  </main>`)
  for (const [index,selector] of [null,'section','button'].entries()) {
    if (selector) await page.$eval(selector,el=>el.click())
    await phase('section','success')
    assert.match(messages.shift(),/cycle/)
    assert.equal(calls.length,index+1)
    assert.equal(await state('main','q'),index+2)
  }
})

test('phase ten review: a self-removing optimistic preview warns and rolls back without sending', async () => {
  await fixture(`<main x-state="done" x-value="false">
    <button x-if="!done" x-post="/api/test" x-as="done" x-optimistic="true"></button>
  </main>`)
  await page.$eval('button',el=>el.click())
  assert.equal(await state('main','done'),false)
  assert.equal(calls.length,0)
  assert.match(messages.shift() ?? '',/x-show/)
})

test('phase ten review: only the newest watched query runs once an overlapping write settles', async () => {
  hold = {path:'/api/test/patch',...Promise.withResolvers()}
  await fixture(`<main x-state="q" x-value="start">
    <div x-state="items" x-value='[{"id":1,"title":"Old"}]'>
      <section x-get="/api/test/search?q={q}&amp;format=list" x-watch="q" x-on="click"
               x-as="items" x-pick="payload.records"><button x-cancel>Cancel read</button></section>
      <button x-for="item in items" x-patch="/api/test/patch?code=204" x-as="item.title" x-optimistic="Draft">Edit</button>
    </div>
  </main>`)
  await page.click('[x-patch]')
  await page.$eval('main',el=>HTMLX.set(el,'q','old'))
  await page.$eval('main',el=>HTMLX.set(el,'q','latest'))
  assert.equal(await page.$eval('section',el=>el.getAttribute('data-request')),'loading')
  assert.equal(calls.length,0)
  hold.resolve()
  await phase('section','success')
  assert.deepEqual(calls.map(c=>c.path),['/api/test/patch','/api/test/search'])
  assert.deepEqual(calls[1].query[0],['q','latest'])
})

test('phase ten review: canceled or removed watches discard deferred reads', async () => {
  await fixture(`<main x-state="s" x-value='{"q":1,"answer":"old"}'>
    <div x-put="/api/test" x-as="s.answer" x-optimistic="draft" x-delay="20000"><button x-cancel></button></div>
    <section x-watch="s.q" x-on="click" x-get="/api/test" x-as="s.answer"><button x-cancel></button></section>
    <i x-watch="s.q" x-on="click" x-get="/api/test" x-as="s.answer"></i>
  </main>`)
  await page.$eval('div',el=>{ el.click(); HTMLX.set(el,'s.q',2) })
  await page.$eval('section',el=>{
    el.querySelector('button').click()
    document.querySelector('i').remove()
    document.querySelector('div button').click()
  })
  assert.equal(await page.$('[data-request]'),null)
  assert.equal(await state('main','s.answer'),'old')
  assert.equal(calls.length,0)
})

test('phase ten review: a watched GET waits for every writer and samples parameters at release', async () => {
  await fixture(`<main x-state="s" x-value='{"q":"first","page":1,"record":{"a":"A","b":"B"}}' x-persist="session:two">
    <section x-get="/api/test?q={s.q}&amp;page={s.page}&amp;format=echo" x-as="s.record" x-watch="s.q" x-on="click"></section>
    <div id="one" x-post="/api/test" x-as="s.record.a" x-optimistic="changed A" x-delay="20000"><button x-cancel></button></div>
    <div id="two" x-post="/api/test" x-as="s.record.b" x-optimistic="changed B" x-delay="20000"><button x-cancel></button></div>
  </main>`)
  await page.$eval('main',el=>{
    el.querySelector('#one').click()
    el.querySelector('#two').click()
    HTMLX.set(el,'s.q','latest')
  })
  await phase('section','loading')
  const stored = () => page.evaluate(()=>JSON.parse(sessionStorage.getItem('htmlx:two')))
  assert.deepEqual((await stored()).record,{a:'A',b:'B'})
  await page.click('#one button')
  assert.deepEqual(await state('main','s.record'),{a:'A',b:'changed B'})
  await phase('section','loading')
  assert.equal(calls.length,0)
  await page.$eval('main',el=>HTMLX.set(el,'s.page',2))
  await page.click('#two button')
  await phase('section','success')
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0].query.slice(0,2),[['q','latest'],['page','2']])
})

test('phase ten review: removing an earlier unkeyed row keeps the surviving save and its storage aligned', async () => {
  await fixture(`<main x-state="rows" x-value='[{"n":1},{"n":2}]' x-persist="session:rows">
    <div x-for="row in rows">
      <button x-remove="row">Delete</button>
      <section x-post="/api/test" x-as="row.n" x-optimistic="5" x-delay="20000"><button x-cancel></button></section>
    </div>
  </main>`)
  await page.$eval('div:nth-of-type(2) section',el=>el.click())
  const saved = () => page.evaluate(()=>JSON.parse(sessionStorage.getItem('htmlx:rows')))
  assert.equal(await saved(),null)
  await page.click('[x-remove]')
  assert.deepEqual(await saved(),[{n:2}])
  assert.deepEqual(await state('main','rows'),[{n:5}])
  await page.click('[x-cancel]')
  assert.deepEqual(await state('main','rows'),[{n:2}])
  assert.deepEqual(await saved(),[{n:2}])
})

test('phase ten review: canceling an untouched object preview leaves storage empty', async () => {
  await fixture(`<main x-state="s" x-value='{"a":1}' x-persist="session:untouched">
    <section x-put="/api/test" x-as="s.a" x-optimistic="2" x-delay="20000"><button x-cancel></button></section>
  </main>`)
  const entries = await page.$eval('section',el=>{
    const read = () => sessionStorage.getItem('htmlx:untouched')
    el.click()
    const preview = read()
    el.querySelector('button').click()
    return [preview,read()]
  })
  assert.deepEqual(entries,[null,null])
  assert.equal(await state('main','s.a'),1)
})

test('phase ten review: a replacement list with an edited record takes precedence over its preview', async () => {
  await fixture(`<main x-state="rows" x-value='[{"id":1,"n":1,"title":"Old"}]'>
    <section x-for="row in rows" x-key="row.id" x-put="/api/test" x-as="row.n"
        x-optimistic="2" x-delay="20000"><button x-cancel></button></section>
  </main>`)
  await page.$eval('section',el=>{
    el.click()
    HTMLX.set(el,'rows',[{id:1,n:2,title:'New'}])
    el.querySelector('button').click()
  })
  assert.deepEqual(await state('main','rows'),[{id:1,n:2,title:'New'}])
})

import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { setTimeout as pause } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { serve } from '../scripts/serve.mjs'

let browser, server, page, base, errors, warnings, feed, calls, hold, version, connections, failure
before(async () => {
  if (process.env.HTMLX_SHOTS) await mkdir('responsive-shots',{recursive:true})
  browser = await puppeteer.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel:'chrome' })
})
after(async () => { await browser?.close() })

beforeEach(async () => {
  errors = []
  warnings = []
  feed = new Set()
  calls = []
  connections = 0
  version = 1
  failure = false
  hold = undefined
  server = serve(0, async (req,res,url) => {
    if (url.pathname === '/api/events') {
      connections++
      res.writeHead(200, { 'Content-Type':'text/event-stream', 'Cache-Control':'no-store' })
      res.write('retry: 900\n\n')
      const streams = feed
      streams.add(res)
      res.on('close',()=>streams.delete(res))
      return
    }
    if (url.pathname === '/api/closed') return res.writeHead(204).end()
    if (url.pathname === '/api/stalled') {
      connections++
      return // No response headers. The browser stays in CONNECTING.
    }
    const value = version
    calls.push(url.pathname + url.search)
    if (hold?.path === url.pathname) await hold.promise
    if (res.destroyed) return
    if (req.method !== 'GET') return res.writeHead(url.pathname === '/api/fail' ? 500 : 204).end()
    if (url.pathname === '/api/html') {
      res.writeHead(200,{'Content-Type':'text/html'})
      return res.end('<button x-increment="n" x-text="n"></button><b>'+value+'</b>')
    }
    const cache = url.pathname === '/api/cached' ? 'public, max-age=3600' : 'no-store'
    res.writeHead(failure ? 503 : 200,{'Content-Type':'application/json','Cache-Control':cache})
    res.end(JSON.stringify(url.pathname === '/api/empty' ? [] : { value, query:url.searchParams.get('q') }))
  })
  await once(server,'listening')
  base = 'http://127.0.0.1:'+server.address().port
  page = await browser.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', error=>errors.push(error.message))
  page.on('console', msg=>{
    if (msg.type()==='warn') warnings.push(msg.text())
    if (msg.type()==='error' && !msg.text().startsWith('Failed to load resource:')) errors.push(msg.text())
  })
  assert.equal((await page.goto(base+'/counter.html')).status(),200)
})
afterEach(async () => {
  hold?.resolve()
  await page.close()
  server.closeAllConnections()
  server.close()
  assert.deepEqual(errors,[])
  assert.deepEqual(warnings,[])
})

const fixture = markup=>page.evaluate(html=>{document.body.innerHTML=html},markup)
const click = selector=>page.$eval(selector,el=>el.click())
const state = (selector,key)=>page.$eval(selector,(el,path)=>HTMLX.get(el,path),key)
const live = (selector,status)=>page.waitForSelector(selector+'[data-live="'+status+'"]')
const content = (selector,value)=>page.waitForFunction((sel,next)=>document.querySelector(sel)?.textContent===next,{},selector,String(value))
const block = path=>{hold={path,...Promise.withResolvers()}}
function send(name = 'message', count = 1) {
  const text = ('event: '+name+'\ndata: <em>ignored</em>\n\n').repeat(count)
  for (const response of feed) response.write(text)
}
async function until(check) {
  const end = Date.now()+8000
  while (!check()) {
    if (Date.now()>end) assert.fail('Timed out waiting for '+check+' with requests '+JSON.stringify(calls))
    await pause(15)
  }
}

test('two event names share one connection and refresh only their own JSON or HTML', async () => {
  await fixture(`<main x-state="n" x-value="0">
    <section x-sse="/api/events" x-get="/api/value" x-as="v" x-pick="value"><i x-text="v"></i></section>
    <article x-sse="./api/events" x-sse-event="card" x-get="/api/html" x-target="#result"></article>
    <div id="result"></div>
  </main>`)
  await content('i',1)
  await content('b',1)
  assert.equal(connections,1)
  assert.equal(feed.size,1)
  version++
  send('other')
  send('card')
  await content('b',2)
  await click('#result button')
  await content('button',1)
  assert.equal(await state('section','v'),1)
  send()
  await content('i',2)
  assert.equal(await page.$('em'),null)
  assert.equal(calls.length,4)
  await page.$eval('article',el=>el.remove())
  assert.equal(feed.size,1)
  version++
  send()
  await content('i',3)
  await page.$eval('section',el=>el.remove())
  await until(()=>!feed.size)
})

test('a burst during a slow GET becomes one trailing refresh with the latest snapshot', async () => {
  block('/api/value')
  await fixture(`<section x-get="/api/value" x-as="v" x-sse="/api/events"><b x-text="v.value"></b></section>`)
  await until(()=>calls.length===1)
  version = 4
  send('message',15)
  await pause(130)
  assert.equal(calls.length,1)
  hold.resolve()
  await content('b',4)
  await pause(100)
  assert.equal(calls.length,2)
})

test('polling waits for settlement, survives a failed GET, and respects pause, reload and stop', async () => {
  block('/api/value')
  await fixture(`<section x-get="/api/value" x-poll="120" x-as="v" data-live="authored">
    <b x-text="v.value"></b><button x-cancel></button><button x-reload></button>
  </section>`)
  await live('section','polling')
  await until(()=>calls.length===1)
  await pause(260)
  assert.equal(calls.length,1)
  failure = true
  hold.resolve()
  await page.waitForSelector('[data-request=error]')
  version++
  failure = false
  await content('b',2)
  await click('[x-cancel]')
  await live('section','paused')
  const paused = calls.length
  await pause(270)
  assert.equal(calls.length,paused)
  version++
  await click('[x-reload]')
  await content('b',3)
  await page.evaluate(()=>HTMLX.stop())
  await live('section','authored')
  const stopped = calls.length
  await pause(270)
  assert.equal(calls.length,stopped)
})

test('disconnect enables fallback polling, reconnect catches up and stops the interval', async () => {
  await fixture(`<div x-sse="/api/events" x-poll="150" x-get="/api/value" x-as="v"><b x-text="v.value"></b></div>`)
  await content('b',1)
  await live('div','live')
  await pause(340)
  assert.equal(calls.length,1)
  version = 2
  for (const res of feed) res.end()
  await live('div','polling')
  await content('b',2)
  version = 3
  await live('div','live')
  await content('b',3)
  assert.equal(connections,2)
  const count = calls.length
  await pause(360)
  assert.equal(calls.length,count)
})

test('terminal streams allow fallback reads and manual reconnect without a retry loop', async () => {
  await fixture(`<section x-get="/api/value" x-as="v" x-poll="120" x-sse="/api/closed">
    <b x-text="v.value"></b>
  </section>
  <div x-sse="/api/closed" x-get="/api/end" x-as="item"><i x-text="item.value"></i><button x-reload></button></div>`)
  await live('section','polling')
  await live('div','error')
  await content('i',1)
  version = 2
  await content('b',2)
  assert.equal(calls.filter(p=>p==='/api/end').length,1)
  await click('button')
  await content('i',2)
})

test('a guard suspends streaming and aborts the response, explicit pause lasts through lifecycle changes', async () => {
  await fixture(`<section x-state="ready" x-value="false" x-when="ready"
    x-sse="/api/events" x-get="/api/value" x-as="v">
    <b x-text="v.value"></b><button x-cancel></button><button x-reload></button>
  </section>`)
  const toggle = value=>page.$eval('section',(el,on)=>HTMLX.set(el,'ready',on),value)
  await live('section','paused')
  assert.equal(connections,0)
  await toggle(true)
  await content('b',1)
  block('/api/value')
  version = 2
  send()
  await until(()=>calls.length===2)
  await toggle(false)
  await live('section','paused')
  await until(()=>!feed.size)
  hold.resolve()
  assert.equal(await state('section','v.value'),1)
  await toggle(true)
  await content('b',2)
  await click('[x-cancel]')
  await until(()=>!feed.size)
  await toggle(false)
  await toggle(true)
  await page.evaluate(()=>{
    for (const name of ['offline','online','pagehide','pageshow']) window.dispatchEvent(new Event(name))
  })
  await live('section','paused')
  assert.equal(connections,2)
  version = 3
  await click('[x-reload]')
  await content('b',3)
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')))
  await until(()=>!feed.size)
  version = 4
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  await content('b',4)
  await page.evaluate(()=>HTMLX.stop())
  await until(()=>!feed.size)
  await page.evaluate(()=>HTMLX.start())
  await live('section','paused')
  await toggle(true)
  await content('b',4)
  assert.equal(feed.size,1)
})

test('watched parameters supersede the old request and live refreshes wait for pending writes', async () => {
  await fixture(`<main x-state="s" x-value='{"q":"a","value":0}'>
    <div x-sse="/api/events" x-get="/api/value?q={s.q}" x-watch="s.q" x-as="s.value" x-pick="value">
      <b x-text="s.value"></b>
    </div>
    <button x-put="/api/change" x-as="s.value" x-optimistic="9"></button>
  </main>`)
  await content('b',1)
  assert.equal(calls.length,1)
  block('/api/change')
  await click('button')
  await content('b',9)
  version = 3
  send()
  await page.waitForSelector('div[data-request=loading]')
  await page.$eval('main',el=>HTMLX.set(el,'s.q','new'))
  assert.deepEqual(calls,['/api/value?q=a','/api/change'])
  hold.resolve()
  await content('b',3)
  assert.deepEqual(calls,['/api/value?q=a','/api/change','/api/value?q=new'])
})

test('invalid live combinations warn locally and never open a stream or send a write', async () => {
  await fixture(`<main x-state="q" x-value="one">
    <section x-poll="100"></section>
    <button x-post="/api/save" x-poll="100"></button>
    <div x-get="/api/test" x-sse="https://example.invalid/events"></div>
    <div x-get="/api/test" x-sse="/api/{q}" x-watch="q"></div>
    <div x-get="/api/test" x-sse-event="update"></div>
    <div x-get="/api/test" x-sse="/api/events" x-sse-event="open"></div>
    <div x-get="/api/test" x-poll="0"></div>
    <div x-get="/api/test" x-poll="2.5"></div>
    <div x-get="/api/test" x-poll="2147483648"></div>
    <div x-get="/api/test" x-poll="100" x-optimistic="false"></div>
    <div x-attr="data-live:q"></div>
  </main>`)
  await click('button')
  await page.$eval('main',el=>HTMLX.set(el,'q','two'))
  await pause(150)
  assert.deepEqual(calls,[])
  assert.equal(connections,0)
  assert.equal(warnings.splice(0).length,11)
})

test('a notification refreshes a GET even when the previous response is cacheable', async () => {
  await fixture(`<section x-get="/api/cached" x-sse="/api/events" x-as="v"><b x-text="v.value"></b></section>`)
  await content('b',1)
  version++
  send()
  await page.waitForFunction(()=>document.querySelector('b').textContent==='2',{timeout:3000})
  assert.equal(calls.length,2)
})

test('an edit during a stalled handshake keeps the fallback timer running', async () => {
  assert.equal(await page.evaluate(async ()=>{
    document.body.innerHTML = `<section x-state="q" x-value="a" x-watch="q" x-get="/api/value?q={q}" x-as="v"
      x-sse="/api/stalled" x-poll="400"><b x-text="v.value"></b></section>`
    await Promise.resolve()
    const el = document.querySelector('section')
    HTMLX.set(el,'q','b')
    return el.dataset.live
  }),'connecting')
  await content('b',1)
  version++
  await page.waitForSelector('section[data-live=polling]',{timeout:2500})
  await content('b',2)
  assert.equal(connections,1)
  assert.ok(calls.every(path=>path==='/api/value?q=b'),JSON.stringify(calls))
})

test('cancelling a stream survives an ancestor rebind and a fresh mount starts normally', async () => {
  await fixture(`<div x-state="on" x-value="true">
    <section x-get="/api/value" x-as="v" x-sse="/api/events">
      <b x-text="v.value"></b><button x-cancel></button>
    </section>
  </div>`)
  await content('b',1)
  await click('[x-cancel]')
  await until(()=>!feed.size)
  await page.$eval('div',el=>el.setAttribute('x-when','on'))
  assert.equal(await page.$eval('section',el=>el.dataset.live),'paused')
  assert.equal(connections,1)
  version++
  await page.evaluate(()=>{HTMLX.stop(); HTMLX.start()})
  await content('b',2)
  assert.equal(connections,2)
})

test('the README order list renders the initial snapshot and follows server changes', async () => {
  const readme = await readFile('README.md','utf8')
  const [, orders] = [...readme.matchAll(/```html\r?\n([\s\S]*?)```/g)]
  await fixture(orders[1])
  await live('section','live')
  await content('section strong','Flat white')
  assert.equal(await page.$$eval('section p',rows=>rows.length),4)
  const res = await fetch(base+'/api/orders',{method:'POST',headers:{'X-HTMLX-Request':'true'},
    body:new URLSearchParams({customer:'Aya',drink:'Espresso'})})
  assert.equal(res.status,204)
  await content('section p:last-of-type span','Aya')
  await content('section p:last-of-type strong','Espresso')
})

test('the live guide example works with the order server and its pause controls', async () => {
  const manual = await readFile(new URL('../GUIDE.md',import.meta.url),'utf8')
  const [,snippet] = manual.match(/## Live updates[\s\S]*?```html\r?\n([\s\S]*?)```/)
  await fixture(snippet)
  await content('section p','Flat white')
  await click('[x-cancel]')
  await live('section','paused')
  const response = await fetch(base+'/api/orders/43',{method:'DELETE',headers:{'X-HTMLX-Request':'true'}})
  assert.equal(response.status,204)
  assert.equal((await state('section','orders')).length,4)
  await click('[x-reload]')
  await page.waitForFunction(()=>HTMLX.get(document.querySelector('section'),'orders').length===3)
})

test('a hidden tab releases its stream and makes one fresh read when brought back', async () => {
  await fixture(`<section x-get="/api/value" x-sse="/api/events" x-as="v">
    <b x-text="v.value"></b>
  </section>`)
  await content('b',1)
  const other = await browser.newPage()
  try {
    await other.bringToFront()
    await until(()=>!feed.size)
    assert.equal(await page.evaluate(()=>document.hidden),true)
    await live('section','paused')
    version++
    await page.bringToFront()
    await content('b',2)
    assert.equal(connections,2)
    assert.equal(calls.length,2)
  } finally { await other.close() }
})

test('without EventSource, polling takes over and a stream-only GET remains usable', async () => {
  await page.evaluate(()=>{ window.EventSource = undefined })
  await fixture(`<section x-get="/api/value" x-sse="/api/events" x-as="v" x-poll="200">
    <b x-text="v.value"></b>
  </section>
  <article x-get="/api/one" x-sse="/api/events" x-as="n">
    <i x-text="n.value"></i><button x-reload></button>
  </article>`)
  await live('section','polling')
  await live('article','error')
  await content('i',1)
  await content('b',1)
  version++
  await content('b',2)
  assert.equal(calls.filter(path=>path==='/api/one').length,1)
  await click('button')
  await content('i',2)
  assert.equal(connections,0)
})

async function checkBoard(view) {
  for (const width of [320,375,449,545,768,897,1024,1280]) {
    await page.setViewport({width, height:850})
    const dimensions = await page.evaluate(()=>{
      const root = document.documentElement
      const clipped = Array.from(document.querySelectorAll('button,select,.order,pre'), el =>
        el.scrollWidth > el.clientWidth + 1 ? el.outerHTML : null).filter(Boolean)
      return [root.clientWidth, root.scrollWidth, clipped]
    })
    assert.deepEqual(dimensions,[width,width,[]],view+' at '+width)
    if (process.env.HTMLX_SHOTS && view==='open' && [320,449,545,897].includes(width)) {
      await page.screenshot({path:'responsive-shots/coffee-open-'+width+'.png',fullPage:true})
    }
  }
}

test('two visible boards share orders, catch up after pause and handle empty lanes', async () => {
  // Independent windows keep both documents visible to EventSource.
  const second = await puppeteer.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel:'chrome' })
  try {
    const partner = await second.newPage()
    partner.setDefaultTimeout(10000)
    partner.on('pageerror', error=>errors.push(error.message))
    partner.on('console', msg=>{ if (msg.type()==='warn') warnings.push(msg.text()) })
    for (const board of [page,partner]) {
      assert.equal((await board.goto(base+'/coffee.html')).status(),200)
      await board.waitForSelector('.board[data-live=live] [data-ticket="44"]')
      assert.equal(await board.$$eval('[data-ticket]',list=>list.length),4)
    }
    await checkBoard('initial')
    await partner.type('input','<b>AlexandertheGreat')
    await partner.select('select','Matcha')
    await partner.click('.add')
    await content('[data-ticket="45"] .customer','<b>AlexandertheGreat')
    assert.equal(await page.$('.customer b'), null)
    assert.equal(await partner.$eval('input',el=>el.value),'')
    await content('.making h2 span',3)
    await page.click('summary')
    await checkBoard('open')
    await page.click('[data-ticket="45"] [x-patch]')
    await partner.waitForSelector('.ready [data-ticket="45"]')
    await content('.ready h2 span',3)
    await page.click('.toggle')
    await live('.board','paused')
    assert.equal(await page.$eval('.add',el=>el.matches(':disabled')),true)
    await partner.click('[data-ticket="45"] [x-delete]')
    await partner.waitForSelector('[data-ticket="45"]',{hidden:true})
    await checkBoard('paused')
    await content('.ready h2 span',3)
    await page.click('.toggle')
    await live('.board','live')
    await content('.ready h2 span',2)
    for (const id of [41,42]) {
      await click('[data-ticket="'+id+'"] [x-patch]')
      await page.waitForSelector('.ready [data-ticket="'+id+'"]')
    }
    await page.waitForSelector('.making p',{visible:true})
    for (const id of [41,42,43,44]) {
      const row = '[data-ticket="'+id+'"]'
      await click(row+' [x-delete]')
      await page.waitForSelector(row,{hidden:true})
    }
    await page.waitForSelector('.ready p',{visible:true})
    await partner.waitForSelector('.ready p',{visible:true})
    await content('.foot b',0)
    await checkBoard('empty')
  } finally { await second.close() }
})

test('a response that pauses its own stream or poll keeps success and empty feedback', async () => {
  await fixture(`<main x-state="job" x-value='{"value":0,"items":["one"]}'>
    <section x-get="/api/value" x-pick="value" x-as="job.value" x-when="!job.value" x-poll="120">
      <p x-success hidden>Done</p>
    </section>
    <article x-get="/api/empty" x-as="job.items" x-when="job.items.length" x-sse="/api/events">
      <p x-empty hidden>Empty</p>
    </article>
  </main>`)
  await live('section','paused')
  await live('article','paused')
  await until(()=>!feed.size)
  await pause(200)
  assert.equal(calls.length,2)
  assert.deepEqual(await page.$$eval('p',els=>els.map(el=>[el.parentElement.dataset.request,el.hidden])),
    [['success',false],['empty',false]])
})

for (const path of ['/api/save','/api/fail']) {
  test('a live read preempted by '+path+' catches up after the overlapping write', async () => {
    await fixture(`<main x-state="board" x-value="{}">
      <section x-get="/api/value" x-as="board" x-sse="/api/events"><b x-text="board.value"></b></section>
      <button x-patch="`+path+`" x-as="board.query" x-optimistic='"draft"'></button>
    </main>`)
    await content('b',1)
    block('/api/value')
    version++
    send()
    await until(()=>calls.length===2)
    const read = hold
    block(path)
    await click('button')
    await until(()=>calls.includes(path))
    read.resolve()
    assert.equal(await state('main','board.query'),'draft')
    version = 3
    await pause(80)
    assert.equal(calls.length,3)
    hold.resolve()
    await page.waitForSelector('button[data-request='+(path==='/api/save'?'success':'error')+']')
    await page.waitForFunction(()=>document.querySelector('b').textContent==='3',{timeout:2500})
    assert.deepEqual(calls,['/api/value','/api/value',path,'/api/value'])
  })
}

test('a queued stream refresh follows the replacement watched request', async () => {
  await fixture(`<main x-state="s" x-value='{"q":"a","board":{}}'>
    <article x-get="/api/title?q={s.q}" x-as="s.board.query" x-pick="query" x-on="click" x-watch="s.q"></article>
    <section x-sse="/api/events" x-get="/api/value?q={s.q}" x-as="s.board"><b x-text="s.board.value"></b></section>
  </main>`)
  await content('b',1)
  block('/api/title')
  const edit = q=>page.$eval('main',(el,next)=>HTMLX.set(el,'s.q',next),q)
  await edit('b')
  await until(()=>calls.includes('/api/title?q=b'))
  version = 7
  send()
  await page.waitForSelector('section[data-request=loading]')
  await edit('c')
  await until(()=>calls.includes('/api/title?q=c'))
  hold.resolve()
  await page.waitForFunction(()=>document.querySelector('b').textContent==='7',{timeout:2500})
  assert.deepEqual(calls,['/api/value?q=a','/api/title?q=b','/api/title?q=c','/api/value?q=c'])
})

test('an invalidated dirty read keeps the chain of watched actions that replaces it', async () => {
  block('/api/value')
  await fixture(`<main x-state="s" x-value='{"x":0,"a":0,"b":0}'>
    <span x-watch="s.x" x-increment="s.a"></span>
    <section x-sse="/api/events" x-watch="s.a" x-get="/api/value?a={s.a}" x-as="s.b" x-pick="value"></section>
    <span x-watch="s.b" x-increment="s.x"></span>
  </main>`)
  await until(()=>calls.length===1)
  send('message',3)
  await pause(100)
  await page.$eval('main',el=>HTMLX.set(el,'s.x',1))
  await until(()=>calls.length===2)
  hold.resolve()
  await page.waitForFunction(()=>HTMLX.get(document.querySelector('main'),'s.x')===2)
  assert.match(warnings.shift() ?? '',/Stopped an x-watch cycle/)
  assert.equal(await state('main','s.a'),1)
  assert.deepEqual(calls,['/api/value?a=0','/api/value?a=1'])
})

test('opening a guard and editing a watched query together only loads after the handshake', async () => {
  await fixture(`<main x-state="s" x-value='{"q":"a","open":false}'>
    <section x-watch="s.q" x-when="s.open" x-get="/api/value?q={s.q}" x-as="v" x-sse="/api/events">
      <b x-text="v.query"></b>
    </section>
  </main>`)
  await live('section','paused')
  await page.$eval('main',el=>HTMLX.set(el,'s',{open:true,q:'b'}))
  await live('section','live')
  await content('b','b')
  await pause(120)
  assert.deepEqual(calls,['/api/value?q=b'])
})

test('reload reads immediately while a shared stream is stalled and keeps its sibling connected', async () => {
  await fixture(`<section x-sse="/api/stalled" x-get="/api/value" x-as="v">
    <b x-text="v.value"></b><button x-reload></button>
  </section>
  <article x-sse="/api/stalled" x-get="/api/other" x-as="s"></article>`)
  await until(()=>connections===1)
  await click('button')
  await page.waitForFunction(()=>document.querySelector('b').textContent==='1',{timeout:1100})
  assert.equal(connections,1)
  assert.deepEqual(calls,['/api/value'])
})

test('pausing a live form holds both submits and watch edits until reload reads the new inputs', async () => {
  await fixture(`<form x-state="q" x-value="old" x-watch="q" x-get="/api/value" x-as="v" x-poll="5000">
    <input name="q" x-model="q"><b x-text="v.query"></b>
    <button type="button" x-cancel>Pause</button><button type="button" x-reload>Resume</button>
    <button type="submit">Search</button>
  </form>`)
  await content('b','old')
  await click('[x-cancel]')
  await page.$eval('form',el=>HTMLX.set(el,'q','new'))
  await click('[type=submit]')
  await live('form','paused')
  assert.deepEqual(calls,['/api/value?q=old'])
  await click('[x-reload]')
  await content('b','new')
  assert.deepEqual(calls,['/api/value?q=old','/api/value?q=new'])
})

test('a preempted watched live read retains its cycle guard when it resumes', async () => {
  version = 0
  await fixture(`<main x-state="s" x-value='{"x":0,"a":0,"b":0}'>
    <span x-watch="s.x" x-increment="s.a"></span>
    <section x-get="/api/value?a={s.a}" x-watch="s.a" x-as="s.b" x-pick="value" x-sse="/api/events"></section>
    <button x-patch="/api/save" x-as="s.b"></button>
    <span x-watch="s.b" x-increment="s.x"></span>
  </main>`)
  await page.waitForSelector('section[data-request=success]')
  block('/api/value')
  version++
  await page.$eval('main',el=>HTMLX.set(el,'s.x',1))
  await until(()=>calls.length===2)
  await click('button')
  await until(()=>calls.length>=4)
  hold.resolve()
  await page.waitForFunction(()=>HTMLX.get(document.querySelector('main'),'s.x')===2)
  assert.match(warnings.shift() ?? '',/Stopped an x-watch cycle/)
  assert.equal(await state('main','s.a'),1)
  assert.deepEqual(calls,['/api/value?a=0','/api/value?a=1','/api/save','/api/value?a=1'])
})

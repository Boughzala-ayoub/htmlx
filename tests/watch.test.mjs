import assert from 'node:assert/strict'
import { test } from 'node:test'
import { page, warnings, fixture, get, set } from './browser.mjs'

test('watched actions skip mount and clicks, coalesce sibling edits and sample the latest state', async () => {
  await fixture(`<main x-state="s" x-value='{"a":1,"b":2,"edits":0,"total":0,"enabled":true}'>
    <button x-watch="s.a, s.b, s.a" x-increment="s.edits" x-when="s.enabled"></button>
    <section x-calc="s.a+s.b" x-as="sum"><i x-watch="sum" x-set="s.total" x-from="sum"></i></section>
  </main>`)
  await page.$eval('button', el => el.click())
  assert.equal(await get('main','s.edits'), 0)
  await page.$eval('main', el => {
    HTMLX.set(el,'s.a',10)
    HTMLX.set(el,'s.b',4)
    HTMLX.set(el,'s.a',12)
  })
  assert.deepEqual(await get('main','s'), {a:12,b:4,edits:1,total:16,enabled:true})
  await set('main','s.a',12)
  await set('main','s.enabled',false)
  await set('main','s.b',7)
  assert.equal(await get('main','s.edits'),1)
  assert.equal(await get('main','s.total'),19)
})

test('input and reset actions observe store paths, props, keyed rows and events', async () => {
  await fixture(`<main x-store="prefs" x-value='{"query":"","last":""}' x-on="htmlx:edited" x-set="store.prefs.last" x-from="$event">
    <template x-component="report"><i x-watch="term" x-emit="edited" x-from="term"></i></template>
    <span x-use="report" x-bind="term:store.prefs.query"></span>
    <input x-model="store.prefs.query">
    <section x-state="items" x-value='[{"id":1,"edits":0,"label":"A"},{"id":2,"edits":0,"label":"B"}]'>
      <p x-for="item in items" x-key="item.id">
        <i x-watch="item.label" x-increment="item.edits"></i>
        <b x-watch="store.prefs.query" x-reset="item.edits"></b>
      </p>
    </section>
  </main>`)
  await set('section','items',(await get('section','items')).reverse())
  await set('p','item.label','Updated')
  assert.deepEqual((await get('section','items')).map(x=>x.edits),[1,0])
  await page.type('input','echo')
  assert.equal(await get('main','store.prefs.last'),'echo')
  assert.equal(await get('p','item.edits'),0)
})

test('detachment, stop and changing x-watch release queued actions and old subscriptions', async () => {
  await fixture(`<main x-state="s" x-value='{"a":0,"b":0,"hits":0}'>
    <i x-watch="s.a" x-increment="s.hits"></i>
  </main>`)
  await page.$eval('i',el=>el.setAttribute('x-watch','s.b'))
  await set('main','s.a',1)
  assert.equal(await get('main','s.hits'),0)
  await set('main','s.b',1)
  assert.equal(await get('main','s.hits'),1)
  await page.$eval('i', el => {
    HTMLX.set(el,'s.b',2)
    el.remove()
  })
  assert.equal(await get('main','s.hits'),1)
  await page.$eval('main', el => {
    el.innerHTML = '<i x-watch="s.b" x-increment="s.hits"></i>'
  })
  await page.$eval('main', el => {
    HTMLX.set(el,'s.b',3)
    HTMLX.stop()
    HTMLX.start()
  })
  assert.equal(await get('main','s.hits'),0)
})

test('invalid dependencies and event conflicts warn without running partial actions', async () => {
  await fixture(`<main x-state="s" x-value='{"a":0,"b":0}'>
    <i x-watch="s.a, " x-increment="s.b"></i>
    <i x-watch="s.a, unknown" x-increment="s.b"></i>
    <i x-watch="s.a" x-on="click" x-increment="s.b"></i>
    <i x-watch="s" x-increment="s.b"></i>
    <i x-watch="s.a"></i>
    <i x-optimistic></i>
  </main>`)
  await set('main','s.a',1)
  assert.equal(await get('main','s.b'),0)
  assert.equal(warnings.splice(0).length,6)
})

test('mutually dependent actions stop at the cycle and accept a later user change', async () => {
  await fixture(`<main x-state="s" x-value='{"a":0,"b":0}'>
    <i x-watch="s.a" x-increment="s.b"></i>
    <i x-watch="s.b" x-increment="s.a"></i>
  </main>`)
  for (const n of [10,20]) {
    await set('main','s.a',n)
    assert.equal(await get('main','s.a'),n+1)
    assert.match(warnings.shift(), /cycle/)
  }
})

test('review: a watched removal may not subscribe to its own list length', async () => {
  await fixture(`<main x-state="items" x-value='[{"id":1},{"id":2}]'>
    <button x-append="items" x-to='{"id":3}'>Add</button>
    <div x-for="item in items" x-key="item.id"><span x-watch="items.length" x-remove="item"></span></div>
  </main>`)
  await page.click('button')
  assert.equal((await get('main','items')).length,3)
  assert.equal(warnings.splice(0).filter(w=>w.includes('x-watch')).length,3)
})

test('review: initial route data establishes the baseline, later navigation runs the watch', async () => {
  await page.evaluate(()=>{
    HTMLX.stop()
    history.replaceState(null,'','/places/Tunis?q=sea')
    document.body.innerHTML = `<main x-state="navs" x-value="0">
      <span x-watch="route.path,route.params.city,route.query.q" x-increment="navs"></span>
      <div x-router><template x-route="/places/:city"><p x-text="route.params.city"></p></template></div>
    </main>`
    HTMLX.start()
  })
  assert.equal(await get('main','navs'),0)
  assert.equal(await get('main','route.params.city'),'Tunis')
  await page.evaluate(()=>HTMLX.navigate('/places/Sousse?q=sun'))
  assert.equal(await get('main','navs'),1)
  await page.evaluate(()=>{ HTMLX.stop(); HTMLX.start() })
  assert.equal(await get('main','navs'),0)
})

test('review: a guarded correction that stops itself produces no cycle warning', async () => {
  await fixture(`<main x-state="qty" x-value="1"><section x-calc="qty * 10" x-as="total">
    <i x-watch="total" x-when="total > 100" x-set="qty" x-to="0"></i>
  </section></main>`)
  await set('main','qty',12)
  assert.equal(await get('main','qty'),0)
  assert.deepEqual(warnings.splice(0),[])
})

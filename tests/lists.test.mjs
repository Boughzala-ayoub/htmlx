import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { base, page, warnings, fixture, click, text, get, set } from './browser.mjs'

const data = [
  { id: 1, name: 'Álbum 10', group: 'A', stock: true, meta: { price: 12, artist: 'Rose' } },
  { id: 2, name: 'Album 2', group: 'B', stock: false, meta: { price: 3, artist: 'Léo' } },
  { id: 3, name: 'Print', group: 'A', stock: false, meta: { price: 12, artist: 'Leo' } },
]
const setup = () => fixture(`<main x-state="items" x-value='${JSON.stringify(data)}'>
  <section x-state="opts" x-value='{"q":"","group":"","stock":null,"sort":"","hits":0}'>
    <input id="search" x-model="opts.q">
    <b x-text="opts.hits"></b>
    <p x-if="!opts.hits">No results</p>
    <article x-for="it in items" x-key="it.id" x-sort="{opts.sort}"
        x-filter="name, meta.artist" x-query="opts.q"
        x-where="group: opts.group, stock: opts.stock" x-count="opts.hits">
      <i x-text="it.id"></i><input type="number" x-model="it.meta.price">
      <button x-reset="it.meta.price">Reset</button>
      <button x-remove="it">Remove</button>
    </article>
    <em x-for="it in items" x-key="it.id" x-text="it.meta.price"></em>
  </section>
</main>`)
const option = (key, value) => set('section','opts.' + key,value)
async function rows(ids) {
  assert.deepEqual(await text('article i'), ids.map(String))
  assert.deepEqual(await text('b'), [String(ids.length)])
  assert.deepEqual(await text('p'), ids.length ? [] : ['No results'])
}

test('search folds case and accents across fields and combines exact typed filters', async () => {
  await setup()
  await rows([1,2,3])
  await page.type('#search','  ALBUM ')
  await rows([1,2])
  await option('stock',false)
  await rows([2])
  await option('q','léO')
  await rows([2,3])
  await option('group','A')
  await rows([3])
  await option('stock','false')
  await rows([])
  await option('group','')
  await option('stock',null)
  await option('q','   ')
  await rows([1,2,3])
  assert.deepEqual(await get('main','items'), data)
})

test('natural ordering and numeric sorts preserve ties, focus, row identity and source order', async () => {
  await setup()
  await page.focus('article input')
  await page.evaluate(() => { window.focused = document.activeElement })
  await option('sort','name')
  await rows([2,1,3])
  await option('sort','-meta.price')
  await rows([1,3,2])
  await option('sort','meta.price')
  await rows([2,1,3])
  assert.equal(await page.evaluate(() => document.activeElement === window.focused), true)
  await option('sort','')
  await rows([1,2,3])
  assert.deepEqual(await get('main','items'), data)
})

test('sorted edits, filtered reset, removal and a second list use source positions', async () => {
  await setup()
  await option('sort','meta.price')
  await option('q','album')
  await rows([2,1])
  await page.$eval('article input', el => {
    el.value = '27'
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await rows([1,2])
  assert.deepEqual(await text('em'), ['12','27','12'])
  await option('group','A')
  await rows([1])
  await option('group','B')
  await rows([2])
  await click('article [x-reset]')
  assert.deepEqual(await text('em'), ['12','3','12'])
  await click('article [x-remove]')
  await rows([])
  assert.deepEqual(await get('main','items'), [data[0],data[2]])
  await option('q','')
  await option('group','')
  await rows([1,3])
})

test('a field edit that no longer matches a filter unmounts exactly that row', async () => {
  await setup()
  await option('stock',false)
  await rows([2,3])
  await page.evaluate(() => { window.gone = document.querySelector('article') })
  await set('article','it.stock',true)
  await rows([3])
  await page.evaluate(() => window.gone.querySelector('[x-remove]').click())
  assert.equal((await get('main','items')).length, 3)
  await option('stock',true)
  await rows([1,2])
})

test('template syntax supports duplicate primitives, exact removal and reset after hiding', async () => {
  await fixture(`<section x-state="list" x-value='["b","a","a","c"]'>
    <div x-state="q" x-value="a">
      <template x-for="v in list" x-filter="." x-query="q" x-sort="-.">
        <p><i x-text="v"></i><button x-remove="v"></button><button x-reset="v"></button></p>
      </template>
    </div>
  </section>`)
  assert.deepEqual(await text('i'), ['a','a'])
  await set('p','v','z')
  await click('[x-remove]')
  assert.deepEqual(await get('section','list'), ['b','z','c'])
  await set('div','q','')
  assert.deepEqual(await text('i'), ['z','c','b'])
  await click('[x-reset]')
  assert.deepEqual(await get('section','list'), ['b','a','c'])
})

test('sorting keeps absent fields at the end and never reads inherited keys', async () => {
  await fixture(`<main x-state="items" x-value='[{"n":2},{"n":null},{"n":0},{},{"n":5}]'>
    <i x-for="v in items" x-sort="-n" x-text="v.n"></i>
    <section x-state="q" x-value="object">
      <u x-for="v in items" x-filter="constructor" x-query="q" x-text="v"></u>
    </section>
  </main>`)
  assert.deepEqual(await text('i'), ['5','2','0','',''])
  assert.deepEqual(await text('u'), [])
})

test('duplicate keys fail even across hidden rows and recover on replacement', async () => {
  await setup()
  await option('group','A')
  await set('main','items',[data[0],{ ...data[1], id:1 }])
  await rows([])
  assert.equal(warnings.splice(0).filter(m => /unique/.test(m)).length, 2)
  await set('main','items',data)
  await rows([1,3])
})

test('API results can be searched and sorted without extra requests', async () => {
  const calls = []
  page.on('request', r => { if (r.url().includes('/api/')) calls.push(r.url()) })
  await fixture(`<section x-state="query" x-value="">
    <input x-model="query">
    <div x-get="/api/trails" x-as="trails">
      <i x-for="t in trails" x-filter="name,terrain" x-query="query" x-sort="name" x-text="t.name"></i>
    </div>
  </section>`)
  await page.waitForSelector('[data-request=success]')
  assert.deepEqual(await text('i'), ['Gull Point','Pine Lake','Red Arch'])
  await page.type('input','desert')
  assert.deepEqual(await text('i'), ['Red Arch'])
  await set('section','query','lake')
  assert.deepEqual(await text('i'), ['Pine Lake'])
  assert.deepEqual(calls,[base + '/api/trails'])
})

test('component props can drive a view and stay read-only', async () => {
  await fixture(`<template x-component="results">
    <i x-for="v in source" x-sort="{order}" x-filter="name" x-query="query" x-text="v.name"></i>
  </template>
  <section x-state="options" x-value='{"q":"album","order":"name"}'>
    <div x-store="rows" x-value='${JSON.stringify(data)}'>
      <div x-use="results" x-bind="source:store.rows,query:options.q,order:options.order"></div>
    </div>
  </section>`)
  assert.deepEqual(await text('i'), ['Album 2','Álbum 10'])
  await assert.rejects(set('i','v.name','changed'), /read-only/)
  await set('section','options.order','-name')
  assert.deepEqual(await text('i'), ['Álbum 10','Album 2'])
  await set('section','options.q','Print')
  assert.deepEqual(await text('i'), ['Print'])
})

test('invalid directives warn without affecting unrelated rows', async () => {
  const bad = ['x-filter="name"', 'x-query="n"', 'x-where="broken"', 'x-sort="a()"',
    'x-count="list"', 'x-count="n" x-query="n" x-filter="."', 'x-filter="name,,price" x-query="n"']
  await fixture(`<main x-state="list" x-value="[7]"><section x-state="n">
    ${bad.map(spec => '<b x-for="item in list" ' + spec + ' x-text="item"></b>').join('')}
    <i x-for="item in list" x-text="item"></i>
  </section></main>`)
  assert.deepEqual(await text('i'), ['7'])
  assert.deepEqual(await text('b'), [])
  assert.equal(warnings.splice(0).length, bad.length)
})

test('replacing sort rules, removing the anchor and restarting dispose all listeners', async () => {
  await setup()
  await page.$eval('template[x-sort]', el => el.setAttribute('x-sort','-name'))
  await rows([3,1,2])
  await option('sort','name')
  await rows([3,1,2])
  await page.evaluate(() => { HTMLX.stop(); HTMLX.start() })
  await rows([3,1,2])
  await page.$eval('template[x-sort]', el => el.remove())
  await option('q','missing')
  await option('q','')
  assert.deepEqual(await text('article'), [])
  assert.deepEqual(await text('em'), ['12','3','12'])
})

test('the guide works as written with a live count, sort, query and reset', async () => {
  const guide = await readFile('README.md','utf8')
  const [, example] = guide.match(/### Search, filter and sort[\s\S]*?```html\r?\n([\s\S]*?)```/)
  await fixture(example)
  await page.select('[x-model="filters.sort"]','price')
  assert.deepEqual(await text('article b'), ['Lisbon','Sidi Bou Saïd'])
  await page.type('input','said')
  assert.deepEqual(await text('article b'), ['Sidi Bou Saïd'])
  await page.select('[x-model="filters.type"]','Cities')
  assert.deepEqual(await text('[role=status]'), ['Matches 0'])
  assert.equal(await page.$eval('[x-show]', el => el.hidden), false)
  await click('[x-reset]')
  assert.deepEqual(await text('article b'), ['Sidi Bou Saïd','Lisbon'])
  assert.deepEqual(await text('[role=status]'), ['Matches 2'])
})

test('a query changed in a row connection leaves only matching rows and the right count', async () => {
  await page.evaluate(() => customElements.define('edit-query', class extends HTMLElement {
    connectedCallback() {
      if (HTMLX.get(this,'v') === 'three') HTMLX.set(this,'q','two')
    }
  }))
  await fixture(`<section x-state="list" x-value='["one","two","three"]'>
    <div x-state="q" x-value=""><aside x-state="n">
      <edit-query x-for="v in list" x-filter="." x-query="q" x-count="n" x-text="v"></edit-query>
    </aside></div></section>`)
  assert.deepEqual(await text('edit-query'), ['two'])
  assert.equal(await get('aside','n'), 1)
  await set('section','list',[])
  assert.deepEqual(await text('edit-query'), [])
  assert.equal(await get('aside','n'), 0)
})

test('a persisted print basket survives local filtering, sorting, removing, reloading and clearing', async () => {
  const check = async state => {
    for (const width of [320,375,449,513,545,673,705,768,865,961,993,1024,1280]) {
      await page.setViewport({ width, height:850 })
      const layout = await page.evaluate(() => {
        const root = document.documentElement
        const controls = document.querySelectorAll('a,button,input,select,summary,pre,.wall,.caption,.entry,.controls,.status')
        const clipped = [...controls].filter(el => {
          if (!el.getClientRects().length) return false
          const box = el.getBoundingClientRect()
          const style = getComputedStyle(el)
          return !box.width || box.left < 0 || box.right > root.clientWidth ||
            el.scrollWidth > el.clientWidth + 1 ||
            (el.hasAttribute('x-reset') && style.color === 'rgb(255, 255, 255)')
        })
        return [root.clientWidth, root.scrollWidth <= root.clientWidth, clipped.map(el => el.outerHTML.slice(0,95))]
      })
      assert.deepEqual(layout, [width,true,[]], state + ' at ' + width + 'px ' + JSON.stringify(layout))
      if (process.env.HTMLX_SHOTS && [320,545,865,1280].includes(width)) {
        await page.screenshot({ path:'responsive-shots/prints-' + state + '-' + width + '.png', fullPage:true })
      }
    }
  }
  const titles = () => text('article h2')
  assert.equal((await page.goto(base + '/catalog.html')).status(), 200)
  assert.deepEqual(await page.$$eval('script', scripts => scripts.map(s => s.src)), [base + '/dist/htmlx.min.js'])
  assert.deepEqual(await titles(), ['Sidi Bou Saïd','Mount Fuji','Lisbon','Amalfi','Zermatt','Marrakech'])
  await check('all')
  await page.type('input','SAID')
  assert.deepEqual(await titles(), ['Sidi Bou Saïd'])
  await page.click('.buy [x-increment]')
  await page.click('.status button')
  await page.select('[x-model="filters.type"]','Mountains')
  await page.select('[x-model="filters.sort"]','price')
  assert.deepEqual(await titles(), ['Zermatt','Mount Fuji'])
  await page.click('.buy [x-increment]')
  await page.click('.buy [x-increment]')
  await page.click('.basket summary')
  await page.click('.guide summary')
  assert.deepEqual(await text('.amount'), ['$72'])
  assert.deepEqual(await text('.entry:not([hidden]) > span'), ['1 × Sidi Bou Saïd','2 × Zermatt'])
  await check('open')
  await page.type('input','coast')
  assert.deepEqual(await titles(), [])
  assert.equal(await page.$eval('.empty', el => el.hidden), false)
  assert.deepEqual(await text('.amount'), ['$72'])
  await check('empty')
  await page.click('.entry:not([hidden]) button')
  assert.deepEqual(await text('.amount'), ['$48'])
  await page.reload()
  assert.deepEqual(await text('.amount'), ['$48'])
  await page.click('.basket summary')
  assert.deepEqual(await text('.entry:not([hidden]) > span'), ['2 × Zermatt'])
  await page.click('.bag [x-reset]')
  assert.deepEqual(await text('.basket summary b'), ['0','$0'])
  assert.equal(await page.evaluate(() => localStorage.getItem('htmlx:prints-v1')), null)
  await check('cleared')
})

test('resetting a group containing filters and a count keeps the count correct', async () => {
  await setup()
  await rows([1,2,3])
  await page.$eval('section', el => el.insertAdjacentHTML('afterbegin','<button id="clear" x-reset="opts">Reset</button>'))
  await click('#clear')
  await rows([1,2,3])
  await option('q','print')
  await rows([3])
  await click('#clear')
  await rows([1,2,3])
})

test('a synchronous query update triggered by the result count publishes the final count', async () => {
  await page.evaluate(() => customElements.define('change-search', class extends HTMLElement {
    connectedCallback() { HTMLX.set(this, 'q', 'one') }
  }))
  await fixture(`<main x-state="list" x-value='["one","two"]'>
    <div x-state="q" x-value=""><section x-state="hits">
      <template x-if="hits == 2"><change-search></change-search></template>
      <i x-for="v in list" x-filter="." x-query="q" x-count="hits" x-text="v"></i>
    </section></div>
  </main>`)
  assert.deepEqual(await text('i'), ['one'])
  assert.equal(await get('section','hits'), 1)
})

test('missing route filters and blank sort options restore the original view', async () => {
  await page.evaluate(() => history.replaceState(null, '', '/catalog'))
  await fixture(`<main x-router>
    <template x-route="/catalog"><section x-state="items" x-value='${JSON.stringify(data)}'>
      <i x-for="v in items" x-where="group: route.query.group" x-sort="{route.query.sort}" x-text="v.id"></i>
    </section></template>
  </main>`)
  assert.deepEqual(await text('i'), ['1','2','3'])
  await page.evaluate(() => HTMLX.navigate('/catalog?group=A&sort=-name'))
  assert.deepEqual(await text('i'), ['3','1'])
  await page.evaluate(() => HTMLX.navigate('/catalog?sort=+++'))
  assert.deepEqual(await text('i'), ['1','2','3'])
})

test('a detached list never inserts siblings or publishes a late count', async () => {
  await page.evaluate(() => customElements.define('retire-list', class extends HTMLElement {
    connectedCallback() { this.closest('section').remove() }
  }))
  await fixture(`<main x-state="hits" x-value="42">
    <section x-state="list" x-value="[1,2,3]">
      <template x-for="n in list" x-count="hits"><retire-list></retire-list></template>
    </section>
  </main>`)
  assert.equal(await get('main','hits'), 42)
})

test('a row or anchor removed in a connection callback does not disrupt siblings', async () => {
  await page.evaluate(() => customElements.define('remove-part', class extends HTMLElement {
    connectedCallback() {
      if (HTMLX.get(this,'n') === 2) {
        if (this.closest('section')) this.closest('section').querySelector('template').remove()
        else this.parentElement.remove()
      }
    }
  }))
  await fixture(`<main x-state="list" x-value="[1,2]">
    <section><p x-for="n in list"><remove-part></remove-part></p></section>
    <aside><p x-for="n in list"><remove-part></remove-part><i x-text="n"></i></p></aside>
    <b x-text="list.length"></b>
  </main>`)
  assert.deepEqual(await text('i,b'), ['1','2'])
})

test('a finite sequence of count changes can revisit an earlier size', async () => {
  await page.evaluate(() => customElements.define('search-again', class extends HTMLElement {
    set textContent(value) {
      super.textContent = value
      if (value === '2' && !this.once) { this.once = true; HTMLX.set(this, 'q', 'A') }
      else if (value === '1') HTMLX.set(this, 'q', '')
    }
    get textContent() { return super.textContent }
  }))
  await fixture(`<main x-state="list" x-value='["A","B"]'><section x-state="hits"><div x-state="q" x-value="">
    <search-again x-text="hits"></search-again>
    <i x-for="v in list" x-filter="." x-query="q" x-count="hits" x-text="v"></i>
  </div></section></main>`)
  assert.deepEqual(await text('i'), ['A','B'])
  assert.equal(await get('section','hits'), 2)
})

test('increasing count feedback is bounded and a second writer is reported', async () => {
  await page.evaluate(() => customElements.define('grow-list', class extends HTMLElement {
    set textContent(value) {
      super.textContent = value
      if (+value > 0 && +value < 40) HTMLX.set(this,'items',[...HTMLX.get(this,'items'),+value])
    }
    get textContent() { return super.textContent }
  }))
  await fixture(`<main x-state="items" x-value="[0]"><section x-state="hits">
    <grow-list x-text="hits"></grow-list>
    <i x-for="item in items" x-count="hits"></i>
  </section></main>`)
  assert.ok((await get('main','items')).length < 40)
  assert.ok(warnings.splice(0).some(m => /cycle/.test(m)))
  await fixture(`<main x-state="hits"><section x-state="a" x-value="[1,2]"><div x-state="b" x-value="[3]">
    <i x-for="v in a" x-count="hits"></i><b x-for="v in b" x-count="hits"></b>
  </div></section></main>`)
  assert.ok(warnings.splice(0).some(m => /x-count/.test(m)))
})

test('misplaced list directives and unknown list inputs warn once per element', async () => {
  await fixture(`<main x-state="numbers" x-value="[1,2]">
    <i x-sort="name"></i>
    <b x-if="numbers.length" x-filter="name" x-query="q"></b>
    <u x-for="n in numbers" x-sort="{missing}"></u>
    <s x-for="n in numbers" x-count="unknown"></s>
  </main>`)
  const messages = warnings.splice(0)
  assert.equal(messages.filter(m => m.includes('require x-for')).length, 2)
  assert.equal(messages.filter(m => m.includes('Unknown state')).length, 2)
  assert.equal(messages.length, 4)
})

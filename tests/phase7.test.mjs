import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { base, page, warnings, fixture, click, text, get, set } from './browser.mjs'

test('formulas honor precedence, unary signs, parentheses, subtraction and decimal formatting', async () => {
  await fixture(`<main x-state="qty" x-value="2"><div x-state="unit-price" x-value="3.5">
    <i x-calc="qty*{unit-price}+1" x-precision="2"></i>
    <i x-calc="1 - 2 - 3"></i><i x-calc="-(qty-1) * 2"></i>
    <i x-calc="2e2/5/2%6+.5"></i>
    <i x-calc="max(ceil(1.2), min(abs(-7), floor(6.2))) + round(1.8)"></i>
    <button x-increment="qty"></button>
  </div></main>`)
  assert.deepEqual(await text('i'), ['8.00','-4','-2','2.5','8'])
  await click('button')
  await set('div','unit-price',4)
  assert.deepEqual(await text('i'), ['13.00','-4','-4','2.5','8'])
})

test('named results chain, stay local and read-only, and recover from invalid numeric input', async () => {
  await fixture(`<main x-state="n" x-value="2">
    <section x-calc="6 / n" x-as="part">
      <b x-text="part"></b><i x-calc="part * 4"></i>
      <em x-show="part != null" x-class="large: part >= 3"></em>
    </section>
  </main>`)
  assert.equal(await get('main','part'), undefined)
  assert.deepEqual(await text('b,i'), ['3','12'])
  await assert.rejects(set('i','part',4), /read-only/)
  for (const n of [0, null, '3', true, [], {}]) {
    await set('main','n', n)
    assert.equal(await get('i','part'), null)
    assert.deepEqual(await text('b,i'), ['',''])
    assert.equal(await page.$eval('em', el => el.hidden && !el.classList.contains('large')), true)
  }
  await set('main','n',1)
  assert.deepEqual(await text('b,i'), ['6','24'])
  assert.equal(await page.$eval('em', el => !el.hidden && el.classList.contains('large')), true)
})

test('sum handles lists, row edits, reorders, component props, length changes and empty lists', async () => {
  await fixture(`<template x-component="bill"><b x-calc="sum(items, qty * price.cents) / 100" x-precision="2"></b></template>
    <main x-store="cart" x-value='[{"id":1,"qty":2,"price":{"cents":125}},{"id":2,"qty":1,"price":{"cents":250}}]'>
      <div x-use="bill" x-bind="items: store.cart"></div>
      <p x-for="line in store.cart" x-key="line.id">
        <button x-increment="line.qty" x-calc="line.price.cents * line.qty"></button>
        <button x-remove="line">Remove</button>
      </p>
      <i x-calc="sum(store.cart, qty)"></i>
      <em x-state="fees" x-value="[3,4,5]" x-calc="sum(fees)"></em>
    </main>`)
  assert.deepEqual(await text('b,i,em'), ['5.00','3','12'])
  await click('[x-increment]')
  assert.deepEqual(await text('b,i'), ['6.25','4'])
  const items = await get('main','store.cart')
  await set('main','store.cart',items.reverse())
  assert.deepEqual(await text('[x-increment]'), ['250','375'])
  await click('[x-remove]')
  await click('[x-increment]')
  assert.deepEqual(await text('b,i'), ['5.00','4'])
  await click('[x-remove]')
  assert.deepEqual(await text('b,i'), ['0.00','0'])
})

test('malformed formulas never execute code or interfere with a valid sibling', async () => {
  const bad = ['alert(1)', '1;window.ran=1', 'new Date()', 'n[0]', 'n.toString()', 'n +', '(n', '1 2',
    'n = 1', '1e999', 'min(1)', 'sum(n, sum(n))', '1+'.repeat(100) + '1']
  await fixture('<main x-state="n" x-value="4">' +
    bad.map(expr => '<i x-calc="' + expr + '">fallback</i>').join('') +
    '<b x-calc="n*2"></b></main>')
  assert.equal(await page.evaluate(() => window.ran), undefined)
  assert.deepEqual(await text('i'), bad.map(() => 'fallback'))
  assert.equal(warnings.filter(w => w.includes('Invalid x-calc')).length, bad.length)
  warnings.length = 0
  assert.deepEqual(await text('b'), ['8'])
})

test('class rules preserve other tokens, support SVG and quoted commas, and restore on teardown', async () => {
  await fixture(`<main x-state="data" x-value='{"label":"A,B","ready":false}'>
    <form class="static on" x-class='on: data.ready, badge: data.label == "A,B"'>
      <input name="classList">
    </form>
    <svg x-class="off: !data.ready"></svg>
  </main>`)
  const classes = () => page.$$eval('form,svg', els => els.map(el => el.getAttribute('class')))
  assert.deepEqual(await classes(), ['static badge','off'])
  await page.$eval('form', el => el.setAttribute('class','static badge extra'))
  await set('main','data',{ label: 'C', ready: true })
  assert.deepEqual(await classes(), ['static extra on',''])
  await set('main','data.ready',false)
  await page.evaluate(() => HTMLX.stop())
  assert.deepEqual(await classes(), ['static extra on',''])
})

test('replacing a formula retires its subscribers, including when its element leaves the page', async () => {
  await fixture(`<main x-state="n" x-value="2"><p x-calc="n+1" x-as="v"><i x-calc="v*3"></i></p></main>`)
  await page.$eval('p', el => el.setAttribute('x-calc','n*2'))
  assert.deepEqual(await text('i'), ['12'])
  await page.evaluate(() => { window.retired = document.querySelector('p'); window.retired.remove() })
  await set('main','n', 9)
  assert.deepEqual(await page.evaluate(() => [window.retired.textContent, HTMLX.get(window.retired,'v') === undefined]), ['12',true])
})

test('persist restores before descendants bind, keeps reset defaults and survives stop and restart', async () => {
  await page.evaluate(() => localStorage.setItem('htmlx:order-v1','{"qty":5}'))
  await fixture(`<main x-store="order" x-value='{"qty":1}' x-persist="order-v1">
    <b x-calc="store.order.qty * 2"></b><button x-increment="store.order.qty"></button>
    <button x-reset="store.order"></button></main>`)
  assert.deepEqual(await text('b'), ['10'])
  await click('button')
  assert.equal(await page.evaluate(() => localStorage.getItem('htmlx:order-v1')), '{"qty":6}')
  await page.evaluate(() => { HTMLX.stop(); HTMLX.start() })
  assert.deepEqual(await text('b'), ['12'])
  await click('[x-reset]')
  assert.deepEqual(await text('b'), ['2'])
  assert.equal(await page.evaluate(() => localStorage.getItem('htmlx:order-v1')), null)
})

test('session and local keys stay separate and removing persistence stops writes', async () => {
  await fixture(`<main x-state="n" x-value="0" x-persist><button x-increment="n" x-text="n"></button></main>`)
  await click('button')
  await page.$eval('main', el => el.setAttribute('x-persist', 'session:n'))
  assert.deepEqual(await text('button'), ['0'])
  await click('button')
  await click('button')
  await page.$eval('main', el => el.removeAttribute('x-persist'))
  await click('button')
  assert.deepEqual(await text('button'), ['3'])
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('htmlx:n'),sessionStorage.getItem('htmlx:n')]), ['1','2'])
})

test('invalid stored JSON and quota errors preserve in-memory edits and unrelated keys', async () => {
  await page.evaluate(() => {
    localStorage.setItem('htmlx:count','{broken')
    localStorage.setItem('count','external')
    Storage.prototype.setItem = () => { throw new DOMException('quota', 'QuotaExceededError') }
  })
  await fixture(`<main x-state="count" x-persist><button x-increment="count" x-text="count"></button></main>`)
  await click('button')
  await click('button')
  assert.deepEqual(await text('button'), ['2'])
  assert.equal(await page.evaluate(() => localStorage.getItem('count')), 'external')
  assert.equal(warnings.splice(0).length, 2)
})

test('the soda shop restores a mix after reload, caps quantities and clears the discount and cart', async () => {
  const check = async mode => {
    for (const width of [320,375,449,513,545,673,705,768,865,961,993,1024,1280]) {
      await page.setViewport({ width, height: 850 })
      const result = await page.evaluate(() => {
        const root = document.documentElement
        const nodes = document.querySelectorAll('a,button,summary,pre,.name,.stepper,.line,.offer,.stamps,.receipt-head,.shelf li')
        const clipped = [...nodes].filter(el => {
          if (!el.getClientRects().length) return false
          const rect = el.getBoundingClientRect()
          return !rect.width || rect.left < 0 || rect.right > root.clientWidth || el.scrollWidth > el.clientWidth + 1
        })
        return [root.clientWidth, root.scrollWidth <= root.clientWidth, clipped.map(el => el.outerHTML.slice(0,100))]
      })
      assert.deepEqual(result, [width,true,[]], mode + ' at ' + width)
      if (process.env.HTMLX_SHOTS && [320,545,993,1280].includes(width)) {
        await page.screenshot({ path: 'responsive-shots/cart-' + mode + '-' + width + '.png', fullPage: true })
      }
    }
  }
  assert.equal((await page.goto(base + '/cart.html')).status(), 200)
  assert.deepEqual(await page.$$eval('script', scripts => scripts.map(s => s.src)), [base + '/dist/htmlx.min.js'])
  assert.deepEqual(await text('.total strong'), ['$0.00'])
  await check('empty')
  await page.click('[x-increment]')
  assert.deepEqual(await text('.total strong'), ['$3.50'])
  assert.equal(await page.$$eval('.picked', els => els.length), 1)
  await page.evaluate(() => {
    const [orange,lime,cherry] = document.querySelectorAll('[x-increment]')
    for (const el of [orange,lime,lime,cherry,cherry]) el.click()
  })
  assert.deepEqual(await text('.quantity'), ['2','2','2'])
  assert.deepEqual(await text('.total strong'), ['$18.00'])
  assert.equal(await page.$$eval('.earned .ink', els => els.length), 6)
  await page.reload()
  assert.deepEqual(await text('.quantity'), ['2','2','2'])
  assert.deepEqual(await text('.total strong'), ['$18.00'])
  await page.click('summary')
  await check('discount')
  await page.click('[x-decrement]')
  assert.deepEqual(await text('.total strong'), ['$17.50'])
  assert.equal(await page.$('.earned'), null)
  await page.evaluate(() => {
    for (const btn of document.querySelectorAll('[x-increment]')) for (let i = 0; i < 15; i++) btn.click()
  })
  assert.deepEqual(await text('.quantity'), ['12','12','12'])
  assert.deepEqual(await text('.total strong'), ['$123.00'])
  await check('limit')
  await page.click('[x-reset]')
  assert.equal(await page.evaluate(() => localStorage.getItem('htmlx:soda-v1')), null)
  await page.reload()
  assert.deepEqual(await text('.quantity'), ['0','0','0'])
  assert.deepEqual(await text('.total strong'), ['$0.00'])
})

test('class changes on an ancestor leave keyed rows, focus and local edits intact', async () => {
  await fixture(`<main x-state="rows" x-value='[{"id":1,"n":2}]'>
    <section x-for="row in rows" x-key="row.id">
      <input x-model="row.n"><i x-calc="row.n * 2"></i>
    </section>
  </main>`)
  await page.focus('input')
  await page.evaluate(() => {
    window.field = document.activeElement
    document.querySelector('main').setAttribute('x-class','filled: rows.length')
  })
  assert.equal(await page.evaluate(() => document.activeElement === window.field), true)
  assert.equal(await page.$eval('main', el => el.className), 'filled')
  await set('section','row.n',7)
  assert.deepEqual(await text('i'), ['14'])
})

test('unavailable storage warns once and leaves the form usable', async () => {
  await page.evaluate(() => Object.defineProperty(window,'localStorage',{get(){ throw Error('unavailable') }}))
  await fixture(`<section x-state="visits" x-persist="visits">
    <button x-increment="visits" x-calc="visits + 1"></button>
  </section>`)
  await click('button')
  assert.deepEqual(await text('button'), ['2'])
  assert.match(warnings.shift(), /Storage unavailable/)
})

test('the calculation guide reacts to numeric input, reload and reset exactly as documented', async () => {
  const readme = await readFile('README.md', 'utf8')
  const [, sample] = readme.match(/## Calculations[\s\S]*?```html\r?\n([\s\S]*?)```/)
  await fixture(sample)
  assert.deepEqual(await text('output'), ['25.00'])
  await page.$eval('input', el => el.select())
  await page.keyboard.press('Backspace')
  assert.deepEqual(await text('output'), [''])
  assert.equal(await page.$eval('[x-class]', el => el.hidden), true)
  await page.keyboard.type('6')
  assert.deepEqual(await text('.group-order output'), ['75.00'])
  await page.reload()
  await fixture(sample)
  assert.deepEqual(await text('.group-order output'), ['75.00'])
  await click('button')
  assert.deepEqual(await text('output'), ['25.00'])
  assert.equal(await page.$('.group-order'), null)
  assert.equal(await page.evaluate(() => localStorage.getItem('htmlx:tickets-v1')), null)
})

test('a calculation uses the live request result and the ticket count across multiple routes', async () => {
  await page.evaluate(() => history.replaceState(null, '', '/shop'))
  await fixture(`<section x-store="cart" x-value='{"qty":2}' x-persist="order">
    <main x-router>
      <template x-route="/shop"><div x-get="/api/trails" x-as="trails">
        <i x-calc="trails.length * store.cart.qty"></i>
        <a href="/bill" x-link>View bill</a>
      </div></template>
      <template x-route="/bill"><div x-calc="store.cart.qty * 3" x-as="total">
        <button x-increment="store.cart.qty" x-text="total"></button>
      </div></template>
    </main>
  </section>`)
  await page.waitForSelector('[data-request=success]')
  assert.deepEqual(await text('i'), ['6'])
  await click('a')
  await click('button')
  assert.deepEqual(await text('button'), ['9'])
  await page.goBack()
  await page.waitForSelector('[data-request=success]')
  assert.deepEqual(await text('i'), ['9'])
  assert.equal(await page.evaluate(() => localStorage.getItem('htmlx:order')), '{"qty":3}')
})

test('an overflowing sum stays invalid inside a clamp and recovers after an edit', async () => {
  await fixture(`<main x-state="fees" x-value="[1e308,1e308]">
    <i x-calc="min(3, sum(fees))"></i>
  </main>`)
  assert.deepEqual(await text('i'), [''])
  await set('main','fees',[1,1])
  assert.deepEqual(await text('i'), ['2'])
})

test('editing class rules on a calculated container preserves a focused row and its bindings', async () => {
  await fixture(`<main x-state="rows" x-value='[{"id":1,"n":3}]'>
    <section x-calc="sum(rows, n)" x-as="total">
      <label x-for="row in rows" x-key="row.id"><input x-model="row.n" type="number"></label>
      <i x-text="total"></i>
    </section>
  </main>`)
  await page.focus('input')
  await page.evaluate(() => {
    window.field = document.activeElement
    document.querySelector('section').setAttribute('x-class','ready: total > 2')
  })
  assert.equal(await page.evaluate(() => document.activeElement === window.field), true)
  assert.equal(await page.$eval('section', el => el.className), 'ready')
  await set('label','row.n',1)
  assert.deepEqual(await text('i'), ['1'])
  assert.equal(await page.$eval('section', el => el.className), '')
})

test('reset clears an unparseable entry even when the value is already the default', async () => {
  await page.evaluate(() => localStorage.setItem('htmlx:visits','bad data'))
  await fixture(`<main x-state="visits" x-persist><button x-reset="visits" x-text="visits"></button></main>`)
  assert.match(warnings.shift(), /Could not restore/)
  assert.deepEqual(await text('button'), ['0'])
  await click('button')
  assert.equal(await page.evaluate(() => localStorage.getItem('htmlx:visits')), null)
})

test('request feedback recovers when a conflicting x-show is removed', async () => {
  await fixture(`<main x-state="flag" x-value="true">
    <section x-get="/api/trails" x-on="click" x-delay="5000" x-as="items">
      <button type="button">Go</button>
      <p x-loading hidden>Loading</p>
      <i x-loading x-show="!flag" hidden>Loading too</i>
    </section></main>`)
  assert.match(warnings.shift(), /one visibility/)
  await page.$eval('p', el => el.setAttribute('x-show','flag'))
  assert.match(warnings.shift(), /one visibility/)
  await click('button')
  await page.$$eval('p,i', els => els.forEach(el => el.removeAttribute('x-show')))
  assert.deepEqual(await page.$$eval('p,i', els => els.map(el => el.hidden)), [false,false])
  await page.evaluate(() => HTMLX.stop())
})

test('malformed class lists never treat quoted text or duplicate names as new rules', async () => {
  await fixture(`<main x-state="ok" x-value="true">
    <i x-class='a: ok == "bad, b: ok'></i>
    <i x-class="a: ok,"></i><i x-class="a: ok,,b: ok"></i>
    <i x-class="a: missing, a: ok"></i>
    <i x-class=""></i>
  </main>`)
  assert.deepEqual(await page.$$eval('i', els => els.map(el => el.className)), ['', 'a', 'a b', '', ''])
  assert.equal(warnings.splice(0).length, 6)
})

test('rounded negatives have no negative zero in text, named results or saved state', async () => {
  await fixture(`<main x-state="saved" x-value="0" x-persist>
    <i x-calc="-0.1" x-precision="0"></i><i x-calc="-0.001" x-precision="2"></i>
    <i x-calc="-0.01" x-precision="2"></i>
    <button x-calc="round(-0.1)" x-as="r" x-set="saved" x-from="r"></button>
  </main>`)
  assert.deepEqual(await text('i'), ['0','0.00','-0.01'])
  assert.equal(await get('button','r'), 0)
  await click('button')
  assert.equal(await page.evaluate(() => localStorage.getItem('htmlx:saved')), null)
})

test('local and session prefixes ignore space before a persistence key', async () => {
  await fixture(`<main x-state="a" x-persist="local: draft"><button x-increment="a"></button></main>
    <aside x-state="b" x-persist="session: draft"><button x-increment="b"></button></aside>`)
  await click('main button')
  await click('aside button')
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('htmlx:draft'),sessionStorage.getItem('htmlx:draft')]), ['1','1'])
})

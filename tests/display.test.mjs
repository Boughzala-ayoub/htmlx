import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { base, page, warnings, fixture, click, text, get, set } from './browser.mjs'

const attrs = (selector, ...names) => page.$eval(selector, (el, keys) => keys.map(k => Element.prototype.getAttribute.call(el,k)), names)

test('formatted text and computed prices follow locale, precision and currency without changing state', async () => {
  await fixture(`<main x-state="model" x-value='{"price":1234.5,"locale":"en-US","currency":"USD","rate":0.265}'>
    <i x-text="model.price" x-format="currency" x-currency="{model.currency}" x-locale="{model.locale}"></i>
    <i x-calc="model.price * 2" x-format="currency" x-locale="{model.locale}" x-precision="0"></i>
    <i x-text="model.price" x-format="number" x-locale="en-US" x-precision="2"></i>
    <i x-text="model.rate" x-format="percent" x-locale="en-US" x-precision="1"></i>
    <section x-calc="model.price * 2" x-as="total"><b x-text="total" x-format="currency"></b></section>
  </main>`)
  assert.deepEqual(await text('i,b'), ['$1,234.50','$2,469','1,234.50','26.5%','$2,469.00'])
  await set('main','model.locale','de-DE')
  await set('main','model.currency','EUR')
  assert.deepEqual(await text('i'), ['1.234,50\u00a0€','2.469\u00a0$','1,234.50','26.5%'])
  await set('main','model.price',5)
  assert.deepEqual(await text('i,b'), ['5,00\u00a0€','10\u00a0$','5.00','26.5%','$10.00'])
  assert.equal(await get('section','total'), 10)
  assert.equal(await get('main','model.price'), 5)
})

test('range models use current limits on mount, batch updates and constraint changes', async () => {
  await fixture(`<main x-state="s" x-value='{"val":250,"min":0,"max":500,"step":10}'>
    <input type="range" x-model="s.val" x-attr="min:s.min,max:s.max,step:s.step">
  </main>`)
  const value = () => page.$eval('input', el => el.valueAsNumber)
  assert.equal(await value(), 250)
  await set('main','s',{val:50,min:0,max:100,step:10})
  assert.equal(await value(), 50)
  await set('main','s',{val:250,min:0,max:500,step:10})
  assert.equal(await value(), 250)
  for (const [name, bound, expected] of [
    ['max',80,80], ['max',500,250], ['min',300,300], ['min',0,250], ['step',100,300], ['step',10,250]
  ]) {
    await set('main','s.' + name,bound)
    assert.equal(await value(), expected)
    assert.equal(await get('main','s.val'), 250)
  }
  await page.$eval('input', el => {
    el.value = '140'
    el.dispatchEvent(new Event('input'))
  })
  assert.equal(await get('main','s.val'), 140)
})

test('discarding bound images never requests their fallback URLs', async () => {
  const requests = []
  page.on('request', req => { if (req.resourceType() === 'image') requests.push(new URL(req.url()).pathname) })
  await fixture(`<main x-state="d" x-value='{"src":"prints/sidi.svg","show":true}'>
    <template x-if="d.show"><img src="prints/amalfi.svg" x-src="d.src"></template>
    <template x-if="d.show"><div><img src="prints/arch.svg" x-src="d.src"></div></template>
  </main>`)
  await page.evaluate(() => Promise.all(Array.from(document.images, img => img.decode())))
  assert.deepEqual(requests, ['/prints/sidi.svg'])
  await page.evaluate(async () => {
    const images = Array.from(document.images)
    document.querySelector('main div').remove()
    await Promise.resolve()
    HTMLX.set(document.querySelector('main'),'d.show',false)
    await Promise.all(images.map(img => img.decode()))
  })
  assert.deepEqual(requests, ['/prints/sidi.svg'])
})

test('remounting images preserves the authored fallback and honors edits while detached', async () => {
  await fixture(`<main x-state="d" x-value='{"src":"prints/tram.svg"}'>
    <img src="prints/fuji.svg" x-src="d.src"><img src="prints/arch.svg" x-src="d.src">
  </main>`)
  const sources = await page.evaluate(async () => {
    const main = document.querySelector('main')
    const images = Array.from(document.images)
    main.replaceChildren()
    await Promise.resolve()
    HTMLX.set(main, 'd.src', 'prints/sidi.svg')
    const read = () => images.map(img => img.getAttribute('src'))
    const detached = read()
    images[1].setAttribute('src', 'prints/amalfi.svg')
    main.append(...images)
    await Promise.resolve()
    const mounted = read()
    HTMLX.stop()
    return [detached, mounted, read()]
  })
  assert.deepEqual(sources, [
    ['prints/tram.svg','prints/tram.svg'],
    ['prints/sidi.svg','prints/sidi.svg'],
    ['prints/fuji.svg','prints/amalfi.svg']
  ])
})

test('turning live images into a branch or a slot retains their original markup', async () => {
  await fixture(`<template x-component="wrap"><slot></slot></template>
    <main x-state="d" x-value='{"show":true,"src":"prints/tram.svg"}'>
      <section><img src="prints/fuji.svg" x-src="d.src"></section>
      <article><img src="prints/arch.svg" x-src="d.src"></article>
    </main>`)
  await page.evaluate(() => {
    document.querySelector('section').setAttribute('x-if','d.show')
    document.querySelector('article').setAttribute('x-use','wrap')
  })
  await page.waitForSelector('slot img')
  await page.$$eval('img', images => images.forEach(img => img.removeAttribute('x-src')))
  assert.deepEqual(await attrs('section img','src'), ['prints/fuji.svg'])
  assert.deepEqual(await attrs('slot img','src'), ['prints/arch.svg'])
})

test('attribute edits preserve fieldset focus and restore only retired bindings', async () => {
  await fixture(`<main x-state="s" x-value='{"locked":false,"tag":"x"}'>
    <fieldset disabled title="old" x-disabled="s.locked" x-attr="title:s.tag"><input></fieldset>
  </main>`)
  await page.focus('input')
  await page.$eval('fieldset', el => el.setAttribute('x-attr','data-tag:s.tag'))
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('input')), true)
  assert.deepEqual(await attrs('fieldset','disabled','title','data-tag'), [null,'old','x'])
  await page.$eval('fieldset', el => el.removeAttribute('x-disabled'))
  assert.deepEqual(await attrs('fieldset','disabled','title','data-tag'), ['','old','x'])
})

test('equivalent image bindings avoid repeat loads and still restore the original src', async () => {
  await fixture(`<main x-state="s" x-value='{"src":"prints/tram.svg","label":"Lisbon"}'>
    <img src="prints/fuji.svg" x-src="s.src" x-attr="alt:s.label">
  </main>`)
  const mutations = await page.$eval('img', async img => {
    await img.decode()
    let writes = 0
    const observer = new MutationObserver(records => { writes += records.length })
    observer.observe(img,{attributeFilter:['src']})
    img.setAttribute('x-attr','title:s.label')
    await Promise.resolve()
    img.setAttribute('x-src',' s.src ')
    await Promise.resolve()
    img.parentElement.setAttribute('x-show','s.src')
    await img.decode()
    observer.disconnect()
    return writes
  })
  assert.equal(mutations, 0)
  assert.deepEqual(await attrs('img','src','alt','title'), ['prints/tram.svg',null,'Lisbon'])
  await page.$eval('img', img => img.removeAttribute('x-src'))
  assert.deepEqual(await attrs('img','src'), ['prints/fuji.svg'])
})

test('number formatting trims the page language and precision and handles a blank language', async () => {
  for (const lang of [' de-DE ', '   ']) {
    await page.evaluate(value => { document.documentElement.lang = value },lang)
    await fixture(`<main x-state="n" x-value="1234.5">
      <i x-text="n" x-format="number"></i><b x-text="n" x-format="number" x-precision=" 2 "></b>
    </main>`)
    const expected = await page.evaluate(locale => [undefined,2].map(digits =>
      new Intl.NumberFormat(locale || navigator.language,{minimumFractionDigits:digits}).format(1234.5)),lang.trim())
    assert.deepEqual(await text('i,b'),expected)
  }
})

test('plain text warns about unused precision and date calculations preserve fallback text', async () => {
  await fixture(`<main x-state="n" x-value="5">
    <i x-text="n" x-precision="2"></i><b x-calc="n" x-format="date">fallback</b>
  </main>`)
  assert.deepEqual(await text('i,b'), ['5','fallback'])
  assert.match(warnings.shift() ?? '', /x-precision/)
  assert.match(warnings.shift() ?? '', /date/)
})

test('calendar dates are strict, stable in western time zones and recover after invalid input', async () => {
  await page.emulateTimezone('America/Los_Angeles')
  await fixture(`<main x-state="d" x-value="2028-02-29">
    <time x-text="d" x-format="date" x-locale="en-US" x-attr="datetime: d"></time>
  </main>`)
  assert.deepEqual(await text('time'), ['Feb 29, 2028'])
  assert.deepEqual(await attrs('time','datetime'), ['2028-02-29'])
  for (const invalid of ['2027-02-29','2026-04-31','2026-13-01','2026-01-01T00:00:00Z',{},null,0]) {
    await set('main','d',invalid)
    assert.deepEqual(await text('time'), [''])
  }
  await set('main','d','2030-01-01')
  assert.deepEqual(await text('time'), ['Jan 1, 2030'])
})

test('invalid locale, currency, format and precision stay local to their binding', async () => {
  await fixture(`<main x-state="data" x-value='{"currency":"USD","lang":"en-US","n":0}'>
    <i x-text="data.n" x-format="currency" x-currency="{data.currency}" x-locale="{data.lang}"></i>
    <u x-text="data.n" x-format="bytes">fallback</u>
    <u x-calc="data.n * 2" x-format="number" x-precision="35">fallback</u>
    <b x-text="data.n"></b>
  </main>`)
  assert.deepEqual(await text('u'), ['fallback','fallback'])
  assert.equal(warnings.splice(0).length, 2)
  assert.deepEqual(await text('i'), ['$0.00'])
  await set('main','data.currency','bad-value')
  assert.deepEqual(await text('i'), [''])
  await set('main','data.currency','JPY')
  assert.deepEqual(await text('i'), ['¥0'])
  await set('main','data.lang','invalid_locale')
  assert.deepEqual(await text('i'), [''])
  await set('main','data.lang','en-US')
  for (const n of ['1',null,[],true]) {
    await set('main','data.n',n)
    assert.deepEqual(await text('i'), [''])
  }
  await set('main','data.n',10)
  assert.deepEqual(await text('i,b'), ['¥10','10'])
  assert.equal(warnings.splice(0).length, 2)
})

test('text attributes retain false and zero, remove missing scalars, restore authored values and handle forms', async () => {
  await fixture(`<main x-state="d" x-value='{"title":"A&B","flag":false,"n":0}'>
    <form title="original" x-attr="title: d.title, aria-expanded: d.flag, data-count: d.n">
      <input name="getAttribute"><input name="setAttribute"><input name="removeAttribute">
    </form>
    <svg x-attr="aria-label: d.title"></svg>
  </main>`)
  const form = () => attrs('form','title','aria-expanded','data-count')
  assert.deepEqual(await form(), ['A&B','false','0'])
  await set('main','d',{title:'<b>plain</b>',n:12,flag:true})
  assert.deepEqual(await form(), ['<b>plain</b>','true','12'])
  assert.deepEqual(await attrs('svg','aria-label'), ['<b>plain</b>'])
  await set('main','d',{title:null,n:[1]})
  assert.deepEqual(await form(), [null,null,null])
  await page.$eval('form', el => Element.prototype.removeAttribute.call(el,'x-attr'))
  assert.deepEqual(await form(), ['original',null,null])
})

test('required, readonly and disabled conditions update native control behavior and clean up', async () => {
  await fixture(`<main x-state="n" x-value="0"><form>
    <input x-required="!n" x-readonly="n >= 2" x-attr="placeholder: n">
    <button disabled type="button" x-increment="n" x-disabled="n >= 2">Add</button>
    <fieldset x-disabled="n == 1"><input name="disabled"></fieldset>
  </form></main>`)
  const status = () => page.evaluate(() => {
    const field = document.querySelector('input')
    return [field.required,field.readOnly,field.validity.valid,document.querySelector('button').disabled,
      document.querySelector('fieldset input').matches(':disabled')]
  })
  assert.deepEqual(await status(), [true,false,false,false,false])
  await click('button')
  assert.deepEqual(await status(), [false,false,true,false,true])
  await click('button')
  await click('button')
  assert.equal(await get('main','n'), 2)
  assert.deepEqual(await status(), [false,true,true,true,false])
  await page.evaluate(() => HTMLX.stop())
  assert.deepEqual(await status(), [false,false,true,true,false])
})

test('only explicit attribute names and appropriate elements can own DOM bindings', async () => {
  await fixture(`<main x-state="v" x-value="plain">
    <div x-attr="onclick:v, style:v, srcdoc:v, id:v, href:v, src:v, x-on:v, data-request:v, aria-busy:v, title:v, TITLE:v"></div>
    <div x-src="v" x-href="v" x-disabled="v"></div>
    <a x-href="v" x-link href="/catalog.html"></a>
  </main>`)
  assert.deepEqual(await attrs('div','onclick','style','srcdoc','id','href','src','x-on','data-request','aria-busy','title'),
    [null,null,null,null,null,null,null,null,null,'plain'])
  assert.deepEqual(await attrs('a','href'), ['/catalog.html'])
  assert.equal(warnings.splice(0).length, 14)
})

test('link state handles null, rejected schemes, special characters, templates and teardown', async () => {
  await fixture(`<main x-state="v" x-value='{"url":"https://example.org/a","id":"a/b c","q":"A & B"}'>
    <a href="/fallback" x-href="v.url"></a>
    <a id="post" x-href="/shop/{v.id}?term={v.q}"></a>
  </main>`)
  assert.deepEqual(await attrs('a','href'), ['https://example.org/a'])
  assert.deepEqual(await attrs('#post','href'), ['/shop/a%2Fb%20c?term=A%20%26%20B'])
  for (const url of [null, false, {}, '', '   ', 'javascript:void(0)', 'data:text/plain,x', 'file:///a', 'https://user:secret@example.org', 'http://[']) {
    await set('main','v.url',url)
    assert.deepEqual(await attrs('a','href'), [null])
  }
  for (const id of [null, [], '', '.', '..']) {
    await set('main','v.id',id)
    assert.deepEqual(await attrs('#post','href'), [null])
  }
  await set('main','v',{url:'catalog.html',id:10,q:'..'})
  assert.deepEqual(await attrs('a','href'), ['catalog.html'])
  assert.deepEqual(await attrs('#post','href'), ['/shop/10?term=..'])
  await page.evaluate(() => HTMLX.stop())
  assert.deepEqual(await attrs('a','href'), ['/fallback'])
  assert.deepEqual(await attrs('#post','href'), [null])
})

test('an attribute edit leaves focused rows intact and old attribute subscriptions retire', async () => {
  await fixture(`<main x-state="data" x-value='{"a":"a","b":"b","items":[1,2]}' x-attr="title:data.a">
    <p x-for="n in data.items" x-key="n"><input type="number" x-model="n"></p>
  </main>`)
  await page.focus('input')
  await page.evaluate(() => {
    window.typed = document.activeElement
    document.querySelector('main').setAttribute('x-attr','title:data.b')
  })
  await set('main','data.a','stale')
  assert.deepEqual(await attrs('main','title'), ['b'])
  assert.equal(await page.evaluate(() => document.activeElement === window.typed), true)
  await set('main','data.b','fresh')
  assert.deepEqual(await attrs('main','title'), ['fresh'])
})

test('request results support formatted fields and accessible attributes across keyed reordering', async () => {
  await fixture(`<section x-get="/api/trails" x-as="trails">
    <template x-component="tile">
      <a x-href="/trails/{item.slug}" x-attr="title:item.name" x-text="item.name"></a>
    </template>
    <b x-text="trails.length" x-format="number"></b>
    <div x-for="t in trails" x-key="t.slug" x-use="tile" x-bind="item:t"></div>
  </section>`)
  await page.waitForSelector('[data-request=success]')
  assert.deepEqual(await text('b'), ['3'])
  assert.deepEqual(await attrs('a','title','href'), ['Pine Lake','/trails/pine-lake'])
  await set('section','trails',(await get('section','trails')).reverse())
  assert.deepEqual(await attrs('a','title','href'), ['Gull Point','/trails/gull-point'])
})

test('a localized calculation suppresses a rounded negative zero while keeping its sign above the threshold', async () => {
  await fixture(`<main x-state="n" x-value="-0.001">
    <i x-calc="n" x-format="currency" x-locale="en-US"></i>
    <i x-calc="n" x-format="number" x-precision="2" x-locale="en-US"></i>
  </main>`)
  assert.deepEqual(await text('i'), ['$0.00','0.00'])
  await set('main','n',-0.01)
  assert.deepEqual(await text('i'), ['-$0.01','-0.01'])
})

test('image bindings follow direct paths and templates, drop unusable values and restore originals', async () => {
  await fixture(`<main x-state="data" x-value='{"id":"tram","src":"prints/arch.svg","title":"Lisbon"}'>
    <img id="main" x-src="data.src" src="prints/fuji.svg">
    <img id="detail" x-src="./prints/{data.id}.svg" alt="fallback" x-attr="alt: data.title">
  </main>`)
  await page.evaluate(() => Promise.all(Array.from(document.images, img => img.decode())))
  assert.deepEqual(await attrs('#main','src'), ['prints/arch.svg'])
  assert.deepEqual(await attrs('#detail','src','alt'), ['./prints/tram.svg','Lisbon'])
  for (const src of [null, [], ' ', 'javascript:void(0)','data:text/plain,hello','file:///x']) {
    await set('main','data.src',src)
    assert.deepEqual(await attrs('#main','src'), [null])
  }
  await set('main','data',{id:'fuji',title:'Mount Fuji',src:'prints/amalfi.svg'})
  await page.evaluate(() => Promise.all(Array.from(document.images, img => img.decode())))
  assert.deepEqual(await attrs('#detail','src','alt'), ['./prints/fuji.svg','Mount Fuji'])
  await page.evaluate(() => HTMLX.stop())
  assert.deepEqual(await attrs('#main','src'), ['prints/fuji.svg'])
  assert.deepEqual(await attrs('#detail','src','alt'), [null,'fallback'])
})

test('the print shop keeps images, links, formatted totals and disabled state in sync in four locales', async () => {
  assert.equal((await page.goto(base + '/catalog.html')).status(), 200)
  assert.equal(await page.$eval('.status button', el => el.disabled), true)
  const posters = await page.$$eval('article', async rows => Promise.all(rows.map(async row => {
    const link = row.querySelector('a')
    const img = link.querySelector('img')
    await img.decode()
    return [img.naturalWidth > 0, img.alt === row.querySelector('h2').textContent, img.src === link.href, link.dataset.collection]
  })))
  assert.deepEqual(posters, ['Coast','Mountains','Cities','Coast','Mountains','Cities'].map(type => [true,true,true,type]))
  await page.select('[x-model="filters.sort"]','price')
  assert.equal(await page.$eval('.status button', el => el.disabled), false)
  assert.deepEqual(await attrs('article a','href'), ['prints/tram.svg'])
  await click('.status button')
  assert.equal(await page.$eval('.status button', el => el.disabled), true)
  await click('article [x-increment]')
  await click('article [x-increment]')
  await click('.basket summary')
  await click('.guide summary')
  for (const locale of ['en-US','ar-TN','de-DE','fr-TN']) {
    await page.select('[x-model="locale"]',locale)
    const format = await page.evaluate(lang => {
      const f = new Intl.NumberFormat(lang,{style:'currency',currency:'USD',maximumFractionDigits:0})
      return [f.format(24), f.format(48)]
    }, locale)
    assert.deepEqual(await text('article:first-child .caption div:first-child > span'), [format[0]])
    assert.deepEqual(await text('.amount,.entry:not([hidden]) strong'), [format[1],format[1]])
    for (const width of [320,375,449,513,545,673,705,768,865,961,993,1024,1280]) {
      await page.setViewport({width,height:850})
      const result = await page.evaluate(() => {
        const root = document.documentElement
        const controls = document.querySelectorAll('button,select,a,input,.amount,.entry,.bill-heading,.caption,summary,pre')
        const clipped = Array.from(controls).filter(el => {
          if (!el.getClientRects().length) return false
          const rect = el.getBoundingClientRect()
          return rect.left < 0 || rect.right > root.clientWidth || el.scrollWidth > el.clientWidth + 1
        })
        const heading = document.querySelector('h1').getBoundingClientRect()
        const cart = document.querySelector('.basket summary').getBoundingClientRect()
        return [root.clientWidth,root.scrollWidth <= root.clientWidth,clipped.map(el => el.className),
          heading.bottom <= cart.top || heading.right <= cart.left]
      })
      assert.deepEqual(result,[width,true,[],true],locale + ' at ' + width + ' ' + JSON.stringify(result))
      if (process.env.HTMLX_SHOTS && ['ar-TN','fr-TN'].includes(locale) && [320,545,865,1280].includes(width)) {
        await page.screenshot({path:'responsive-shots/shop-' + locale + '-' + width + '.png'})
      }
    }
  }
  await page.reload()
  assert.equal(await page.$eval('[x-model=locale]', el => el.value), 'fr-TN')
  assert.equal(await get('main','prints').then(items => items[0].qty), 2)
  assert.equal(await get('main','prints').then(items => items[0].price), 24)
})

test('the formatting guide renders the image, calculator and disabled button without extra code', async () => {
  const readme = await readFile('README.md','utf8')
  const [, example] = readme.match(/## Formatting[\s\S]*?```html\r?\n([\s\S]*?)```/)
  await fixture(example)
  await page.$eval('img', image => image.decode())
  assert.deepEqual(await attrs('img','src','alt'), ['prints/sidi.svg','Sidi Bou Saïd'])
  assert.deepEqual(await attrs('a','href'), ['prints/sidi.svg'])
  assert.deepEqual(await text('output'), ['$24.00'])
  await click('button')
  await click('button')
  assert.equal(await get('button','item.qty'), 2)
  assert.deepEqual(await text('output'), ['$48.00'])
  await page.select('select','fr-TN')
  assert.deepEqual(await text('output'), ['48,00\u00a0$US'])
})

test('every full-size poster opens as a scalable standalone image', async () => {
  await page.goto(base + '/catalog.html')
  const links = await page.$$eval('.wall', els => els.map(el => el.href))
  assert.equal(new Set(links).size, 6)
  for (const url of links) {
    const response = await page.goto(url)
    assert.equal(response.status(), 200)
    assert.match(response.headers()['content-type'], /^image\/svg\+xml/)
    assert.equal(await page.evaluate(() => document.documentElement instanceof SVGSVGElement && !document.querySelector('parsererror')), true)
    for (const width of [320,375,545,768,865,1024,1280]) {
      await page.setViewport({width,height:850})
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
    }
  }
})

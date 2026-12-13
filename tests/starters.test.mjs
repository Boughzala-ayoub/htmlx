import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import axe from 'axe-core'
import { base, page, text } from './browser.mjs'

async function open(name) {
  const url = base + '/starters/' + name + '.html'
  assert.equal((await fetch(url)).status, 200)
  const runtime = await fetch(base + '/dist/htmlx.min.js')
  assert.equal(runtime.status, 200)
  assert.equal(await runtime.text(), await readFile('dist/htmlx.min.js', 'utf8'))
  assert.equal((await page.goto(url)).status(), 200)
  if (name === 'live') await page.waitForSelector('main[data-live="live"][data-request="success"]')
}

async function views(name) {
  await page.evaluate(axe.source)
  for (const width of [320, 375, 641, 768, 801, 1024, 1280]) {
    await page.setViewport({ width, height: 820 })
    const result = await page.evaluate(() => {
      const root = document.documentElement
      const clipped = Array.from(document.querySelectorAll('button, input, select, a, li, article')).filter(el => {
        const rect = el.getBoundingClientRect()
        return rect.width && (rect.left < 0 || rect.right > root.clientWidth + 0.5 || el.scrollWidth > el.clientWidth + 1)
      })
      return [root.clientWidth, root.scrollWidth <= root.clientWidth, clipped.map(el => el.outerHTML.slice(0, 90))]
    })
    assert.deepEqual(result, [width, true, []], name + ' at ' + width)
    if (process.env.HTMLX_SHOTS && [320, 641, 801, 1280].includes(width)) {
      await page.screenshot({ path: 'responsive-shots/' + name + '-' + width + '.png', fullPage: true })
    }
    if ([320, 1280].includes(width)) await audit(name + ' at ' + width)
  }
}

async function audit(name) {
  const issues = await page.evaluate(async () => {
    const report = await axe.run(document)
    return report.violations.map(rule => [rule.id, ...rule.nodes.map(n => [n.target, n.failureSummary])])
  })
  assert.deepEqual(issues, [], name)
}

async function tab(selector) {
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(s => document.activeElement.matches(s + ':focus-visible') &&
    getComputedStyle(document.activeElement).outlineStyle !== 'none', selector), true, selector)
}

test('stockroom keyboard entry, validation, search, empty state, counts and persistence', async () => {
  await open('inventory')
  await views('stock')
  await tab('[x-model="draft.name"]')
  await page.keyboard.press('Enter')
  assert.equal(await page.$$eval('li', rows => rows.length), 4)
  await page.keyboard.type('Test product')
  await tab('input[type=number]')
  await page.keyboard.press('ArrowUp')
  await tab('form button')
  await page.keyboard.press('Enter')
  assert.equal((await text('li:last-of-type .low'))[0], 'Low stock')
  await tab('input[type=search]')
  await page.keyboard.type('no such item')
  assert.deepEqual(await text('li'), [])
  await views('stock-empty')
  await page.keyboard.press('Escape')
  await page.keyboard.type('test')
  assert.deepEqual(await text('li strong'), ['Test product'])
  await tab('[x-decrement]')
  await tab('[x-increment]')
  await page.keyboard.press('Space')
  assert.deepEqual(await text('.stepper > [x-text]'), ['3'])
  assert.equal(await page.$eval('.low', node => node.hidden), true)
  await page.reload()
  assert.equal((await text('.stepper > [x-text]')).at(-1), '3')
  await page.focus('li:last-of-type .remove')
  await page.keyboard.press('Enter')
  assert.equal((await text('li')).length, 4)
  assert.equal(await page.evaluate(() => document.activeElement.matches('li:last-of-type:focus-visible')), true)
})

test('basket keyboard control names, totals, limits, persistence and reset', async () => {
  await open('shop')
  await views('basket-empty')
  await tab('a')
  await tab('[x-increment="book.qty"]')
  assert.ok(await page.$('::-p-aria([name="Add one Cobalt"][role="button"])'))
  await page.keyboard.press('Enter')
  assert.deepEqual(await text('#basket b'), ['$12.50'])
  await page.reload()
  assert.deepEqual(await text('#basket b'), ['$12.50'])
  await page.focus('article [x-increment]')
  for (let i = 0; i < 9; i++) await page.keyboard.press('Enter')
  assert.equal(await page.$eval('article [x-increment]', el => el.disabled), true)
  assert.equal(await page.evaluate(() => document.activeElement.matches('article [x-decrement]:focus-visible')), true)
  await views('basket-full')
  await page.focus('#basket button')
  await page.keyboard.press('Space')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'basket')
  await page.reload()
  assert.deepEqual(await text('.stepper > [x-text]'), ['0', '0', '0'])
})

test('live board keyboard order entry, ready state and collection', async () => {
  await open('live')
  const session = await page.createCDPSession()
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewport({ width, height: 820 })
    const { nodes } = await session.send('Accessibility.getFullAXTree')
    const headings = nodes.filter(n => n.role.value === 'heading').map(n => n.name.value)
    assert.deepEqual(headings, ['Order board', 'New order', '4 in queue'])
    assert.equal(nodes.filter(n => n.role.value === 'status').length, 3)
  }
  await session.detach()
  await views('orders')
  await tab('a')
  await tab('input')
  await page.keyboard.type('Test customer')
  await tab('select')
  await page.keyboard.press('ArrowDown')
  await tab('form button')
  await page.keyboard.press('Enter')
  await page.waitForSelector('li:nth-child(5)')
  assert.match((await text('li')).at(-1), /Test customer.*Iced latte/s)
  await page.focus('li:last-of-type [x-patch]')
  await page.keyboard.press('Space')
  await page.waitForSelector('li:last-of-type [x-delete]', { visible: true })
  assert.equal(await page.evaluate(() => document.activeElement.matches('li:last-of-type:focus-visible')), true)
  await tab('li:last-of-type [x-delete]')
  await page.keyboard.press('Enter')
  await page.waitForSelector('li:nth-child(5)', { hidden: true })
  assert.equal(await page.evaluate(() => document.activeElement.matches('li:last-of-type:focus-visible')), true)
})

test('live board announces failed refreshes, empty queues and retry recovery', async () => {
  await open('live')
  let response = 'broken'
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (request.url() === base + '/api/orders' && response) {
      return request.respond({ status: 200, contentType: 'application/json', body: response })
    }
    return request.continue()
  })
  await page.click('[x-reload]')
  await page.waitForSelector('main[data-request=error] [role=alert] [x-error]', { visible: true })
  await views('orders-error')
  response = '[]'
  await page.click('[x-reload]')
  await page.waitForSelector('[x-empty]', { visible: true })
  await views('orders-empty')
  response = null
  await page.click('[x-reload]')
  await page.waitForSelector('main[data-request=success] li')
})

test('shop covers stay visible when a store supplies long titles and descriptions', async () => {
  await open('shop')
  await page.$eval('article', row => {
    HTMLX.set(row, 'book.name', 'Colombia Huila Pink Bourbon')
    HTMLX.set(row, 'book.paper', 'Medium roast with blood orange and panela')
  })
  await views('basket-long')
  await page.setViewport({ width: 320, height: 820 })
  assert.ok(await page.$eval('.cover svg', el => el.getBoundingClientRect().width >= 60))
})

test('live status clears stale errors and keyboard recovery follows changing neighbors', async () => {
  await open('live')
  await page.evaluate(() => {
    const real = window.fetch
    window.fetch = request => request.method === 'PATCH' ? Promise.resolve(new Response('', { status: 500 })) : real(request)
  })
  await page.click('li:nth-child(2) [x-patch]')
  const alert = 'li:nth-child(2) [role=alert] span'
  await page.waitForSelector(alert, { visible: true })
  const change = async (method, path, body) => {
    const result = await fetch(base + '/api/orders' + path, { method, body, headers: { 'X-HTMLX-Request': 'true' } })
    assert.equal(result.status, 204)
  }
  await change('PATCH', '/42')
  await page.waitForSelector('li:nth-child(2) [x-delete]', { visible: true })
  assert.equal(await page.$eval(alert, el => el.getClientRects().length), 0)
  await page.focus('li:nth-child(3) [x-delete]')
  await change('DELETE', '/44')
  await change('POST', '', new URLSearchParams({ customer: 'Aya', drink: 'Espresso' }))
  await page.waitForFunction(() => document.body.innerText.includes('Aya'))
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.activeElement.innerText.includes('Aya') && document.activeElement.matches('li'))
})

test('published demo entry points pass automated accessibility checks with help expanded', async () => {
  for (const name of ['counter.html', 'index.html', 'cart.html', 'catalog.html', 'components.html',
    'coffee.html', 'member.html', 'requests.html', 'trails', 'trails/plan', 'trails/pine-lake', 'trails/page/missing']) {
    assert.equal((await page.goto(base + '/' + name)).status(), 200)
    await page.evaluate(() => { for (const details of document.querySelectorAll('details')) details.open = true })
    await page.evaluate(axe.source)
    for (const width of [320, 1280]) {
      await page.setViewport({ width, height: 820 })
      await audit(name + ' at ' + width)
    }
  }
})

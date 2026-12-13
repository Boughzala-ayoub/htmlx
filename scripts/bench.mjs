import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import puppeteer from 'puppeteer-core'
import { serve } from './serve.mjs'

// Compare built files on one browser, alternating order to reduce warm-up bias.
const files = process.argv.slice(2)
if (!files.length) files.push('dist/htmlx.min.js')
const bundles = await Promise.all(files.map(file => readFile(file)))
const server = serve(0, (_, res, url) => {
  const index = Number(url.searchParams.get('bundle'))
  const script = url.pathname === '/api/bench.js'
  res.writeHead(200, {
    'Content-Type': script ? 'text/javascript' : 'text/html',
    'Content-Security-Policy': "default-src 'self'; img-src data:",
    'Cache-Control': 'no-store',
  })
  res.end(script ? bundles[index] : '<!doctype html><link rel="icon" href="data:,"><script src="/api/bench.js?bundle=' + index + '" defer></script><body></body>')
})

async function measure() {
  const times = {}
  const check = ok => { if (!ok) throw Error('Incorrect benchmark result') }
  async function time(name, run) {
    const start = performance.now()
    run()
    // Include observer delivery and follow-up binding work, exclude network.
    await Promise.resolve()
    await Promise.resolve()
    times[name] = performance.now() - start
  }
  document.body.innerHTML = `
    <div x-state="app" x-value='{"rows":[],"note":0}'>
      <output x-text="app.note"></output>
      <ul><li x-for="row in app.rows" x-key="row.id">
        <b x-text="row.id"></b><span x-text="row.label"></span><input x-model="row.label">
      </li></ul>
    </div>
    <main x-router><template x-route="/page/:id"><h2 x-text="route.params.id"></h2></template></main>`
  await Promise.resolve()
  const scope = document.querySelector('div')
  const rows = Array.from({ length: 1000 }, (_, id) => ({ id, label: 'Row ' + id }))
  await time('mount1000', () => HTMLX.set(scope, 'app.rows', rows))
  const list = document.querySelectorAll('li')
  const middle = list[500]
  check(list.length === rows.length && middle.querySelector('input').value === 'Row 500')
  await time('edit100', () => {
    for (let i = 0; i < 100; i++) HTMLX.set(middle, 'row.label', 'Edit ' + i)
  })
  check(middle.querySelector('span').textContent === 'Edit 99' && HTMLX.get(scope, 'app.rows')[500].label === 'Edit 99')
  await time('unrelated100', () => {
    for (let i = 1; i <= 100; i++) HTMLX.set(scope, 'app.note', i)
  })
  check(document.querySelector('output').textContent === '100')
  const reversed = [...HTMLX.get(scope, 'app.rows')].reverse()
  await time('reverse1000', () => HTMLX.set(scope, 'app.rows', reversed))
  check(document.querySelector('li') === list[999] && document.querySelectorAll('li')[499] === middle)
  await time('navigate20', () => {
    for (let i = 0; i < 20; i++) check(HTMLX.navigate('/page/' + i, { replace: true }))
  })
  check(document.querySelector('h2').textContent === '19')
  await time('clear1000', () => HTMLX.set(scope, 'app.rows', []))
  check(!document.querySelector('li') && HTMLX.get(middle, 'row') === undefined)
  return times
}

let browser
try {
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  browser = await puppeteer.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' })
  console.log(await browser.version(), 'median milliseconds, 5 runs after warm-up')
  const samples = files.map(() => ({}))
  const indices = files.map((_, i) => i)
  for (let run = 0; run <= 5; run++) {
    for (const i of indices) {
      const page = await browser.newPage()
      const issues = []
      page.on('pageerror', error => issues.push(error.message))
      page.on('console', msg => { if (['error','warn'].includes(msg.type())) issues.push(msg.text()) })
      assert.equal((await page.goto(base + '/api/bench?bundle=' + i)).status(), 200)
      const times = await page.evaluate(measure)
      await page.close()
      assert.deepEqual(issues, [])
      if (run) for (const [name, ms] of Object.entries(times)) (samples[i][name] ??= []).push(ms)
    }
    indices.reverse()
  }
  console.table(samples.map((row, i) => ({
    file: files[i], bytes: bundles[i].length, gzip: gzipSync(bundles[i]).length,
    ...Object.fromEntries(Object.entries(row).map(([name, values]) =>
      [name, Number(values.sort((a, b) => a - b)[2].toFixed(1))])),
  })))
} finally {
  await browser?.close()
  server.close()
}

import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { after, afterEach, before, beforeEach } from 'node:test'
import puppeteer from 'puppeteer-core'
import { serve } from '../scripts/serve.mjs'

let browser, server, base, page, errors, warnings
before(async () => {
  if (process.env.HTMLX_SHOTS) await mkdir('responsive-shots', { recursive: true })
  server = serve()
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
  page = await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => {
    if (msg.type() === 'warn') warnings.push(msg.text())
    if (msg.type() === 'error') errors.push(msg.text())
  })
  assert.equal((await page.goto(base + '/counter.html')).status(), 200)
  await page.evaluate(() => localStorage.clear())
})
afterEach(async () => {
  await page.close()
  assert.deepEqual(errors, [])
  assert.deepEqual(warnings, [])
})

const fixture = html => page.evaluate(markup => { document.body.innerHTML = markup }, html)
const click = selector => page.$eval(selector, el => el.click())
const text = selector => page.$$eval(selector, els => els.map(el => el.textContent.trim()))
const get = (selector, key) => page.$eval(selector, (el, name) => HTMLX.get(el, name), key)
const set = (selector, key, value) => page.$eval(selector, (el, name, val) => HTMLX.set(el, name, val), key, value)

export { base, page, warnings, fixture, click, text, get, set }

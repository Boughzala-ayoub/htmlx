import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { unzipSync } from 'fflate'

const work = await mkdtemp(join(tmpdir(), 'HTMLX examples '))
after(() => rm(work, { recursive: true, force: true }))
const create = resolve('scripts/create.mjs')
const check = resolve('dist/check.mjs')

function run(status, ...args) {
  const result = spawnSync(process.execPath, args, { cwd: work, encoding: 'utf8' })
  assert.equal(result.status, status, result.stderr + result.stdout)
  return result
}

test('check all demos, starters and standalone examples without running their code', async () => {
  const pages = (await readdir('.')).filter(name => name.endsWith('.html')).map(name => resolve(name))
  for (const name of ['inventory', 'shop', 'live']) pages.push(resolve('starters/' + name + '.html'))
  assert.deepEqual(JSON.parse(run(0, check, '--page', '--json', ...pages).stdout), [])
  for (const file of ['README.md', 'AI-GUIDE.md', 'GUIDE.md', 'skills/htmlx/SKILL.md']) {
    const markdown = await readFile(file, 'utf8')
    const snippets = [...markdown.matchAll(/```html\r?\n([\s\S]*?)```/g)]
    assert.ok(snippets.length)
    for (const [, source] of snippets) {
      const path = join(work, 'example-' + pages.length + '.html')
      await writeFile(path, source)
      pages.push(path)
    }
  }
  assert.deepEqual(JSON.parse(run(0, check, '--json', ...pages).stdout), [])
})

test('the checker reports real source locations inside templates, ignoring scripts and comments', async () => {
  await writeFile(join(work, 'mistakes.html'), [
    '<script>throw Error(\'<div x-bogus>\')</script><!-- <p x-bogus> -->',
    '<div x-state="rows" x-value="[]">',
    '<template x-for="row in rows" x-key="bad.id">',
    '<span x-text="unknown"></span></template>',
    '<div x-data="{}" hx-get="/test"></div>',
    '<div x-for="oops"></div>',
    '<p x-show="rows && more"></p>',
    '<div x-get="/list" x-as="data" x-target="#list" x-poll="2"></div>',
    '<button x-toggle="rows" x-reset="rows"></button>',
    '<p x-text="rows" x-text="rows"></p>',
    '</div>',
  ].join('\n'))
  const issues = JSON.parse(run(1, check, '--json', 'mistakes.html').stdout)
  assert.deepEqual(issues.map(i => i.line), [3, 4, 5, 5, 6, 7, 8, 8, 9, 10])
  assert.equal(issues[1].column, 7)
  assert.match(issues[1].message, /Unknown state "unknown"/)
  assert.match(issues[2].message, /x-state/)
  assert.match(issues[3].message, /x-get/)
  assert.match(run(1, check, 'mistakes.html').stderr, /mistakes.html:4:7/)
  assert.match(run(2, check).stderr, /Usage/)
  assert.equal(JSON.parse(run(2, check, '--json', 'missing.html').stdout)[0].file, 'missing.html')
})

test('checker handles calculations, stores, aliases and dynamic references', async () => {
  await writeFile(join(work, 'expressions.html'), [
    '<main x-store="books" x-value="[]">',
    '<output x-calc="sum(store.books, price * qty)"></output>',
    '<output x-calc="sum(store.missing, price * qty)"></output>',
    '<output x-calc="max(2,)"></output>',
    '<article x-for="book in store.books">',
    '<a x-link="/books/{book.id}" x-attr="title: book.name"></a>',
    '<button x-get="/info/{typo.id}" x-target="this" x-swap="replace"></button>',
    '<p x-bind="title: absent" x-attr="data-color: nope"></p>',
    '</article></main>',
  ].join('\n'))
  const issues = JSON.parse(run(1, check, '--json', 'expressions.html').stdout)
  assert.deepEqual(issues.map(i => i.line), [3, 4, 7, 7, 8, 8])
  assert.match(issues[0].message, /store.missing/)
  assert.match(issues[1].message, /Invalid x-calc/)
})

test('checker catches agent mistakes in forms, lists, visibility and request bindings', async () => {
  const lines = [
    '<div x-state="data" x-value="{name: 2}"></div>',
    '<div x-state="a" x-value="[1,]"></div>',
    '<input x-state="draft" x-model="draft.name">',
    '<input type="hidden" x-state="name" x-model="name">',
    '<p @click="a" :class="b"></p>',
    '<p x-error></p>',
    '<form x-post="/save"><button x-reload></button></form>',
    '<p x-class="low: ghost.qty <= 2"></p>',
    '<div x-state="a" x-attr="aria-busy: a, onclick: a"></div>',
    '<button x-link="/a"></button>',
    '<a x-state="ready" x-disabled="ready"></a>',
    '<div x-state="a" x-post="/save" x-as="a" x-optimistic></div>',
    '<div x-get="/list" x-sse="/sse/{q}" x-sse-event="error"></div>',
    '<button x-state="n" x-increment="n" x-watch="n"></button>',
    '<button x-state="rows" x-remove="rows"></button>',
    '<template x-route="/a"><template></template></template>',
    '<button x-state="a" x-on="htmlx:pick" x-set="a" x-from="$event."></button>',
    '<div x-state="items" x-value=\'[{"name":"N"}]\'><p x-for="i in items" x-sort="-i.name"></p></div>',
  ]
  await writeFile(join(work, 'forms.html'), lines.join('\n'))
  const issues = JSON.parse(run(1, check, '--json', 'forms.html').stdout)
  assert.deepEqual([...new Set(issues.map(i => i.line))], lines.map((_, i) => i + 1))
})

test('standalone checks distinguish missing scripts and components from intentional fragments', async () => {
  const part = '<article x-use="logo"></article>'
  const tag = '<script defer src="/dist/htmlx.min.js?v=1"></script>'
  const path = join(work, 'fragment.html')
  await writeFile(path, part)
  run(0, check, path)
  assert.equal(JSON.parse(run(1, check, '--json', '--page', path).stdout).length, 2)
  await writeFile(path, tag + tag)
  assert.match(run(1, check, '--page', path).stderr, /only once/)
  await writeFile(path, tag + part + '<template x-component="logo"><p>Logo</p></template>')
  run(0, check, '--page', path)
})

test('standalone skill creates and checks complete apps and refuses to replace user files', async () => {
  const kit = join(work, 'for agents', 'htmlx')
  run(0, create, 'skill', kit)
  const archive = unzipSync(await readFile('dist/htmlx-skill.zip'))
  const files = (await readdir(kit, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
  assert.equal(Object.keys(archive).filter(name => !name.endsWith('/')).length, files.length)
  for (const file of files) {
    const path = join(file.parentPath, file.name)
    const inside = 'htmlx/' + path.slice(kit.length + 1).replaceAll('\\', '/')
    assert.deepEqual(Buffer.from(archive[inside]), await readFile(path))
  }
  assert.match(await readFile(join(kit, 'SKILL.md'), 'utf8'), /^---\s+name: htmlx\s+description: /)
  const runtime = await readFile('dist/htmlx.min.js')
  const license = await readFile('LICENSE')
  const linked = join(work, 'linked kit')
  await symlink(kit, linked, process.platform === 'win32' ? 'junction' : 'dir')
  const generator = join(linked, 'scripts/create.mjs')
  run(0, generator, 'skill', join(work, 'copied', 'htmlx'))
  for (const name of ['inventory', 'shop', 'live']) {
    const dest = join(work, name)
    run(0, generator, name, dest)
    const path = join(dest, 'index.html')
    assert.match(await readFile(path, 'utf8'), /src="htmlx.min.js" defer/)
    assert.deepEqual(await readFile(join(dest, 'htmlx.min.js')), runtime)
    assert.deepEqual(await readFile(join(dest, 'LICENSE-htmlx.txt')), license)
    assert.deepEqual(await readFile(join(dest, 'focus.js')), await readFile('starters/focus.js'))
    assert.deepEqual(JSON.parse(run(0, join(kit, 'dist/check.mjs'), '--json', '--page', path).stdout), [])
    if (name !== 'live') {
      const other = join(work, 'another', name)
      run(0, generator, name, other)
      const key = async folder => (await readFile(join(folder, 'index.html'), 'utf8')).match(/x-persist="([^"]+)"/)[1]
      assert.notEqual(await key(dest), await key(other))
    }
  }
  const saved = join(work, 'existing.html')
  await writeFile(saved, 'keep')
  run(1, create, 'inventory', work)
  assert.equal(await readFile(saved, 'utf8'), 'keep')
  run(1, create, 'unknown', join(work, 'other'))
  run(1, create, 'skill', join(work, 'wrong-name'))

  const browser = await puppeteer.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' })
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: join(work, 'live'), env: { ...process.env, PORT: '0' }, windowsHide: true,
  })
  try {
    const [data] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) })
    const url = String(data).trim()
    const bad = get(url, { path: 'http://[' })
    const [response] = await once(bad, 'response')
    response.resume()
    assert.equal(response.statusCode, 400)
    assert.equal((await fetch(url)).status, 200)
    assert.equal((await fetch(url + '/orders.mjs')).status, 404)
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    for (const name of ['inventory', 'shop']) {
      await page.goto(pathToFileURL(join(work, name, 'index.html')).href)
      await page.click('[x-increment]')
      const before = await page.$eval('.stepper > [x-text]', el => el.textContent)
      assert.equal(before, name === 'inventory' ? '13' : '1')
      await page.reload()
      assert.equal(await page.$eval('.stepper > [x-text]', el => el.textContent), before)
      await page.goto(pathToFileURL(join(work, 'another', name, 'index.html')).href)
      assert.equal(await page.$eval('.stepper > [x-text]', el => el.textContent), name === 'inventory' ? '12' : '0')
      await page.evaluate(() => localStorage.setItem('htmlx:' + document.querySelector('main').getAttribute('x-persist'), 'null'))
      await page.reload()
      await page.waitForSelector('[role=alert] button', { visible: true })
      await page.click('[role=alert] button')
      await page.waitForSelector('.stepper')
    }
    await page.goto(url)
    await page.waitForSelector('main[data-live=live] li')
    const second = await browser.createBrowserContext()
    const other = await second.newPage()
    await other.goto(url)
    await other.waitForSelector('main[data-live=live] li')
    await other.type('input', 'Kai')
    await other.keyboard.press('Enter')
    await other.waitForSelector('li:nth-child(5)')
    await page.bringToFront()
    await page.waitForFunction(() => document.querySelector('li:nth-child(5)')?.textContent.includes('Kai'))
  } finally {
    server.kill()
    await browser.close()
  }
})

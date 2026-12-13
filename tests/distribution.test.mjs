import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const temp = await mkdtemp(join(tmpdir(), 'HTMLX CLI '))
const packageInfo = JSON.parse(await readFile('package.json', 'utf8'))
const installed = join(temp, 'node_modules', packageInfo.name)
const bin = join(installed, packageInfo.bin.htmlx)
after(() => rm(temp, { recursive: true, force: true }))

function run(cwd, command, args) {
  // npm run exports the parent project's script allowlist. npm 11 rejects
  // that setting in a nested install. Our offline install ignores scripts.
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'npm_config_allow_scripts') delete env[key]
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 60000 })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr + result.stdout)
  return result.stdout
}

function npm(cwd, ...args) {
  const path = process.env.npm_execpath ?? (process.platform === 'win32'
    ? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js') : undefined)
  return path ? run(cwd, process.execPath, [path, ...args]) : run(cwd, 'npm', args)
}

// Test what users install. Release verification can pass the exact archive
// that will be uploaded instead of packing again.
before(async () => {
  const archive = process.env.HTMLX_TARBALL ? resolve(process.env.HTMLX_TARBALL) :
    join(temp, JSON.parse(npm(process.cwd(), 'pack', '--offline', '--json', '--ignore-scripts', '--pack-destination', temp))[0].filename)
  await writeFile(join(temp, 'package.json'), '{"private":true,"type":"module"}')
  npm(temp, 'install', '--offline', '--ignore-scripts', '--package-lock', '--no-audit', '--no-fund', archive)
})

test('the installed CLI works offline with no additional packages', async () => {
  const { packages } = JSON.parse(await readFile(join(temp, 'package-lock.json'), 'utf8'))
  assert.deepEqual(Object.keys(packages), ['', 'node_modules/' + packageInfo.name])
  assert.equal(npm(temp, 'exec', '--offline', '--no', '--', 'htmlx', '--version').trim(), packageInfo.version)
  assert.match(npm(temp, 'exec', '--offline', '--no', '--', 'htmlx', '--help'), /htmlx mcp/)
  for (const file of ['README.md', 'GUIDE.md', 'AI-GUIDE.md', 'llms.txt', 'index.d.ts', 'dist/htmlx.js', 'dist/mcp-sdk.mjs']) {
    assert.deepEqual(await readFile(join(installed, file)), await readFile(file), file)
  }
})

test('server imports leave Node untouched and browser bundles include just the runtime', async () => {
  run(temp, process.execPath, ['--input-type=module', '-e',
    'import "htmlx-kit"; if ("HTMLX" in globalThis) throw Error("server side effect")'])
  run(temp, process.execPath, ['--input-type=commonjs', '-e', 'require("htmlx-kit")'])
  const bundle = await build({
    stdin: { contents: 'import "htmlx-kit"', resolveDir: temp }, platform: 'browser',
    bundle: true, write: false, metafile: true,
  })
  const files = Object.keys(bundle.metafile.inputs).filter(path => path !== '<stdin>')
  assert.equal(files.length, 1)
  assert.match(files[0], /htmlx-kit\/dist\/htmlx\.min\.js$/)
  assert.match(bundle.outputFiles[0].text, /window\.HTMLX/)
  // Some edge renderers select the browser export but have no document.
  const worker = { window: {} }
  runInNewContext(bundle.outputFiles[0].text, worker)
  assert.equal(worker.window.HTMLX, undefined)
})

test('TypeScript checks the guide example, optional reads, writes and navigation', async () => {
  const guide = await readFile(join(installed, 'GUIDE.md'), 'utf8')
  const example = guide.match(/```ts\r?\n([\s\S]*?)```/)[1]
  await writeFile(join(temp, 'example.ts'), example + `
    const api: typeof HTMLX = window.HTMLX
    HTMLX.get(document.body, 'count')
    api.start()
    api.stop()
    const ok: boolean = api.navigate('/shop', { replace: true })
    api.set(document.body, 'cart', [{qty: 1, saved: true}])
    // @ts-expect-error Missing state can return undefined.
    const value: HTMLXValue = api.get(document.body, 'cart')
    // @ts-expect-error Functions are not JSON values.
    api.set(document.body, 'cart', () => {})
    // @ts-expect-error The state lookup needs an element.
    api.get('body', 'cart')
  `)
  const tsc = resolve('node_modules/typescript/bin/tsc')
  run(temp, process.execPath, [tsc, '--strict', '--noEmit', '--module', 'nodenext', '--target', 'es2022', 'example.ts'])
  await writeFile(join(temp, 'server.ts'), 'import "htmlx-kit"')
  run(temp, process.execPath, [tsc, '--strict', '--noEmit', '--module', 'nodenext', '--lib', 'es2022', 'server.ts'])
})

function cli(status, ...args) {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd: temp, encoding: 'utf8', timeout: 10000 })
  assert.equal(result.status, status, result.stderr + result.stdout)
  return result
}

async function connect(t, ...args) {
  const client = new Client({ name: 'htmlx-test-client', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath, args: [bin, 'mcp', ...args], cwd: temp,
  })
  t.after(() => client.close())
  await client.connect(transport)
  assert.deepEqual(client.getServerVersion(), { name: 'htmlx', version: packageInfo.version })
  return { client, call: (name, input) => client.callTool({ name, arguments: input }) }
}

test('CLI version, usage, starter export, exit codes and source locations', async () => {
  assert.equal(cli(0, '--version').stdout.trim(), packageInfo.version)
  assert.match(cli(0, '--help').stdout, /htmlx mcp/)
  cli(2, 'other')
  assert.match(cli(2, 'check').stderr, /Usage: htmlx check /)
  assert.match(cli(1, 'create').stderr, /Usage: htmlx create /)
  cli(1, 'mcp', '--root')
  cli(1, 'mcp', '--root', 'missing')
  cli(1, 'mcp', '--root', bin)
  cli(0, 'create', 'shop', 'my shop')
  assert.match(cli(1, 'create', 'shop', 'my shop').stderr, /already exists/)
  assert.deepEqual(JSON.parse(cli(0, 'check', '--page', '--json', 'my shop/index.html').stdout), [])
  cli(2, 'check', 'missing.html')
  cli(0, 'create', 'skill', 'agent/htmlx')
  assert.match(await readFile(join(temp, 'agent/htmlx/SKILL.md'), 'utf8'), /name: htmlx/)
})

test('MCP defaults to read-only documentation, examples and static analysis', async t => {
  const { client, call } = await connect(t)
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['htmlx_check', 'htmlx_docs', 'htmlx_starter'])
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint))
  const { resources } = await client.listResources()
  assert.equal(resources.length, 4)
  for (const [name, path] of [['docs/ai', 'AI-GUIDE.md'], ['docs/reference', 'GUIDE.md'],
    ['runtime/htmlx.min.js', 'dist/htmlx.min.js'], ['runtime/license', 'LICENSE']]) {
    const uri = 'htmlx://' + name
    const result = await client.readResource({ uri })
    assert.equal(result.contents[0].text, await readFile(path, 'utf8'))
  }
  assert.match((await call('htmlx_docs', {})).content[0].text, /Live updates/)
  assert.match((await call('htmlx_docs', { query: 'x-model' })).content[0].text, /x-model/)
  assert.match((await call('htmlx_docs', { query: 'no-such-directive' })).content[0].text, /No matching[\s\S]*Live updates/)
  const invalid = await call('htmlx_check', { html: '<script>throw Error()</script>\n<div x-typo="qty"></div>' })
  assert.equal(invalid.structuredContent.ok, false)
  assert.equal(invalid.structuredContent.issues[0].line, 2)
  assert.equal(invalid.structuredContent.issues[0].column, 6)
  assert.equal((await call('htmlx_check', { html: '<p>hello</p>', page: true })).structuredContent.ok, false)
  assert.equal((await call('htmlx_check', { html: '<p>hello</p>', path: bin })).isError, true)
  const limit = await call('htmlx_check', { html: '<p x-bogus></p>'.repeat(105) })
  assert.equal(limit.structuredContent.total, 105)
  assert.equal(limit.structuredContent.issues.length, 100)
  for (const starter of ['inventory', 'shop', 'live']) {
    const page = (await call('htmlx_starter', { starter })).structuredContent
    assert.equal(page.file, 'index.html')
    assert.equal((await call('htmlx_check', { html: page.text, page: true })).structuredContent.ok, true)
    for (const file of page.files) {
      const result = await call('htmlx_starter', { starter, file })
      assert.equal(result.structuredContent.file, file)
      assert.ok(result.structuredContent.text.length)
    }
  }
  assert.equal((await call('htmlx_starter', { starter: 'shop', file: '../package.json' })).isError, true)
})

test('MCP ranks definitions above examples and finds multi-word topics', async t => {
  const { call } = await connect(t)
  for (const [query, heading] of [
    ['x-get', 'Requests / Send a request'], ['fetch JSON', 'Requests'], ['fetch', 'Requests'],
    ['localStorage', 'Persistent state'], ['filter list', 'Lists / Search, filter and sort'],
    ['x-for item', 'Lists'], ['x-model two-way', 'State and form controls'],
    ['How do I use x-poll?', 'Live updates'], ['x-reset', 'Actions'],
    ['HTMLX lists', 'Lists'], ['window.HTMLX', 'Browser integration'],
    ['HTMLX.get', 'Browser integration'], ['HTMLX.set', 'Browser integration'],
    ['emit', 'Components / Send data back to the page'], ['router', 'Routing and shared state / Match a URL'],
    ['PATCH', 'Requests / Send a request'],
  ]) {
    const result = await call('htmlx_docs', { query })
    assert.equal(result.content[0].text.split('\n')[0], '## ' + heading, query)
  }
})

test('deep markup preserves diagnostics and state scopes through MCP and the CLI', async t => {
  const html = '<main x-state="a">' + '<div>'.repeat(12000) + '\n<b x-text="a"></b><i x-text="missing"></i>'
  const { call } = await connect(t)
  const { structuredContent: result } = await call('htmlx_check', { html })
  assert.equal(result.total, 1)
  assert.equal(result.issues[0].line, 2)
  assert.match(result.issues[0].message, /missing/)
  await writeFile(join(temp, 'nested.html'), html)
  const [issue] = JSON.parse(cli(1, 'check', '--json', 'nested.html').stdout)
  assert.equal(issue.message, result.issues[0].message)
  const states = Array.from({ length: 20000 }, (_, i) => '<div x-state="s' + i + '">').join('')
  const deep = await call('htmlx_check', { html: states + '<b x-text="s0"></b><i x-text="s19999"></i>' })
  assert.equal(deep.structuredContent.ok, true)
})

test('the checker restores shadowed defaults, aliases and request outputs between siblings', async t => {
  const { call } = await connect(t)
  const html = `<div x-state="data" x-value='{"name":"Pen"}'>
    <div x-state="data" x-value="0"><input x-model="data.name"></div>
    <input x-model="data.name">
    <div x-get="/list" x-as="rows">
      <div x-for="entry in rows">
        <button x-state="entry" x-remove="entry"></button>
        <button x-remove="entry"></button>
      </div>
      <span x-text="entry"></span>
    </div>
    <span x-text="rows"></span>
    <span x-if="visible" x-state="visible"></span>
  </div>`
  const result = (await call('htmlx_check', { html })).structuredContent
  assert.deepEqual(result.issues.map(i => i.line), [2, 6, 9, 11, 12])
})

test('MCP writes only fresh projects under an explicitly selected workspace', async t => {
  const root = join(temp, 'permitted directory')
  await mkdir(root)
  const { client, call } = await connect(t, '--root', root)
  const tools = (await client.listTools()).tools
  assert.equal(tools.find(tool => tool.name === 'htmlx_create').annotations.readOnlyHint, false)
  const create = name => call('htmlx_create', { starter: 'live', name })
  for (const name of ['..', '../app', 'nested/app', 'C:\\app', 'a:b', '/tmp', 'nul', 'con.txt']) {
    assert.equal((await create(name)).isError, true, name)
  }
  assert.equal((await call('htmlx_create', { starter: 'invalid', name: 'shop' })).isError, true)
  assert.deepEqual(await readdir(root), [])
  const elsewhere = await mkdir(join(temp, 'elsewhere'), { recursive: true })
  await symlink(elsewhere, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal((await create('linked')).isError, true)
  assert.deepEqual(await readdir(elsewhere), [])
  const { directory, files } = (await create('orders')).structuredContent
  assert.equal(directory, join(root, 'orders'))
  assert.deepEqual(files.sort(), (await readdir(directory)).sort())
  assert.ok(files.includes('server.mjs'))
  assert.equal((await create('orders')).isError, true)
  assert.deepEqual(JSON.parse(cli(0, 'check', '--json', '--page', join(directory, 'index.html')).stdout), [])
})

test('the README and agent index point to the published package and pinned browser runtime', async () => {
  const bytes = await readFile(join(installed, 'dist/htmlx.min.js'))
  const digest = createHash('sha384').update(bytes).digest('base64')
  const readme = await readFile(join(installed, 'README.md'), 'utf8')
  const index = await readFile(join(installed, 'llms.txt'), 'utf8')
  const cdn = 'https://cdn.jsdelivr.net/gh/Boughzala-ayoub/htmlx@v' + packageInfo.version + '/dist/htmlx.min.js'
  for (const doc of [readme, index]) {
    assert.ok(doc.includes(cdn))
    assert.ok(doc.includes('npm install ' + packageInfo.name))
    assert.ok(doc.includes('npx --no -- htmlx create'))
    assert.doesNotMatch(doc, /npx --no htmlx/)
    for (const [, version] of doc.matchAll(/\bHTMLX v?(\d+\.\d+\.\d+)\b/g)) assert.equal(version, packageInfo.version)
  }
  assert.ok(readme.includes('integrity="sha384-' + digest + '"'))
  assert.ok(readme.includes('/releases/download/v' + packageInfo.version + '/' + packageInfo.name + '-' + packageInfo.version + '.tgz'))
})

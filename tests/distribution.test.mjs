import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const temp = await mkdtemp(join(tmpdir(), 'HTMLX CLI '))
const packageInfo = JSON.parse(await readFile('package.json', 'utf8'))
const bin = resolve(packageInfo.bin.htmlx)
after(() => rm(temp, { recursive: true, force: true }))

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
  assert.match((await call('htmlx_docs', { query: 'no-such-directive' })).content[0].text, /No matching/)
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
  const bytes = await readFile('dist/htmlx.min.js')
  const digest = createHash('sha384').update(bytes).digest('base64')
  const readme = await readFile('README.md', 'utf8')
  const index = await readFile('llms.txt', 'utf8')
  const cdn = 'https://cdn.jsdelivr.net/gh/Boughzala-ayoub/htmlx@v' + packageInfo.version + '/dist/htmlx.min.js'
  for (const doc of [readme, index]) {
    assert.ok(doc.includes(cdn))
    assert.ok(doc.includes('npm install ' + packageInfo.name))
    for (const [, version] of doc.matchAll(/\bHTMLX v?(\d+\.\d+\.\d+)\b/g)) assert.equal(version, packageInfo.version)
  }
  assert.ok(readme.includes('integrity="sha384-' + digest + '"'))
  assert.ok(readme.includes('/releases/download/v' + packageInfo.version + '/' + packageInfo.name + '-' + packageInfo.version + '.tgz'))
})

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const names = ['inventory', 'shop', 'live']
export async function skillFiles() {
  const files = new Map()
  for (const path of ['LICENSE', 'AI-GUIDE.md', 'GUIDE.md', 'dist/check.mjs', 'dist/htmlx.min.js', 'scripts/create.mjs',
    'scripts/orders.mjs', 'scripts/serve-live.mjs', 'starters/studio.css', 'starters/focus.js',
    ...names.map(n => 'starters/' + n + '.html')]) {
    files.set(path, await readFile(join(root, path)))
  }
  const skill = existsSync(join(root, 'SKILL.md')) ? 'SKILL.md' : 'skills/htmlx/SKILL.md'
  files.set('SKILL.md', await readFile(join(root, skill)))
  return files
}

async function create() {
  const [mode, target, ...extra] = process.argv.slice(2)
  const packing = mode === 'skill'
  if (!target || extra.length || (!packing && !names.includes(mode))) {
    throw Error('Usage: node scripts/create.mjs inventory|shop|live|skill NEW_DIRECTORY')
  }
  const out = resolve(target)
  if (packing && basename(out) !== 'htmlx') throw Error('Use a skill folder named htmlx, for example ./skills/htmlx')
  // Read everything first, then claim a fresh directory. Never replace a user file.
  const files = packing ? await skillFiles() : new Map()
  async function include(path, output = path) {
    files.set(output, await readFile(join(root, path)))
  }
  if (!packing) {
    await include('LICENSE', 'LICENSE-htmlx.txt')
    const page = await readFile(join(root, 'starters', mode + '.html'), 'utf8')
    // Two independent exports may share the same file:// storage area.
    files.set('index.html', page.replace('../dist/htmlx.min.js', 'htmlx.min.js')
      .replace(/x-persist="([^"]+)"/g, (_, key) => 'x-persist="' + key + '-' + randomUUID() + '"'))
    await include('starters/studio.css', 'studio.css')
    await include('starters/focus.js', 'focus.js')
    await include('dist/htmlx.min.js', 'htmlx.min.js')
    if (mode === 'live') {
      await include('scripts/serve-live.mjs', 'server.mjs')
      await include('scripts/orders.mjs', 'orders.mjs')
    }
  }
  await mkdir(dirname(out), { recursive: true })
  await mkdir(out)
  for (const [name, data] of files) {
    const path = join(out, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data, { flag: 'wx' })
  }
  console.log(packing ? 'Skill ready at ' + out : mode === 'live'
    ? 'In ' + out + ', run node server.mjs and open the printed address.'
    : 'Open ' + join(out, 'index.html'))
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  create().catch(error => {
    console.error(error.code === 'EEXIST' ? 'Choose a new directory. Destination already exists.' : error.message)
    process.exitCode = 1
  })
}

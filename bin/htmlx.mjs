#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { createCLI } from '../scripts/create.mjs'

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const usage = `HTMLX ${version}

  htmlx create inventory|shop|live|skill NEW_DIRECTORY
  htmlx check [--page] [--json] FILE.html [MORE.html ...]
  htmlx mcp [--root EXISTING_DIRECTORY]
  htmlx --version

The MCP server uses stdio. Only --root enables project creation.`

const [command, ...args] = process.argv.slice(2)
try {
  if (!command || command === '--help' || command === '-h' || args.includes('--help')) {
    console.log(usage)
  } else if (command === '--version' || command === '-v') {
    console.log(version)
  } else if (command === 'create') {
    await createCLI(args, 'htmlx create')
  } else if (command === 'check') {
    const { checkCLI } = await import('../dist/check.mjs')
    process.exitCode = await checkCLI(args, 'htmlx check')
  } else if (command === 'mcp') {
    if (args.length && (args.length !== 2 || args[0] !== '--root' || !args[1])) {
      throw Error('Usage: htmlx mcp [--root EXISTING_DIRECTORY]')
    }
    const { start } = await import('../scripts/mcp.mjs')
    await start(version, args[1])
  } else {
    console.error(usage)
    process.exitCode = 2
  }
} catch (error) {
  console.error('HTMLX: ' + error.message)
  process.exitCode = 1
}

import { readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { check } from '../dist/check.mjs'
import { createProject, names, starterFiles } from './create.mjs'

const readOnly = { readOnlyHint: true, openWorldHint: false }
const starter = z.enum(names)
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8')
const text = value => ({ content: [{ type: 'text', text: value }] })
const data = value => ({ ...text(JSON.stringify(value)), structuredContent: value })
const failure = message => ({ ...text(message), isError: true })

// Search the shipped guide, including its examples. Prefer a heading match over a
// passing mention. Split on headings, keeping each code example with its section.
function documentation(guide) {
  const sections = guide.split(/^## /m).slice(1).flatMap(chapter => {
    const [intro, ...parts] = chapter.split(/^### /m)
    const title = intro.split('\n')[0].trim()
    return [intro, ...parts].map((part, index) => ({
      heading: (index ? title + ' / ' : '') + part.split('\n')[0].trim(),
      body: part.slice(part.indexOf('\n') + 1).trim(),
    }))
  }).filter(section => section.body)
  return query => {
    const term = query?.trim().toLowerCase()
    if (!term) return text(sections.map(s => s.heading).join('\n'))
    const matches = sections.map(section => {
      const heading = section.heading.toLowerCase()
      const body = section.body.toLowerCase()
      const score = heading === term ? 4 : heading.includes(term) ? 3 :
        body.includes('`' + term) ? 2 : body.includes(term) ? 1 : 0
      return { ...section, score }
    }).filter(item => item.score).sort((a, b) => b.score - a.score)
    if (!matches.length) return text('No matching section. Omit query for a list of topics.')
    return text(matches.slice(0, 3).map(item => '## ' + item.heading + '\n\n' + item.body).join('\n\n'))
  }
}

export async function start(version, directory) {
  const root = directory ? await realpath(directory) : undefined
  if (root && !(await stat(root)).isDirectory()) throw Error('--root must be an existing directory.')
  const server = new McpServer({ name: 'htmlx', version }, {
    instructions: 'Use htmlx_docs to look up HTMLX syntax. Check generated markup with htmlx_check, then test it in a browser.',
  })
  for (const [name, uri, path, mimeType] of [
    ['AI guide', 'htmlx://docs/ai', 'AI-GUIDE.md', 'text/markdown'],
    ['Developer guide', 'htmlx://docs/reference', 'GUIDE.md', 'text/markdown'],
    ['Browser runtime', 'htmlx://runtime/htmlx.min.js', 'dist/htmlx.min.js', 'text/javascript'],
    ['MIT license', 'htmlx://runtime/license', 'LICENSE', 'text/plain'],
  ]) {
    server.registerResource(name, uri, { mimeType }, async () => ({
      contents: [{ uri, mimeType, text: await read(path) }],
    }))
  }

  const lookup = documentation(await read('GUIDE.md'))
  server.registerTool('htmlx_docs', {
    description: 'Find HTMLX syntax and examples by directive or topic, such as x-model or lists. Omit query to list topics.',
    inputSchema: z.strictObject({ query: z.string().max(120).optional() }),
    annotations: readOnly,
  }, ({ query }) => lookup(query))

  server.registerTool('htmlx_check', {
    description: 'Check supplied HTML without executing it or fetching URLs. Use page for complete standalone pages. Returns up to 100 diagnostics with line and column.',
    inputSchema: z.strictObject({ html: z.string().min(1).max(1_000_000), page: z.boolean().default(false) }),
    outputSchema: {
      ok: z.boolean(), total: z.number(),
      issues: z.array(z.object({ file: z.string(), line: z.number(), column: z.number(), message: z.string() })),
    },
    annotations: readOnly,
  }, ({ html, page }) => {
    const issues = check('input.html', html, page)
    return data({ ok: !issues.length, total: issues.length, issues: issues.slice(0, 100) })
  })

  server.registerTool('htmlx_starter', {
    description: 'Read one bundled starter file, default index.html. Returns the file list and text. Call again for CSS, focus helper, runtime, license or live server files. No disk writes.',
    inputSchema: z.strictObject({ starter, file: z.string().max(64).default('index.html') }),
    annotations: readOnly,
  }, async ({ starter, file }) => {
    const files = await starterFiles(starter)
    if (!files.has(file)) return failure('Available files: ' + [...files.keys()].join(', '))
    return data({ starter, file, files: [...files.keys()], text: files.get(file).toString() })
  })

  if (root) {
    server.registerTool('htmlx_create', {
      description: 'Create a new HTMLX project inside the configured workspace. Supply a new directory name, without path separators. Existing directories are refused.',
      inputSchema: z.strictObject({
        starter,
        name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/).describe('Example: tea-shop'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async ({ starter, name }) => {
      if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(name)) return failure('Choose a portable directory name.')
      if (await realpath(root) !== root) return failure('The workspace changed. Restart the server.')
      return data(await createProject(starter, join(root, name)))
    })
  }
  await server.connect(new StdioServerTransport())
}

import { readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { McpServer, StdioServerTransport, z } from '../dist/mcp-sdk.mjs'
import { check } from '../dist/check.mjs'
import { createProject, names, starterFiles } from './create.mjs'

const readOnly = { readOnlyHint: true, openWorldHint: false }
const starter = z.enum(names)
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8')
const text = value => ({ content: [{ type: 'text', text: value }] })
const data = value => ({ ...text(JSON.stringify(value)), structuredContent: value })
const failure = message => ({ ...text(message), isError: true })

// Guide sections often demonstrate directives defined elsewhere. Give the
// section that teaches a directive priority over incidental uses in examples.
const topics = new Map([
  ['State and form controls', 'x-state x-value x-text x-model two-way binding input'],
  ['Conditions', 'x-show x-if x-when visibility'],
  ['Lists', 'x-for x-key loop repeat rows'],
  ['Search, filter and sort', 'x-filter x-query x-where x-sort x-count search filtering sorting'],
  ['Actions', 'x-on x-increment x-decrement x-toggle x-set x-to x-from x-append x-reset-after x-remove x-reset click'],
  ['Calculations', 'x-calc x-precision computed sum'],
  ['Formatting', 'x-format x-locale x-currency date money'],
  ['HTML attributes', 'x-attr x-src x-href x-disabled x-required x-readonly'],
  ['Conditional classes', 'x-class css'],
  ['Persistent state', 'x-persist localstorage sessionstorage storage persist'],
  ['Form validation', 'x-validate'],
  ['Components', 'x-component x-use'],
  ['Pass data into a component', 'x-props x-bind props'],
  ['Send data back to the page', 'x-emit events'],
  ['Requests', 'http fetch json api'],
  ['Send a request', 'x-get x-post x-put x-patch x-delete x-body'],
  ['Choose where the response goes', 'x-as x-target x-swap x-pick'],
  ['Show progress and handle failure', 'x-loading x-error x-empty x-success x-delay x-timeout x-reload x-cancel'],
  ['Live updates', 'x-sse x-sse-event x-poll polling eventsource'],
  ['Watch state changes', 'x-watch'],
  ['Optimistic saves', 'x-optimistic rollback'],
  ['Match a URL', 'x-route x-router x-title'],
  ['Navigate without a reload', 'x-link x-replace'],
  ['Share state between views', 'x-store'],
  ['Browser integration', 'typescript window api navigate start stop'],
])

function words(value) {
  return new Set(value.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g))
}

function documentation(guide) {
  const sections = guide.split(/^## /m).slice(1).flatMap(chapter => {
    const [intro, ...parts] = chapter.split(/^### /m)
    const title = intro.split('\n')[0].trim()
    return [intro, ...parts].map((part, index) => {
      const name = part.split('\n')[0].trim()
      const heading = (index ? title + ' / ' : '') + name
      const body = part.slice(part.indexOf('\n') + 1).trim()
      return { heading, body, title: words(heading), keywords: words(topics.get(name) ?? ''), content: words(body) }
    })
  }).filter(section => section.body)
  const list = sections.map(s => s.heading).join('\n')
  const skip = words('htmlx a an the how do i can to and or for with using use in of on this is my')
  return query => {
    const term = query?.trim().toLowerCase().replace(/\bhtmlx[. ](?:get|set|navigate|start|stop|api)\b/g, 'browser api')
    if (!term) return text(list)
    const terms = [...words(term)].filter(word => !skip.has(word))
    const matches = sections.map(section => {
      let score = section.heading.toLowerCase() === term ? 100 : 0
      for (const word of terms) {
        if (section.keywords.has(word)) score += word.startsWith('x-') ? 40 : 12
        else if (section.keywords.has('x-' + word)) score += 10
        if (section.title.has(word) || section.title.has(word + 's')) score += 8
        if (section.content.has(word)) score++
      }
      return { ...section, score }
    }).filter(item => item.score).sort((a, b) => b.score - a.score)
    if (!matches.length) return text('No matching section. Available topics\n\n' + list)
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
    description: 'Find HTMLX syntax and examples by directive or keywords, such as x-model, filter list or fetch JSON. Omit query to list topics.',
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

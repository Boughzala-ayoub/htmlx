import { createServer } from 'node:http'
import { existsSync, realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createQueueApi } from './queue.mjs'
import { trailApi } from './trails.mjs'
import { memberApi } from './member.mjs'
import { createOrdersApi } from './orders.mjs'

const types = new Map([
  ['/starters/inventory.html', 'text/html'],
  ['/starters/shop.html', 'text/html'],
  ['/starters/live.html', 'text/html'],
  ['/starters/studio.css', 'text/css'],
  ['/starters/focus.js', 'text/javascript'],
  ['/index.html', 'text/html'],
  ['/coffee.html', 'text/html'],
  ['/coffee.css', 'text/css'],
  ['/member.html', 'text/html'],
  ['/member.css', 'text/css'],
  ['/catalog.html', 'text/html'],
  ['/catalog.css', 'text/css'],
  ['/prints/sidi.svg', 'image/svg+xml'],
  ['/prints/fuji.svg', 'image/svg+xml'],
  ['/prints/tram.svg', 'image/svg+xml'],
  ['/prints/amalfi.svg', 'image/svg+xml'],
  ['/prints/alps.svg', 'image/svg+xml'],
  ['/prints/arch.svg', 'image/svg+xml'],
  ['/cart.html', 'text/html'],
  ['/cart.css', 'text/css'],
  ['/counter.html', 'text/html'],
  ['/components.html', 'text/html'],
  ['/components.css', 'text/css'],
  ['/trails.html', 'text/html'],
  ['/trails.css', 'text/css'],
  ['/requests.html', 'text/html'],
  ['/requests.css', 'text/css'],
  ['/demo.css', 'text/css'],
  ['/packing.css', 'text/css'],
  ['/dist/htmlx.js', 'text/javascript'],
  ['/dist/htmlx.min.js', 'text/javascript'],
])

export function serve(port = 0, api = createQueueApi()) {
  const ordersApi = createOrdersApi()
  const server = createServer(async (request, response) => {
    let url
    try { url = new URL(request.url, 'http://127.0.0.1') }
    catch { return response.writeHead(400).end() }
    // Standalone SVG documents trigger a browser favicon request.
    if (url.pathname === '/favicon.ico') return response.writeHead(204).end()
    if (/^\/api\/orders(?:\/|$)/.test(url.pathname)) return ordersApi(request, response, url)
    if (url.pathname === '/api/handle' || url.pathname === '/api/member') return memberApi(request, response, url)
    if (/^\/api\/trails(?:\/|$)/.test(url.pathname)) return trailApi(request, response, url)
    if (url.pathname.startsWith('/api/')) return api(request, response, url)
    // Serve the same application shell for direct links and browser refreshes.
    const path = /^\/trails(?:\/|$)/.test(url.pathname) ? '/trails.html'
      : url.pathname === '/' ? '/index.html' : url.pathname
    const type = types.get(path)
    if (!type) return response.writeHead(404).end()
    try {
      const file = await readFile(new URL('..' + path, import.meta.url))
      response.writeHead(200, {
        'Content-Type': type + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data:",
      }).end(file)
    } catch {
      response.writeHead(500).end('Run npm run build and try again.')
    }
  })
  return server.listen(port, '127.0.0.1')
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const server = serve(Number(process.env.PORT ?? 4173))
  server.once('listening', () => console.log('HTMLX at http://127.0.0.1:' + server.address().port))
}

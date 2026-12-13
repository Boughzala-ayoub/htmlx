// Copied beside index.html in the live starter. Demo data resets on restart.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createOrdersApi } from './orders.mjs'

const orders = createOrdersApi()
const files = new Map([
  ['/index.html', 'text/html'],
  ['/studio.css', 'text/css'],
  ['/focus.js', 'text/javascript'],
  ['/htmlx.min.js', 'text/javascript'],
])
const server = createServer(async (request, response) => {
  let url
  try { url = new URL(request.url, 'http://127.0.0.1') }
  catch { return response.writeHead(400).end() }
  if (url.pathname === '/favicon.ico') return response.writeHead(204).end()
  if (url.pathname.startsWith('/api/orders')) return orders(request, response, url)
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  const type = files.get(path)
  if (!type) return response.writeHead(404).end()
  try {
    const body = await readFile(new URL('.' + path, import.meta.url))
    response.writeHead(200, {
      'Content-Type': type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:",
    }).end(body)
  } catch {
    response.writeHead(500).end('Missing starter file.')
  }
})
server.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () => {
  console.log('http://127.0.0.1:' + server.address().port)
})

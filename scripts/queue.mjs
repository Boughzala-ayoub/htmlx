import { setTimeout as pause } from 'node:timers/promises'

// Fictional demo data. HTML below contains only these fixed strings and IDs
// issued by this server. Search text and submitted titles never enter markup.
const tracks = [
  { id: 1, title: 'Night Bus', artist: 'Echo Park', time: '3:41', color: 'blue' },
  { id: 2, title: 'Orange Grove', artist: 'June Atlas', time: '2:56', color: 'orange' },
  { id: 3, title: 'Low Tide', artist: 'Lina Blue', time: '4:08', color: 'mint' },
  { id: 4, title: 'Violet Hour', artist: 'Echo Park', time: '3:22', color: 'violet' },
]

function renderQueue(queue) {
  if (!queue.length) return '<p class="empty">Your queue is empty. Add a track from the catalog.</p>'
  return '<ol>' + queue.map(({ id, track }) => `
    <li>
      <div class="info"><strong>${track.title}</strong><span>${track.artist}</span></div>
      <span class="time">${track.time}</span>
      <button type="button" x-delete="/api/queue/${id}" x-target="#queue"
              aria-label="Remove ${track.title}" title="Remove track">×</button>
    </li>`).join('') + '</ol>'
}

export function createQueueApi() {
  const queue = []
  let next = 1
  return async (req, res, url) => {
    const send = (code, body, type = 'text/plain') => {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(body)
    }
    if (req.method === 'GET' && url.pathname === '/api/tracks') {
      // Give the loading indicator time to appear on localhost.
      await pause(220)
      if (url.searchParams.has('fail')) return send(503, 'Demo service unavailable')
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const results = tracks.filter(t => (t.title + ' ' + t.artist).toLowerCase().includes(q))
      return send(200, JSON.stringify({ results }), 'application/json')
    }
    if (req.method !== 'GET' && req.headers['x-htmlx-request'] !== 'true') return send(403, 'Forbidden')
    if (req.method === 'POST' && url.pathname === '/api/queue') {
      let body = ''
      try {
        for await (const chunk of req) {
          body += chunk
          if (body.length > 4096) return send(413, 'Body too large')
        }
        const { id } = JSON.parse(body)
        const track = tracks.find(t => t.id === id)
        if (!track) return send(422, 'Choose a catalog track')
        queue.push({ id: next++, track })
      } catch {
        return send(400, 'Expected a track ID in JSON')
      }
    } else if (req.method === 'DELETE' && url.pathname === '/api/queue') {
      queue.length = 0
    } else if (req.method === 'DELETE' && /^\/api\/queue\/\d+$/.test(url.pathname)) {
      const index = queue.findIndex(row => row.id === Number(url.pathname.split('/').pop()))
      if (index >= 0) queue.splice(index, 1)
    } else if (req.method !== 'GET' || url.pathname !== '/api/queue') {
      return send(404, 'Unknown demo route')
    }
    send(200, renderQueue(queue), 'text/html')
  }
}

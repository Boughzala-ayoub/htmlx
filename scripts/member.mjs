import { setTimeout as pause } from 'node:timers/promises'

function check(raw) {
  const handle = typeof raw === 'string' ? raw.toLowerCase() : ''
  if (!/^[a-z0-9_]{3,16}$/.test(handle)) return { ok: false, message: 'Use 3–16 letters, numbers or underscores.' }
  if (['admin','club','postcard'].includes(handle)) return { ok: false, message: 'That handle is taken. Try another.' }
  return { ok: true, message: '@' + handle + ' is available.' }
}

// A stateless demo. Only return validated JSON and leave time to see pending UI.
export async function memberApi(req, res, url) {
  function send(status, data) {
    if (res.destroyed) return
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(data))
  }
  if (req.method === 'GET' && url.pathname === '/api/handle') {
    await pause(180)
    return send(200, check(url.searchParams.get('name')))
  }
  if (req.method !== 'PUT' || url.pathname !== '/api/member') return send(405, null)
  if (req.headers['x-htmlx-request'] !== 'true') return send(403, null)
  let body = ''
  try {
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 2048) return send(413, null)
    }
    const { name, handle, cover } = JSON.parse(body)
    await pause(1100)
    if (url.searchParams.get('fail') === 'true') return send(503, null)
    if (typeof name !== 'string' || !name.trim() || name.length > 32 ||
        !check(handle).ok || !['sidi','fuji','tram','arch'].includes(cover)) return send(422, null)
    send(200, { name: name.trim(), handle: handle.toLowerCase(), cover })
  } catch { send(400, null) }
}

// One in-memory queue per demo server. Clients only receive change notices.
// Names and drink choices travel as JSON and are rendered by x-text.
export function createOrdersApi() {
  const orders = [
    { id: 41, customer: 'Sara', drink: 'Flat white', ready: false },
    { id: 42, customer: 'Leo', drink: 'Iced latte', ready: false },
    { id: 43, customer: 'Amal', drink: 'Matcha', ready: true },
    { id: 44, customer: 'Noah', drink: 'Espresso', ready: true },
  ]
  let id = 44
  const streams = new Set()
  return async (req, res, url) => {
    res.setHeader('Cache-Control','no-store')
    const end = code => res.writeHead(code).end()
    if (req.method === 'GET' && url.pathname === '/api/orders/events') {
      res.writeHead(200, { 'Content-Type':'text/event-stream', 'X-Accel-Buffering':'no' })
      res.write('retry: 3000\n\n')
      streams.add(res)
      const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 15000)
      res.on('close', () => {
        clearInterval(heartbeat)
        streams.delete(res)
      })
      return
    }
    if (req.method === 'GET' && url.pathname === '/api/orders') {
      res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8' })
      return res.end(JSON.stringify(orders))
    }
    if (req.headers['x-htmlx-request'] !== 'true') return end(403)
    if (req.method === 'POST' && url.pathname === '/api/orders') {
      let body = ''
      try {
        for await (const chunk of req) {
          body += chunk
          if (body.length > 2048) return end(413)
        }
      } catch { return end(400) }
      const fields = new URLSearchParams(body)
      const customer = fields.get('customer')?.trim() || 'Guest'
      const drink = fields.get('drink')
      if (customer.length > 22 || !['Flat white','Iced latte','Matcha','Espresso'].includes(drink)) return end(422)
      if (orders.length >= 24) return end(409)
      orders.push({ id: ++id, customer, drink, ready: false })
    } else {
      const match = /^\/api\/orders\/(\d+)$/.exec(url.pathname)
      if (!match) return end(404)
      const index = orders.findIndex(item => item.id === Number(match[1]))
      if (index < 0) return end(404)
      if (req.method === 'PATCH') orders[index].ready = true
      else if (req.method === 'DELETE' && orders[index].ready) orders.splice(index, 1)
      else return end(405)
    }
    end(204)
    for (const stream of streams) stream.write('event: orders\ndata: changed\n\n')
  }
}

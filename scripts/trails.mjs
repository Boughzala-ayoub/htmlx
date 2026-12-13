// Fictional destinations used by the routing demo.
const trails = [
  { slug: 'pine-lake', name: 'Pine Lake', terrain: 'Alpine', length: '6.4 km', time: '2 h 15', grade: 'Easy',
    description: 'Cross the timber bridge and follow the quiet shore through tall pines. At the far end of the lake, a break in the trees frames the snowy peaks.' },
  { slug: 'red-arch', name: 'Red Arch', terrain: 'Desert', length: '9.2 km', time: '3 h 30', grade: 'Moderate',
    description: 'The path winds between pillars of red sandstone and climbs onto a broad terrace. Look back through the arch for a view across the canyon.' },
  { slug: 'gull-point', name: 'Gull Point', terrain: 'Coast', length: '4.8 km', time: '1 h 40', grade: 'Easy',
    description: 'Start among the dunes and follow the headland to the striped lighthouse. The return path overlooks a small bay where gulls drift above the rocks.' },
]

export function trailApi(request, response, url) {
  const catalog = url.pathname === '/api/trails'
  const data = catalog ? trails : trails.find(trail => '/api/trails/' + trail.slug === url.pathname)
  const status = request.method !== 'GET' ? 405 : data ? 200 : 404
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(status === 200 ? data : { error: status === 404 ? 'Unknown trail' : 'GET only' }))
}

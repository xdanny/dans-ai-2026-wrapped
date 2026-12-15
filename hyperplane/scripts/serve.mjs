import http from 'node:http'
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs'
import { extname, join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { root, state, read } from './common.mjs'
import { progress } from './progress.mjs'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.vtt': 'text/vtt; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.gz': 'application/gzip'
}
export function localServer({
  game = join(root, 'game'),
  studio = true,
  shared,
  live = false
} = {}) {
  const roots = new Map([['game', game]])
  if (studio)
    for (const route of ['studio', 'evidence', 'film', 'workflow', 'docs'])
      roots.set(route, join(root, route))
  return http.createServer((req, res) => {
    const end = (code, msg) => {
      res.writeHead(code, { 'Content-Type': 'text/plain' })
      res.end(msg)
    }
    if (!/^127\.0\.0\.1(:\d+)?$|^localhost(:\d+)?$/.test(req.headers.host || ''))
      return end(403, 'Local requests only')
    if (!['GET', 'HEAD'].includes(req.method)) return end(405, 'Read only')
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1/').pathname)
      if (live && path === '/') {
        res.writeHead(302, { location: '/studio/live.html' })
        res.end()
        return
      }
      if (live && (path === '/watch' || path === '/latest.jpg')) {
        const value = progress()
        const frame = path === '/latest.jpg'
        if (frame && !value.photo) return end(404, 'No frame available')
        res.writeHead(200, {
          'Content-Type': frame ? types['.jpg'] : types['.json'],
          'Cache-Control': 'no-store',
          'Cross-Origin-Resource-Policy': 'same-origin',
          'X-Content-Type-Options': 'nosniff'
        })
        if (req.method === 'HEAD') res.end()
        else if (frame)
          createReadStream(value.photo)
            .on('error', () => res.destroy())
            .pipe(res)
        else res.end(JSON.stringify(value.public))
        return
      }
      if (path === '/' || path === '/game' || path === '/studio') {
        res.writeHead(302, {
          location: path === '/' ? (studio ? '/studio/' : '/game/') : path + '/'
        })
        res.end()
        return
      }
      const [, mount, ...parts] = path.split('/')
      let dir = roots.get(mount)
      if (live && mount === 'candidate' && /^v[1-9]\d*$/.test(parts[0])) {
        const name = parts.shift()
        if (existsSync(join(state, 'sessions', name, 'build.json')))
          dir = join(state, 'versions', name)
      }
      if (!dir || parts.some((p) => p.startsWith('.') || p.includes('\\') || p.includes('\0')))
        return end(404, 'Not found')
      if (mount === 'game' && shared && ['lib', 'assets'].includes(parts[0])) {
        dir = shared
        if (parts[0] === 'lib' && ['three.module.js', 'three.module.min.js'].includes(parts[1])) {
          parts[1] = existsSync(join(shared, 'lib/three.module.js'))
            ? 'three.module.js'
            : 'three.module.min.js'
        }
      }
      if (parts.at(-1) === '') parts[parts.length - 1] = 'index.html'
      // The unmodified pilot portrait is in every reviewed game. Preserve the
      // builder's separate vector fallback for local portrait-free previews.
      if (
        mount === 'game' &&
        parts[0] === 'assets' &&
        parts.length === 2 &&
        (parts[1] === 'pippa.svg' || (parts[1] === 'pilot.png' && !existsSync(join(dir, ...parts))))
      ) {
        dir = join(root, 'studio')
        parts.splice(0, 2, 'pippa.svg')
      }
      const file = realpathSync(join(dir, ...parts))
      const stat = statSync(file),
        type = types[extname(file)]
      if (!type || !file.startsWith(realpathSync(dir) + sep) || !stat.isFile())
        return end(404, 'Not found')
      let start = 0,
        finish = stat.size - 1,
        code = 200
      const headers = {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy':
          "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'",
        'Accept-Ranges': 'bytes'
      }
      if (req.headers.range) {
        const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
        if (
          !m ||
          (start = Number(m[1])) > finish ||
          (m[2] && (finish = Math.min(finish, Number(m[2]))) < start)
        )
          return end(416, 'Invalid range')
        code = 206
        headers['Content-Range'] = 'bytes ' + start + '-' + finish + '/' + stat.size
      }
      headers['Content-Length'] = finish - start + 1
      res.writeHead(code, headers)
      if (req.method === 'HEAD' || !stat.size) {
        res.end()
        return
      }
      const fileStream = createReadStream(file, { start, end: finish })
      fileStream.on('error', () => res.destroy())
      res.on('close', () => fileStream.destroy())
      fileStream.pipe(res)
    } catch {
      end(404, 'Not found')
    }
  })
}
export async function serveGame(game, shared) {
  const server = localServer({ game, studio: false, shared })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/game/',
    stop: () => {
      server.closeAllConnections()
      server.close()
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const second = process.argv[2] === 'second'
  const base = second ? join(root, 'evidence/reproduction') : root
  const bundle = join(base, 'evidence/catalog.json')
  const selected = second ? process.argv[3] : process.argv[2]
  if (process.argv.length > (second ? 4 : 3)) throw Error('Use ./lab replay [second] [vN]')
  const version = selected || (second ? read(bundle).latest : undefined)
  if (version && !/^v[1-9][0-9]*$/.test(version)) throw Error('Expected a local version like v1')
  const port = Number(
    process.env.REPLAY_PORT ||
      (version ? (second ? 46290 : 46260) + Number(version.slice(1)) : 46250)
  )
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error('Choose a free REPLAY_PORT from 1024 through 65535')
  let game = join(base, 'game'),
    shared
  if (version) {
    const live = join(state, 'versions', version)
    if (existsSync(bundle) && read(bundle).versions.includes(version)) {
      if (read(bundle).latest !== version) {
        shared = game
        game = join(base, 'evidence', version, 'source')
      }
    } else if (second) throw Error('Missing second installation build')
    else game = live
  }
  if (!existsSync(join(game, 'index.html'))) throw Error('Missing game build')
  const server = localServer({ game, studio: !version, shared })
  server.listen(port, '127.0.0.1', () =>
    console.log('Open http://127.0.0.1:' + port + (version ? '/game/' : '/'))
  )
}

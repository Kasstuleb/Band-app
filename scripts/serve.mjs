#!/usr/bin/env node
// Tiny static server for the built app. Usage: node scripts/serve.mjs [port] [/sub/path/] [folder]
// Serves ./dist under the given path, to check that the build works from any sub-path.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'

const port = Number(process.argv[2] ?? 4173)
let base = process.argv[3] ?? '/'
if (!base.startsWith('/')) base = '/' + base
if (!base.endsWith('/')) base += '/'
// a fourth argument serves another folder than ./dist
const root = process.argv[4] ? normalize(process.argv[4]) : join(process.cwd(), 'dist')
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.wav': 'audio/wav',
}

createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0])
  if (!url.startsWith(base)) {
    res.writeHead(url === base.slice(0, -1) ? 302 : 404, { Location: base })
    res.end()
    return
  }
  let file = normalize(join(root, url.slice(base.length)))
  if (!file.startsWith(root)) {
    res.writeHead(403)
    res.end()
    return
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!existsSync(file)) {
    res.writeHead(404)
    res.end('Not found')
    return
  }
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' })
  createReadStream(file).pipe(res)
}).listen(port, () => console.log(`Band is served at http://localhost:${port}${base}`))

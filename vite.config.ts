import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
import { defineConfig, type Plugin } from 'vite'

/**
 * Writes dist/sw.js: a service worker that precaches every built file.
 * All paths are relative, so the app works from any sub-path.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist'
  return {
    name: 'band-service-worker',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir
    },
    closeBundle() {
      const files: string[] = []
      const walk = (dir: string) => {
        for (const f of readdirSync(dir)) {
          const p = join(dir, f)
          if (statSync(p).isDirectory()) walk(p)
          else files.push(relative(outDir, p).split('\\').join('/'))
        }
      }
      walk(outDir)
      // sound packs (dist/packs, put there by the deploy) are fetched a recording at a time when a song plays them,
      // and kept by the app itself: precaching them would have every visitor download all of them
      const assets = files.filter((f) => f !== 'sw.js' && !f.endsWith('.map') && !f.startsWith('packs/')).sort()
      const hash = createHash('sha1')
      for (const f of assets) {
        hash.update(f)
        hash.update(readFileSync(join(outDir, f)))
      }
      const src = readFileSync('src/sw.js', 'utf8')
        .replace('__ASSETS__', JSON.stringify(['./', ...assets.filter((f) => f !== 'index.html')]))
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
      writeFileSync(join(outDir, 'sw.js'), src)
    },
  }
}

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [react(), serviceWorker()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  worker: { format: 'es' },
})

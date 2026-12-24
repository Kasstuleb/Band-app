#!/usr/bin/env node
// Bundle a TypeScript entry with Vite and run it in Node: node scripts/node-run.mjs scripts/bench.ts [args]
import { spawnSync } from 'node:child_process'
import { build } from 'vite'

const [entry, ...args] = process.argv.slice(2)
await build({
  configFile: false,
  logLevel: 'error',
  build: { ssr: entry, outDir: '.tmp/node', minify: false, emptyOutDir: true, target: 'es2022', copyPublicDir: false, rollupOptions: { output: { entryFileNames: 'entry.js' } } },
  ssr: { noExternal: true },
})
const r = spawnSync(process.execPath, ['.tmp/node/entry.js', ...args], { stdio: 'inherit' })
process.exit(r.status ?? 1)

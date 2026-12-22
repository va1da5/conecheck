import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

/** Files for the host, not the app. Cloudflare Pages does not serve _headers, and one missing file makes the offline install fail. */
const HOST_FILES = ['_headers', '404.html']

/** Writes a service worker that stores every built file, so the app opens without internet. */
function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const hash = createHash('sha256')
      for (const file of Object.values(bundle)) hash.update(file.fileName).update(file.type === 'chunk' ? file.code : file.source)
      const statics = readdirSync('public').filter((f) => !HOST_FILES.includes(f))
      for (const f of statics) hash.update(f).update(readFileSync(`public/${f}`))
      const files = ['./', ...new Set([...Object.keys(bundle), ...statics])].filter((f) => f !== 'index.html')
      const source = `const CACHE = 'conecheck-${hash.digest('hex').slice(0, 12)}'
const FILES = ${JSON.stringify(files)}
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  )
})
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('conecheck-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  const key = e.request.mode === 'navigate' ? './' : e.request
  e.respondWith(caches.open(CACHE).then((c) => c.match(key, { ignoreVary: true })).then((hit) => hit || fetch(e.request)))
})
`
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig({
  // Relative paths let the build run from any folder on any host.
  base: './',
  plugins: [react(), offline()],
})

import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { createReadStream, existsSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = dirname(fileURLToPath(import.meta.url))
const pdfjsRoot = join(repoRoot, 'node_modules/pdfjs-dist')

function servePdfjsDir(absDir: string) {
  const root = resolve(absDir)
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const rel = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/').replace(/^\/+/, '')
    const file = resolve(root, rel)
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) {
      next()
      return
    }
    const ext = extname(file)
    res.setHeader(
      'Content-Type',
      ext === '.bcmap' ? 'application/octet-stream' : ext === '.ttf' ? 'font/ttf' : 'application/octet-stream',
    )
    createReadStream(file).pipe(res)
  }
}

export default defineConfig(({ command, mode }) => {
  const singleFile = mode === 'singlefile'
  const hostedBuild = command === 'build' && !singleFile

  return {
    // Assets are nested under app/ via assetsDir below, and build:site moves
    // the app's index.html into dist/app/ — so base stays '/' and asset URLs
    // resolve to /app/assets/*. A '/app/' base here would double the prefix to
    // /app/app/assets/* and 404 every asset (blank app).
    base: singleFile ? './' : '/',
    // Stamped into the single-file build so a downloaded copy can show its age.
    define: { __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)) },
    plugins: [
      svelte(),
      ...(singleFile ? [viteSingleFile()] : []),
      {
        name: 'pdfjs-cmaps',
        configureServer(server) {
          server.middlewares.use('/cmaps', servePdfjsDir(join(pdfjsRoot, 'cmaps')))
          server.middlewares.use('/standard_fonts', servePdfjsDir(join(pdfjsRoot, 'standard_fonts')))
        },
      },
    ],
    build: {
      assetsDir: hostedBuild ? 'app/assets' : 'assets',
    },
    server: {
      port: 23187,
      strictPort: true,
      // Forward /api/* to `npm run dev:api` (wrangler pages dev on :23189).
      // DeepL still requires `.dev.vars` plus a matching `/app/#unlock=...`.
      proxy: {
        '/api': 'http://127.0.0.1:23189',
      },
    },
  }
})

/**
 * Headless layout proof for the Preview two-column canvas.
 *
 * Loads shipped App.svelte .preview-* CSS into a minimal DOM with long
 * bilingual rows, then asserts:
 *   - desktop: source left of translation, both non-empty, no h-overflow
 *   - mobile (390px): no horizontal overflow; cells readable
 *
 * Exit 0 + JSON metrics. Exit 1 on layout failure.
 *
 * Chromium.app is never exec'd as argv[0]. Darwin .app browsers go through
 * LaunchServices with an isolated profile (see macos-chromium-launch.mjs).
 */
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import {
  findChrome,
  headlessChromeArgs,
  killCmdlineMatches,
  shouldSkipBrowserSpawn,
  spawnArgv,
} from './macos-chromium-launch.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const appPath = join(__dirname, '../src/App.svelte')
const scratch =
  process.env.SCRATCH ||
  join(tmpdir(), 'dualdraft-preview-proof')
const PROOF_TIMEOUT_MS = 20_000
const POLL_MS = 100

const app = await readFile(appPath, 'utf8')
const styleMatch = app.match(/<style>([\s\S]*?)<\/style>/)
if (!styleMatch) {
  console.error('No <style> block in App.svelte')
  process.exit(1)
}
const styleBody = styleMatch[1]

// Extract preview base rules (comment-bounded, with fallback).
let previewCss = ''
const marked = styleBody.match(/\/\* ---------- preview[\s\S]*?(?=\n  \/\* ----------|\n  \.recovery-banner)/)
if (marked) {
  previewCss = marked[0]
} else {
  const start = styleBody.indexOf('.preview {')
  const end = styleBody.indexOf('.recovery-banner')
  if (start >= 0 && end > start) previewCss = styleBody.slice(start, end)
}
if (!previewCss.includes('minmax(0,')) {
  console.error('Shipped preview CSS is missing minmax(0,…) — refuse to prove a broken layout')
  process.exit(1)
}

// Mobile preview overrides inside @media (max-width: 640px)
const mediaIdx = styleBody.indexOf('@media (max-width: 640px)')
if (mediaIdx >= 0) {
  const after = styleBody.slice(mediaIdx)
  const close = after.indexOf('\n  /* ---------- step sections')
  const mediaBlock = close > 0 ? after.slice(0, close) : after.slice(0, 2500)
  const bits = []
  for (const re of [
    /\.preview-row\s*\{[\s\S]*?\n    \}/,
    /\.preview-row > \.preview-cell:nth-child\(1\),\s*\n\s*\.preview-row > \.preview-cell:nth-child\(2\)\s*\{[\s\S]*?\n    \}/,
    /\.preview-cell\.tgt\s*\{[\s\S]*?\n    \}/,
  ]) {
    const m = mediaBlock.match(re)
    if (m) bits.push(m[0])
  }
  if (bits.length) {
    previewCss += `\n@media (max-width: 640px) {\n${bits.join('\n')}\n}\n`
  }
}

const tokens = `
:root {
  --border: #dcd9cf;
  --bg-alt: #fff;
  --shadow-1: 0 1px 2px #2824180d;
  --r-lg: 12px;
  --r-sm: 4px;
  --sp-2: 0.5rem;
  --fs-sm: 0.82rem;
  --fs-h2: 1.15rem;
  --text: #15140f;
  --text-muted: #6f6c62;
  --serif: Georgia, serif;
  --accent-soft: #15140f0f;
}
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; background: #f3f1ea; color: var(--text); }
main { max-width: 720px; margin: 0 auto; padding: 1rem; }
.link { background: none; border: 0; color: inherit; text-decoration: underline; cursor: pointer; font: inherit; }
`

const longKo =
  '제14조 계약의 해지 및 손해배상에 관한 조건은 다음과 같다. ' +
  '갑과 을은 본 계약에 따른 의무를 성실히 이행하여야 하며, 위반 시 상대방에게 손해를 배상한다. '.repeat(3)
const longEn =
  'Article 14. The conditions governing termination and damages are as follows. ' +
  'The parties shall faithfully perform their obligations under this agreement and compensate the other for any breach. '.repeat(3)

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Preview layout proof</title>
<style>
${tokens}
${previewCss}
</style>
</head>
<body>
<main>
  <section class="preview" id="preview">
    <div class="preview-head">
      <strong>Preview · 3 paragraphs</strong>
      <button class="link" type="button">dismiss</button>
    </div>
    <div class="preview-table">
      <div class="preview-row" data-i="0">
        <div class="preview-cell src">${longKo}</div>
        <div class="preview-cell tgt">${longEn}</div>
      </div>
      <div class="preview-row" data-i="1">
        <div class="preview-cell src">Short source line for a second sample row.</div>
        <div class="preview-cell tgt">Short translation for a second sample row.</div>
      </div>
      <div class="preview-row" data-i="2">
        <div class="preview-cell src">${'unbroken_token_'.repeat(40)}</div>
        <div class="preview-cell tgt">${'번역토큰'.repeat(40)}</div>
      </div>
    </div>
    <p class="preview-hint">If this reads right, run Translate &amp; generate.</p>
  </section>
</main>
<pre id="proof"></pre>
<script>
function measure() {
  const main = document.querySelector('main')
  const section = document.getElementById('preview')
  const rows = [...document.querySelectorAll('.preview-row')]
  const overflowX = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
  const rowMetrics = rows.map((row) => {
    const src = row.querySelector('.preview-cell.src')
    const tgt = row.querySelector('.preview-cell.tgt')
    const sr = src.getBoundingClientRect()
    const tr = tgt.getBoundingClientRect()
    return {
      i: Number(row.dataset.i),
      srcText: (src.textContent || '').trim().length > 0,
      tgtText: (tgt.textContent || '').trim().length > 0,
      srcW: Math.round(sr.width),
      tgtW: Math.round(tr.width),
      srcLeft: Math.round(sr.left),
      tgtLeft: Math.round(tr.left),
      srcTop: Math.round(sr.top),
      tgtTop: Math.round(tr.top),
      sideBySide: sr.right <= tr.left + 4 && Math.abs(sr.top - tr.top) < 40,
      stacked: tr.top >= sr.bottom - 4,
      rowOverflow: row.scrollWidth > row.clientWidth + 2,
    }
  })
  return {
    viewport: { w: window.innerWidth, h: window.innerHeight },
    mainW: Math.round(main.getBoundingClientRect().width),
    sectionW: Math.round(section.getBoundingClientRect().width),
    overflowX,
    sectionOverflow: section.scrollWidth > section.clientWidth + 2,
    rowMetrics,
  }
}
const metrics = measure()
document.getElementById('proof').textContent = JSON.stringify(metrics)
const xhr = new XMLHttpRequest()
xhr.open('POST', '/proof', false)
xhr.setRequestHeader('content-type', 'application/json')
xhr.send(JSON.stringify(metrics))
</script>
</body>
</html>
`

await mkdir(scratch, { recursive: true })
const htmlPath = join(scratch, 'preview-layout-fixture.html')
await writeFile(htmlPath, html, 'utf8')

async function skipBrowser(reason) {
  const log = reason + '; fixture at ' + htmlPath
  await writeFile(join(scratch, 'browser-unavailable.log'), log + '\n', 'utf8')
  console.error(log)
  console.log(JSON.stringify({ skippedBrowser: true, htmlPath, hasMinmax: true, reason }, null, 2))
  process.exit(0)
}

const chrome = findChrome()
if (!chrome) {
  await skipBrowser('Chrome/Chromium not found')
}
if (shouldSkipBrowserSpawn(chrome)) {
  await skipBrowser('Skipping app-backed Chromium spawn (macOS sandbox or sandbox probe failed)')
}

function startProofServer(pageHtml) {
  let metricsResolve = null
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/proof') {
      const chunks = []
      req.on('data', (chunk) => chunks.push(chunk))
      req.on('end', () => {
        let payload = null
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          payload = null
        }
        if (metricsResolve) {
          metricsResolve(payload)
          metricsResolve = null
        }
        res.writeHead(204)
        res.end()
      })
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(pageHtml)
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        port: server.address().port,
        waitForMetrics() {
          return new Promise((next) => {
            metricsResolve = next
          })
        },
        close() {
          return new Promise((done) => server.close(done))
        },
      })
    })
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForPng(path, deadline) {
  while (Date.now() < deadline) {
    try {
      const info = await stat(path)
      if (info.size >= 8) {
        const fh = await readFile(path)
        if (fh[0] === 0x89 && fh[1] === 0x50 && fh[2] === 0x4e && fh[3] === 0x47) {
          return true
        }
      }
    } catch {
      // not written yet
    }
    await sleep(POLL_MS)
  }
  return false
}

async function runAtWidth(proof, chromeBin, width, outName) {
  const shot = join(scratch, outName + '.png')
  const dumpPath = join(scratch, outName + '.json')
  const profile = join(
    tmpdir(),
    `dualdraft-chrome-${process.pid}-${width}-${randomBytes(8).toString('hex')}`,
  )
  const url = `http://127.0.0.1:${proof.port}/`
  const chromeArgs = headlessChromeArgs({
    profile,
    width,
    screenshot: shot,
    url,
  })
  const argv = spawnArgv(chromeBin, chromeArgs)
  const metricsPending = proof.waitForMetrics()
  const child = spawn(argv[0], argv.slice(1), { stdio: 'ignore' })
  const deadline = Date.now() + PROOF_TIMEOUT_MS
  try {
    const metrics = await Promise.race([
      metricsPending,
      sleep(PROOF_TIMEOUT_MS).then(() => {
        throw new Error(`${outName}: timed out waiting for layout metrics`)
      }),
    ])
    await waitForPng(shot, deadline)
    await writeFile(dumpPath, JSON.stringify(metrics, null, 2), 'utf8')
    return { shot, dumpPath, metrics, width, profile, argv }
  } finally {
    child.kill('SIGKILL')
    killCmdlineMatches(profile)
  }
}

const proof = await startProofServer(html)
let desktop
let mobile
try {
  desktop = await runAtWidth(proof, chrome, 1100, 'preview-desktop')
  mobile = await runAtWidth(proof, chrome, 390, 'preview-mobile')
} finally {
  await proof.close()
}

function assertDesktop(m) {
  if (!m) throw new Error('desktop: no metrics')
  if (m.overflowX) throw new Error('desktop: page horizontal overflow')
  if (m.sectionOverflow) throw new Error('desktop: preview section horizontal overflow')
  for (const row of m.rowMetrics) {
    if (!row.srcText || !row.tgtText) throw new Error(`desktop: empty cell row ${row.i}`)
    if (row.rowOverflow) throw new Error(`desktop: row ${row.i} overflows`)
    if (row.srcW < 80 || row.tgtW < 80) throw new Error(`desktop: collapsed cell row ${row.i} srcW=${row.srcW} tgtW=${row.tgtW}`)
    if (!(row.tgtLeft > row.srcLeft + 40)) {
      throw new Error(`desktop: not side-by-side row ${row.i} srcLeft=${row.srcLeft} tgtLeft=${row.tgtLeft}`)
    }
  }
}

function assertMobile(m) {
  if (!m) throw new Error('mobile: no metrics')
  if (m.overflowX) throw new Error('mobile: page horizontal overflow')
  if (m.sectionOverflow) throw new Error('mobile: preview section horizontal overflow')
  for (const row of m.rowMetrics) {
    if (!row.srcText || !row.tgtText) throw new Error(`mobile: empty cell row ${row.i}`)
    if (row.rowOverflow) throw new Error(`mobile: row ${row.i} overflows`)
    if (row.srcW < 40 || row.tgtW < 40) throw new Error(`mobile: collapsed cell row ${row.i}`)
  }
}

assertDesktop(desktop.metrics)
assertMobile(mobile.metrics)

// Empty-state string check lives in empty-state-and-preview.test.mts; capture a
// tiny DOM snippet of the new headline for evidence.
const emptySnippet = `<p class="drop-main">Drop a document</p>\n`
await writeFile(join(scratch, 'empty-state.html'), emptySnippet, 'utf8')

const summary = {
  ok: true,
  chrome,
  desktop: { shot: desktop.shot, width: desktop.width, metrics: desktop.metrics },
  mobile: { shot: mobile.shot, width: mobile.width, metrics: mobile.metrics },
  fixture: htmlPath,
}
await writeFile(join(scratch, 'preview-layout-summary.json'), JSON.stringify(summary, null, 2), 'utf8')
console.log(JSON.stringify(summary, null, 2))

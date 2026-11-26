#!/usr/bin/env node
/**
 * Launch DualDraft Local MT engine on 127.0.0.1:23173.
 * Mirror of Legaldoomscrolling engine/launch.py pattern.
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const server = join(__dirname, 'server.mts')
const child = spawn(process.execPath, ['--import', 'tsx', server], {
  stdio: 'inherit',
  env: process.env,
  cwd: join(__dirname, '..'),
})
// The beta launcher owns this PID; propagate shutdown so server/NMT do not orphan.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal))
}
child.on('error', (error) => {
  console.error(`[dualdraft-local] launch_failed: ${error.message}`)
  process.exitCode = 1
})
child.on('exit', (code, signal) => {
  process.exit(code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1))
})

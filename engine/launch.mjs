#!/usr/bin/env node
/**
 * Launch DualDraft Local MT engine (Ollama) on 127.0.0.1:8787.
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
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  process.exit(code ?? 1)
})

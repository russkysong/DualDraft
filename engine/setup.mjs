/**
 * Fail-loud local setup for DualDraft MT (named Ollama model).
 * Runs under node so `npm run engine:setup` works in cmd and PowerShell.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ENGINE_DIR = dirname(fileURLToPath(import.meta.url))
export const NAMED_MODEL = 'dualdraft-mt'
export const DEFAULT_BASE = 'qwen3.5:9b'

export function rewriteModelfile(text, baseModel) {
  return text.replace(/^FROM .*/gm, () => `FROM ${baseModel}`)
}

export function ollamaNames(listText) {
  return listText
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim().split(/\s+/)[0])
    .filter(Boolean)
}

export function baseModelInstalled(names, baseModel) {
  return names.some((name) => name === baseModel || name.startsWith(`${baseModel}:`))
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

function ollama(args, options = {}) {
  return spawnSync('ollama', args, { encoding: 'utf8', ...options })
}

export function setupLocalModel() {
  console.log('=== DualDraft Local MT Setup ===')
  const probe = ollama(['--version'])
  if (probe.error && probe.error.code === 'ENOENT') {
    fail('ERROR: Ollama is required. Install from https://ollama.com/download then re-run.')
  }
  console.log('Checking Ollama daemon...')
  const list = ollama(['list'])
  if (list.error || list.status !== 0) {
    fail('ERROR: Cannot reach Ollama. Start it with: ollama serve')
  }

  const modelfilePath = join(ENGINE_DIR, 'Modelfile')
  let modelfile
  try {
    modelfile = readFileSync(modelfilePath, 'utf8')
  } catch {
    fail(`ERROR: Modelfile not found at ${modelfilePath}`)
  }

  const baseModel = process.env.DUALDRAFT_BASE_MODEL || DEFAULT_BASE
  console.log(`Selected base model: ${baseModel}`)
  if (!baseModelInstalled(ollamaNames(list.stdout || ''), baseModel)) {
    console.error(`ERROR: base model '${baseModel}' is not installed.`)
    console.error('Installed models:')
    console.error(list.stdout || '')
    console.error('Pull the planned baseline: ollama pull qwen3.5:9b')
    console.error('Or deliberately select an installed tag:')
    console.error('  DUALDRAFT_BASE_MODEL=qwen3.5:9b npm run engine:setup')
    process.exit(1)
  }

  console.log(`Building local ${NAMED_MODEL} from ${baseModel}...`)
  const dir = mkdtempSync(join(tmpdir(), 'dualdraft-setup-'))
  const tmp = join(dir, 'Modelfile')
  try {
    writeFileSync(tmp, rewriteModelfile(modelfile, baseModel))
    const created = ollama(['create', NAMED_MODEL, '-f', tmp], { stdio: 'inherit' })
    if (created.status !== 0) {
      process.exit(created.status ?? 1)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  const show = ollama(['show', NAMED_MODEL])
  if (show.status !== 0) {
    fail(`ERROR: ${NAMED_MODEL} model was not created. Check Ollama and Modelfile.`)
  }
  console.log(`Model ${NAMED_MODEL} is ready.`)
  console.log('')
  console.log('Setup complete.')
  console.log(`  Base model: ${baseModel}`)
  console.log(`  Named model: ${NAMED_MODEL}`)
  console.log('Start the engine with: npm run engine:local')
}

function invokedDirectly() {
  const entry = process.argv[1]
  if (!entry) return false
  return import.meta.url === pathToFileURL(entry).href
}

if (invokedDirectly()) {
  setupLocalModel()
}

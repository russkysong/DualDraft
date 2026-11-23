/**
 * Darwin-safe Chromium/Chrome launch for DualDraft helper scripts.
 *
 * Popen of Contents/MacOS/Chromium calls TransformProcessType and SIGABRTs,
 * which is the "Chromium quit unexpectedly" sheet. Launch .app browsers via
 * LaunchServices (`open -n -g -a`) with an isolated user-data-dir, then reap
 * leftovers by that profile path only. Never signal every Chromium process by
 * name. Never exec a GUI .app binary as argv[0].
 */
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, join, resolve, sep } from 'node:path'

const SANDBOX_PROBE = `
import ctypes, os, sys
lib = ctypes.CDLL("/usr/lib/libSystem.dylib")
fn = lib.sandbox_check
fn.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
fn.restype = ctypes.c_int
sys.stdout.write("1" if fn(os.getpid(), None, 0) == 1 else "0")
`

export const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  'google-chrome',
  'chromium',
  'chromium-browser',
]

export function macAppBundle(binary) {
  if (!binary) return null
  const parts = resolve(binary).split(sep)
  const idx = parts.findIndex((part) => part.endsWith('.app'))
  if (idx < 0) return null
  return parts.slice(0, idx + 1).join(sep)
}

export function probeMacosSandbox({
  platform = process.platform,
  spawn = spawnSync,
} = {}) {
  if (platform !== 'darwin') return false
  try {
    const result = spawn('python3', ['-c', SANDBOX_PROBE], {
      encoding: 'utf8',
      timeout: 2000,
    })
    if (result.status !== 0) return null
    const token = (result.stdout || '').trim()
    if (token === '1') return true
    if (token === '0') return false
    return null
  } catch {
    return null
  }
}

export function shouldSkipBrowserSpawn(
  binary,
  { platform = process.platform, probe = probeMacosSandbox } = {},
) {
  if (platform !== 'darwin') return false
  const sandboxed = probe()
  if (sandboxed === true) return true
  if (sandboxed === null && macAppBundle(binary)) return true
  return false
}

function resolveCandidate(candidate, { which, exists } = {}) {
  const existsFn = exists || existsSync
  if (candidate.includes('/') || candidate.startsWith('.')) {
    return existsFn(candidate) ? candidate : null
  }
  const whichFn =
    which ||
    ((name) => {
      const result = spawnSync('which', [name], { encoding: 'utf8' })
      if (result.status !== 0) return ''
      return (result.stdout || '').trim()
    })
  const resolved = whichFn(candidate)
  return resolved && existsFn(resolved) ? resolved : null
}

export function findChrome({
  env = process.env,
  candidates = CHROME_CANDIDATES,
  which,
  exists,
} = {}) {
  const ordered = [env.CHROME_PATH, ...candidates].filter(Boolean)
  for (const candidate of ordered) {
    const resolved = resolveCandidate(candidate, { which, exists })
    if (resolved) return resolved
  }
  return null
}

export function headlessChromeArgs({
  profile,
  width,
  height = 900,
  screenshot,
  url,
}) {
  const crashDir = join(profile, 'crashes')
  const args = [
    '--headless',
    `--user-data-dir=${profile}`,
    `--crash-dumps-dir=${crashDir}`,
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-features=Translate,BackForwardCache',
    '--disable-breakpad',
    '--disable-crash-reporter',
    '--hide-scrollbars',
    `--window-size=${width},${height}`,
    '--virtual-time-budget=3000',
  ]
  if (screenshot) args.push(`--screenshot=${screenshot}`)
  args.push(url)
  return args
}

export function spawnArgv(
  binary,
  chromeArgs,
  { platform = process.platform } = {},
) {
  const app = macAppBundle(binary)
  if (platform === 'darwin' && app) {
    return ['/usr/bin/open', '-n', '-g', '-a', app, '--args', ...chromeArgs]
  }
  return [binary, ...chromeArgs]
}

export function isDetachedLauncher(argv) {
  return Boolean(argv?.[0]) && basename(argv[0]) === 'open' && !argv.includes('-W')
}

export function listPidCommands({ spawn = spawnSync } = {}) {
  try {
    const listed = spawn('ps', ['-ax', '-o', 'pid=,command='], {
      encoding: 'utf8',
      timeout: 2000,
    })
    if (listed.status !== 0) return []
    const rows = []
    for (const line of (listed.stdout || '').split('\n')) {
      const stripped = line.trim()
      if (!stripped) continue
      const sepIdx = stripped.search(/\s/)
      if (sepIdx < 0) continue
      const pid = Number(stripped.slice(0, sepIdx))
      if (!Number.isInteger(pid)) continue
      rows.push({ pid, cmd: stripped.slice(sepIdx).trim() })
    }
    return rows
  } catch {
    return []
  }
}

export function killCmdlineMatches(
  needle,
  {
    kill = process.kill,
    list = listPidCommands,
    selfPids = [process.pid, process.ppid],
  } = {},
) {
  if (!needle) return []
  const killed = []
  const mine = new Set(selfPids)
  for (const { pid, cmd } of list()) {
    if (mine.has(pid) || !cmd.includes(needle)) continue
    try {
      kill(pid, 'SIGKILL')
      killed.push(pid)
    } catch {
      // ProcessLookupError / EPERM: already gone or not ours.
    }
  }
  return killed
}

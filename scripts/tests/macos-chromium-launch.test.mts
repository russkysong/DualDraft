import assert from 'node:assert/strict'
import test from 'node:test'
import { basename } from 'node:path'
import {
  findChrome,
  headlessChromeArgs,
  isDetachedLauncher,
  killCmdlineMatches,
  macAppBundle,
  shouldSkipBrowserSpawn,
  spawnArgv,
} from '../devtools/macos-chromium-launch.mjs'

const APP_BIN = '/Applications/Chromium.app/Contents/MacOS/Chromium'
const PROFILE = '/tmp/dualdraft-chrome-abc123'

function proofArgs() {
  return headlessChromeArgs({
    profile: PROFILE,
    width: 1100,
    screenshot: '/tmp/preview-desktop.png',
    url: 'http://127.0.0.1:9/',
  })
}

test('macAppBundle returns the Darwin .app parent', () => {
  assert.equal(macAppBundle(APP_BIN), '/Applications/Chromium.app')
  assert.equal(macAppBundle('/usr/bin/chromium'), null)
  assert.equal(
    macAppBundle('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    '/Applications/Google Chrome.app',
  )
})

test('spawnArgv uses open -n -g -a for Chromium.app and never execs Contents/MacOS', () => {
  const argv = spawnArgv(APP_BIN, proofArgs(), { platform: 'darwin' })
  assert.equal(basename(argv[0]), 'open')
  assert.equal(argv[0], '/usr/bin/open')
  assert.ok(!argv.includes('-W'))
  assert.deepEqual(argv.slice(1, 5), ['-n', '-g', '-a', '/Applications/Chromium.app'])
  assert.ok(argv.includes('--args'))
  assert.equal(argv[0].includes('Contents/MacOS/Chromium'), false)
  assert.ok(isDetachedLauncher(argv))
})

test('spawnArgv for a non-app binary keeps the binary as argv[0] with an isolated profile', () => {
  const argv = spawnArgv('/usr/bin/chromium', proofArgs(), { platform: 'linux' })
  assert.equal(argv[0], '/usr/bin/chromium')
  assert.ok(argv.includes(`--user-data-dir=${PROFILE}`))
  assert.ok(argv.includes(`--crash-dumps-dir=${PROFILE}/crashes`))
  assert.equal(isDetachedLauncher(argv), false)
})

test('headless flags use old --headless, never --headless=new', () => {
  const args = proofArgs()
  assert.ok(args.includes('--headless'))
  assert.ok(!args.includes('--headless=new'))
  assert.ok(args.includes('--disable-crash-reporter'))
  assert.ok(args.includes('--disable-breakpad'))
  assert.ok(args.includes('--no-first-run'))
  assert.ok(args.includes('--no-default-browser-check'))
  assert.ok(!args.includes('--disable-javascript'))
})

test('killCmdlineMatches reaps the isolated profile needle, not the name Chromium', () => {
  const killed = []
  const listed = [
    {
      pid: 11,
      cmd: `${APP_BIN} --user-data-dir=${PROFILE} --crash-dumps-dir=${PROFILE}/crashes`,
    },
    {
      pid: 22,
      cmd: `${APP_BIN} --user-data-dir=/Users/me/Library/Application Support/Chromium`,
    },
    {
      pid: 33,
      cmd: '/Applications/Chromium.app/Contents/MacOS/Chromium --type=gpu-process',
    },
  ]
  const pids = killCmdlineMatches(PROFILE, {
    list: () => listed,
    kill: (pid) => killed.push(pid),
    selfPids: [1],
  })
  assert.deepEqual(pids, [11])
  assert.deepEqual(killed, [11])
})

test('seatbelt sandbox skips every Chromium spawn', () => {
  assert.equal(
    shouldSkipBrowserSpawn(APP_BIN, { platform: 'darwin', probe: () => true }),
    true,
  )
  assert.equal(
    shouldSkipBrowserSpawn('/usr/bin/chromium', { platform: 'darwin', probe: () => true }),
    true,
  )
})

test('failed sandbox probe skips .app Chromium rather than raw-execing it', () => {
  assert.equal(
    shouldSkipBrowserSpawn(APP_BIN, { platform: 'darwin', probe: () => null }),
    true,
  )
  assert.equal(
    shouldSkipBrowserSpawn('/usr/bin/chromium', { platform: 'darwin', probe: () => null }),
    false,
  )
  assert.equal(
    shouldSkipBrowserSpawn(APP_BIN, { platform: 'darwin', probe: () => false }),
    false,
  )
})

test('findChrome returns an .app binary by existence, never by spawning --version', () => {
  const spawned = []
  const found = findChrome({
    env: {},
    exists: (path) => path === APP_BIN,
    which: (name) => {
      spawned.push(['which', name])
      return ''
    },
  })
  assert.equal(found, APP_BIN)
  assert.deepEqual(spawned, [])
})

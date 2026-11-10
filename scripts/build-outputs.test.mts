import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> }
const ROOT_HTML = /(?:^|[\s&])cp\s+(?:'[^']*'|\S+)\s+'▶ Open DualDraft\.html'/

test('single-file HTML is built into .build; the root copy is local-only', () => {
  for (const name of ['build', 'build:single', 'build:app', 'build:site', 'build:site:full', 'test']) {
    assert.doesNotMatch(pkg.scripts[name] ?? '', ROOT_HTML, `${name} must not write a tracked root HTML file`)
  }
  assert.match(pkg.scripts['build:single'], /'\.build\/▶ Open DualDraft\.html'/)
  // ship:html may still write a local root copy; that file is gitignored.
  assert.match(pkg.scripts['ship:html'], ROOT_HTML)
  const gi = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8')
  assert.match(gi, /^\.build\/$/m)
  assert.match(gi, /^▶ Open DualDraft\.html$/m)
})

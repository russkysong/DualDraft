/**
 * Which private parts this checkout has. The public tree ships stubs for the
 * rule pack and format (marked `@dualdraft-public-stub`), and leaves out
 * `engine/nmt/` and `packaging/`. Tests that check private behaviour skip,
 * with a reason, when those parts are absent; with them present they run.
 */
import { existsSync, readFileSync } from 'node:fs'

const ROOT = new URL('../../', import.meta.url)
const STUB_MARK = '@dualdraft-public-stub'
const RULE_FILES = [
  'functions/lib/mt-rules.ts',
  'src/bilingual.ts',
  'src/bilingual-html.ts',
  'src/markers.ts',
  'src/langs.ts',
]

export const hasPrivateRules = !RULE_FILES.some((f) => readFileSync(new URL(f, ROOT), 'utf8').includes(STUB_MARK))
export const hasNmt = existsSync(new URL('engine/nmt/pinned.mts', ROOT))
export const hasPackaging = existsSync(new URL('packaging/', ROOT))

export const needsRules = { skip: hasPrivateRules ? false : 'needs the private rules overlay' }
export const needsNmt = { skip: hasNmt ? false : 'needs engine/nmt (private)' }
export const needsPackaging = { skip: hasPackaging ? false : 'needs packaging/ (private)' }

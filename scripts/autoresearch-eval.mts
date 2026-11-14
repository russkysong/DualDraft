/**
 * Immutable DualDraft quality metric for the autoresearch ratchet.
 * Agents must not edit this file. Prints counts only — never document body.
 *
 * val_score (lower is better) =
 *   1000 * tests_failed + 100 * check_errors + corpus_penalties
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectLang } from '../src/langs.ts'
import { extractTxtBlocks } from '../src/document-extract.ts'
import { extractParagraphsFromPdf } from '../src/pdf.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const TEST_FILES = [
  'scripts/langs-detect.test.mts',
  'scripts/pdf-paragraphs.test.mts',
  'scripts/txt-import.test.mts',
  'scripts/pdf-limits.test.mts',
  'scripts/pdf-cmaps.test.mts',
  'scripts/translation-quality.test.mts',
]

const LITERARY = join(homedir(), 'Downloads', '문학_텍스트를_활용한_머신러.pdf')
const CHICKEN = join(homedir(), 'Downloads', '20260902 치킨100.pdf')
const RCEP = join(homedir(), 'Development/02 tools/policyecho/out/pattern/rcep-ecommerce-chapter.txt')
const OCR = join(
  homedir(),
  'Development/99 archive/21-teaching/21.04-draft',
  '러시아어 사법통역 (러시아어)_ocr_compressed.pdf',
)

function run(cmd: string, args: string[], timeoutMs: number): { status: number; out: string } {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
  if (r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') {
    return { status: 1, out: out + '\nEVAL_TIMEOUT\n' }
  }
  return { status: r.status ?? 1, out }
}

function tapFailures(out: string): number {
  const m = out.match(/^# fail (\d+)/m)
  if (m) return Number(m[1])
  return out.includes('EVAL_TIMEOUT') ? 1 : 0
}

function flatten(blocks: Awaited<ReturnType<typeof extractParagraphsFromPdf>>): string {
  const parts: string[] = []
  for (const b of blocks) {
    if (b.kind === 'paragraph') parts.push(b.text)
    else parts.push(b.rows.flat().join(' '))
  }
  return parts.join(' ')
}

function mixedMash(text: string): boolean {
  const h = (text.match(/[가-힣]/g) ?? []).length
  const l = (text.match(/[A-Za-z]/g) ?? []).length
  return h >= 8 && l >= 20
}

async function corpusPenalties(): Promise<number> {
  let p = 0

  if (existsSync(LITERARY)) {
    const bytes = await readFile(LITERARY)
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const blocks = await extractParagraphsFromPdf(buf)
    if (detectLang(flatten(blocks)) !== 'kr') p += 10
  }

  if (existsSync(CHICKEN)) {
    const bytes = await readFile(CHICKEN)
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const blocks = await extractParagraphsFromPdf(buf)
    const paras = blocks.filter((b) => b.kind === 'paragraph')
    let maxLen = 0
    let mash = 0
    for (const b of paras) {
      if (b.kind !== 'paragraph') continue
      maxLen = Math.max(maxLen, b.text.length)
      if (mixedMash(b.text)) mash += 1
    }
    if (maxLen > 800) p += (maxLen - 800) / 50
    p += mash
  }

  if (existsSync(RCEP)) {
    const bytes = await readFile(RCEP)
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const blocks = extractTxtBlocks(buf)
    let maxLen = 0
    for (const b of blocks) {
      if (b.kind === 'paragraph') maxLen = Math.max(maxLen, b.text.length)
    }
    if (maxLen > 2000) p += (maxLen - 2000) / 200
  }

  if (existsSync(OCR)) {
    const bytes = await readFile(OCR)
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    try {
      await extractParagraphsFromPdf(buf)
      p += 20
    } catch (e) {
      const msg = (e as Error).message ?? ''
      if (
        !/too many pages/i.test(msg) &&
        !/limited to \d+ PDF pages/i.test(msg) &&
        !/too long/i.test(msg) &&
        !/scanned/i.test(msg)
      )
        p += 20
    }
  }

  return p
}

const tests = run('node', ['--import', 'tsx', '--test', ...TEST_FILES], 120_000)
const testsFailed = tests.status === 0 ? tapFailures(tests.out) : Math.max(1, tapFailures(tests.out))

const check = run('npm', ['run', 'check'], 120_000)
const checkErrors = check.status === 0 ? 0 : 1

const corpus = await corpusPenalties()
const val = 1000 * testsFailed + 100 * checkErrors + corpus

console.log('---')
console.log(`val_score:          ${val.toFixed(6)}`)
console.log(`tests_failed:       ${testsFailed}`)
console.log(`check_errors:       ${checkErrors}`)
console.log(`corpus_penalties:   ${corpus.toFixed(6)}`)

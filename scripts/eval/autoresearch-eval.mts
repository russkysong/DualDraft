/**
 * Immutable DualDraft quality metric for the autoresearch ratchet.
 * Agents must not edit this file. Prints counts only — never document body.
 *
 * val_score (lower is better) =
 *   1000 * tests_failed + 100 * check_errors + corpus_penalties
 *   + 0.1 * wrong_sentence_cuts + 0.3 * missed_sentence_ends + 0.5 * wrong_kr_markers
 *   + 0.5 * wrong_ja_markers + 0.5 * wrong_ru_markers
 *
 * term_consistency (owner-approved v6, 2026-11-21, report only, weight 0):
 * defined terms with 3+ uses whose target rendering varies, over the saved QA
 * translations in scripts/fixtures/qa-translations/*.json (local, gitignored;
 * see scripts/eval/term-consistency.mts). It measures MT output, not the code under
 * test, so it never moves val_score; it is the baseline for the glossary plan.
 *
 * wrong_ja_markers (owner-approved v4, 2026-11-16) and wrong_ru_markers (v5,
 * same day): the same check on the local Japanese and Russian sets
 * scripts/fixtures/ja-markers-v1.jsonl and ru-markers-v1.jsonl.
 *
 * wrong_kr_markers (owner-approved v3, 2026-11-15): lines in the local labeled
 * set scripts/fixtures/kr-markers-v1.jsonl where LEADING_STRUCTURAL_MARKER
 * strips something other than the labeled marker. Half the lines are real
 * headings/items and half are references or numbers in prose, so a pattern
 * that never or always matches scores badly. Skipped without the private rules.
 *
 * wrong_sentence_cuts (owner-approved v2, 2026-11-15): the last-chance
 * per-sentence ladder (`splitSentenceUnits`) run over every unique source in
 * the local CUAD legal benches (gitignored; skipped when absent). A cut is wrong when the piece before it is
 * only a clause number or enumerator ("2.2.", "(a)", "14."), when a letter or
 * digit follows the stop with no space ("U.S.", "2.2.1"), or when the next
 * piece starts lowercase or with , ; : ) ] (no real sentence does), or when
 * "No." / "Sec." and similar is cut from the number after it.
 * missed_sentence_ends: unambiguous sentence ends (lowercase word, stop, space,
 * capital) the splitter did not cut. Weighted 3x so a splitter that never
 * splits (wrong 0, missed 73) scores worse than the naive baseline.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectLang } from '../../src/langs.ts'
import { extractTxtBlocks } from '../../src/document-extract.ts'
import { extractParagraphsFromPdf } from '../../src/pdf.ts'
import { splitSentenceUnits } from '../../functions/api/translate.ts'
import { LEADING_STRUCTURAL_MARKER } from '../../src/markers.ts'
import { hasPrivateRules } from '../fixtures/private-parts.mts'
import { readSaved, termConsistency } from './term-consistency.mts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

const TEST_FILES = [
  'scripts/tests/langs-detect.test.mts',
  'scripts/tests/pdf-paragraphs.test.mts',
  'scripts/tests/txt-import.test.mts',
  'scripts/tests/pdf-limits.test.mts',
  'scripts/tests/pdf-cmaps.test.mts',
  'scripts/tests/translation-quality.test.mts',
  // v2 gates: marker, format, layout, proxy and owner-rule tests.
  'scripts/tests/markers.test.mts',
  'scripts/tests/docx-fidelity.test.mts',
  'scripts/tests/format-spec.test.mts',
  'scripts/tests/outline-indent.test.mts',
  'scripts/tests/security-fixes.test.mts',
  'scripts/tests/no-disclaimer.test.mts',
]

const LEGAL_BENCHES = [
  'scripts/fixtures/en-kr-legal-bench.jsonl',
  'scripts/fixtures/en-kr-legal-bench-independent-v1.jsonl',
  'scripts/fixtures/en-kr-legal-bench-independent-v2.jsonl',
]
/** A piece that is nothing but a clause number or enumerator. */
const ENUMERATOR_ONLY = /^(?:\(?\d+(?:\.\d+)*\.?\)?|\(?[a-zA-Z]{1,3}\)|[ivxIVX]+\.|Section\s+[\d.]+|Article\s+[\dIVX.]+)\.?$/

/** Labeled Korean legal lines: the leading marker the engine should strip, or
 * "" when the line opens with a reference or a number in prose. Local fixture
 * (gitignored); the term needs the private rules, since the public stub has no
 * Korean markers. */
const KR_MARKERS = 'scripts/fixtures/kr-markers-v1.jsonl'
/** Same shape for Japanese (v4): 第1条 / 第3条の2 / 一、 / （１） headings
 * versus 第12条の規定 / 第5条又は references and 1.5倍 decimals. */
const JA_MARKERS = 'scripts/fixtures/ja-markers-v1.jsonl'
/** And Russian (v5): § 1. / 1.1. / а) headings versus § 2 настоящего references
 * and 1.5 раза decimals. */
const RU_MARKERS = 'scripts/fixtures/ru-markers-v1.jsonl'

async function wrongMarkers(rel: string): Promise<{ lines: number; wrong: number } | null> {
  if (!hasPrivateRules || !existsSync(join(ROOT, rel))) return null
  let lines = 0
  let wrong = 0
  for (const line of (await readFile(join(ROOT, rel), 'utf8')).split('\n')) {
    if (!line.trim()) continue
    const { text, marker } = JSON.parse(line) as { text: string; marker: string }
    lines++
    if ((text.match(LEADING_STRUCTURAL_MARKER)?.[0].trim() ?? '') !== marker) wrong++
  }
  return { lines, wrong }
}

const QA_TRANSLATIONS = 'scripts/fixtures/qa-translations'

/** Counts only: terms measured, terms with more than one rendering, units off. */
function termConsistencyCounts(): { files: number; terms: number; inconsistent: number; units: number; off: number } | null {
  const dir = join(ROOT, QA_TRANSLATIONS)
  if (!existsSync(dir)) return null
  const files = readdirSync(dir).filter(f => f.endsWith('.json')).sort()
  if (!files.length) return null
  const total = { files: files.length, terms: 0, inconsistent: 0, units: 0, off: 0 }
  for (const f of files) {
    const report = termConsistency(readSaved(join(dir, f)))
    total.terms += report.terms.length
    total.inconsistent += report.terms.filter(t => t.off).length
    total.units += report.units
    total.off += report.off
  }
  return total
}

/** Reference-numbering abbreviation right before a number ("No. 272150"). */
const NUMBER_ABBREV = /\b(?:No|Nos|Art|Sec|Secs|Para|Ch|pp?)\.$/
/** Unambiguous sentence end: lowercase word of 3+ letters, stop, optional
 * closing quote/bracket, whitespace, then an optional opening quote/bracket
 * and a capital. The splitter must cut here; a missed one counts like a wrong cut. */
const CLEAR_BOUNDARY = /\b[a-z]{3,}([.!?])["')\]]?\s+["(\[]?[A-Z]/g

async function wrongSentenceCuts(): Promise<{ cuts: number; wrong: number; missed: number }> {
  const seen = new Set<string>()
  let cuts = 0
  let wrong = 0
  let missed = 0
  for (const rel of LEGAL_BENCHES) {
    // Benches are gitignored local fixtures; skip absent ones like the corpus files.
    if (!existsSync(join(ROOT, rel))) continue
    const raw = await readFile(join(ROOT, rel), 'utf8')
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      const source = (JSON.parse(line) as { source: string }).source
      if (seen.has(source)) continue
      seen.add(source)
      const parts = splitSentenceUnits(source)
      // Locate each cut in the source to see what follows the stop.
      const cutEnds = new Set<number>()
      let at = 0
      for (let k = 0; k < parts.length - 1; k++) {
        cuts++
        const piece = parts[k]!
        const end = source.indexOf(piece, at) + piece.length
        at = end
        cutEnds.add(end)
        const next = parts[k + 1]!
        // A letter or digit right after the stop ("U.S.", "2.2.1") is not a boundary;
        // a closing quote or bracket is.
        const glued = end < source.length && /[\p{L}\p{N}]/u.test(source[end]!)
        const numberRef = NUMBER_ABBREV.test(piece) && /^\d/.test(next)
        if (ENUMERATOR_ONLY.test(piece) || /^[a-z,;:)\]]/.test(next) || glued || numberRef) wrong++
      }
      for (const m of source.matchAll(CLEAR_BOUNDARY)) {
        const stop = m.index! + m[0].indexOf(m[1]!)
        if (!cutEnds.has(stop + 1) && !cutEnds.has(stop + 2)) missed++
      }
    }
  }
  return { cuts, wrong, missed }
}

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
const sentences = await wrongSentenceCuts()
const krMarkers = await wrongMarkers(KR_MARKERS)
const jaMarkers = await wrongMarkers(JA_MARKERS)
const ruMarkers = await wrongMarkers(RU_MARKERS)
const terms = termConsistencyCounts()
const val =
  1000 * testsFailed + 100 * checkErrors + corpus + 0.1 * sentences.wrong + 0.3 * sentences.missed +
  0.5 * (krMarkers?.wrong ?? 0) + 0.5 * (jaMarkers?.wrong ?? 0) + 0.5 * (ruMarkers?.wrong ?? 0)

console.log('---')
console.log(`val_score:          ${val.toFixed(6)}`)
console.log(`tests_failed:       ${testsFailed}`)
console.log(`check_errors:       ${checkErrors}`)
console.log(`corpus_penalties:   ${corpus.toFixed(6)}`)
console.log(`wrong_sentence_cuts: ${sentences.wrong} of ${sentences.cuts}`)
console.log(`missed_sentence_ends: ${sentences.missed}`)
console.log(`wrong_kr_markers:   ${krMarkers ? `${krMarkers.wrong} of ${krMarkers.lines}` : 'skipped'}`)
console.log(`wrong_ja_markers:   ${jaMarkers ? `${jaMarkers.wrong} of ${jaMarkers.lines}` : 'skipped'}`)
console.log(`wrong_ru_markers:   ${ruMarkers ? `${ruMarkers.wrong} of ${ruMarkers.lines}` : 'skipped'}`)
console.log(`term_consistency:   ${terms ? `${terms.inconsistent} of ${terms.terms} terms vary, ${terms.off} of ${terms.units} units off (${terms.files} files, report only)` : 'skipped'}`)

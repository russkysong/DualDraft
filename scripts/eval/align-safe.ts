/**
 * One-off: lay the parallel KO/EN KAIA SAFE drafts into DualDraft's two-column
 * grid (Korean left = source, English right = target). Reuses the app pipeline
 * verbatim, so the output is exactly what DualDraft would emit.
 *
 * Run: node_modules/.bin/tsx scripts/eval/align-safe.ts
 * ponytail: throwaway alignment script, not part of the app build.
 */
import { readFile, writeFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { extractParagraphs, paragraphsToBlocks } from '../../src/document-extract'
import { buildBilingualDoc } from '../../src/bilingual'

const DIR = '~/test2'
const KO_FILE = `${DIR}/초기투자액셀러레이터협회_SAFE 투자계약서 표준양식_20260120_DLG.docx`
const EN_FILE = `${DIR}/SAFE DLG (Eng) 2026-05-29-012012.docx`
const OUT_FILE = `${DIR}/SAFE DLG.kr-en.docx`

async function docxParagraphs(path: string): Promise<string[]> {
  const zip = await JSZip.loadAsync(await readFile(path))
  const xml = await zip.file('word/document.xml')!.async('string')
  return extractParagraphs(xml)
}

const ko = await docxParagraphs(KO_FILE)
const en = await docxParagraphs(EN_FILE)
console.log(`KO paragraphs: ${ko.length}`)
console.log(`EN paragraphs: ${en.length}`)
if (ko.length !== en.length) {
  throw new Error(`paragraph count mismatch: KO=${ko.length} EN=${en.length} (expected a clean 1:1 zip)`)
}

const blob = await buildBilingualDoc(
  paragraphsToBlocks(ko),
  { source: 'kr', target: 'en' },
  paragraphsToBlocks(en),
)
await writeFile(OUT_FILE, Buffer.from(await blob.arrayBuffer()))
console.log(`wrote ${OUT_FILE} (${ko.length} rows)`)

/** Build bilingual docx from private-preview e2e JSON pair files. */
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { buildBilingualDoc } from '../../src/bilingual.ts'
import { outputFileName } from '../../src/output-name.ts'
import JSZip from 'jszip'

const cache = join(homedir(), '.cache/dualdraft/nmt/private-preview')
const outDir = 'stages/03-verify/output/private-experimental-en-kr-build'
mkdirSync(outDir, { recursive: true })
const sources: string[] = JSON.parse(readFileSync(join(cache, 'e2e-sources.json'), 'utf8'))
const translations: string[] = JSON.parse(readFileSync(join(cache, 'e2e-hyps.json'), 'utf8'))
const blocks = sources.map((text) => ({ kind: 'paragraph' as const, text }))
const translatedBlocks = translations.map((text) => ({ kind: 'paragraph' as const, text }))
const pair = { source: 'en' as const, target: 'kr' as const }
const blob = await buildBilingualDoc(blocks, pair, translatedBlocks)
const buf = Buffer.from(await blob.arrayBuffer())
const name = outputFileName('private-preview-e2e', pair, 'translation')
const path = join(outDir, name)
writeFileSync(path, buf)
const zip = await JSZip.loadAsync(buf)
const xml = await zip.file('word/document.xml')!.async('string')
const format = {
  grid5002: /<w:gridCol w:w="5002"\/>/.test(xml),
  grid256: /<w:gridCol w:w="256"\/>/.test(xml),
  grid4999: /<w:gridCol w:w="4999"\/>/.test(xml),
  a4: /w:w="11906"/.test(xml) && /w:h="16838"/.test(xml),
  margins720: /<w:pgMar[^>]*w:top="720"/.test(xml),
}
const markerOk = translations[1]?.includes('⟦1⟧') === true
const emptyTargets = translations.filter((t, i) => sources[i].trim() && !t.trim()).length
writeFileSync(
  join(outDir, 'e2e-docx-audit.json'),
  JSON.stringify({ path, bytes: buf.length, format, markerOk, emptyTargets }, null, 2) + '\n',
)
console.log(JSON.stringify({ path, bytes: buf.length, format, markerOk, emptyTargets }, null, 2))

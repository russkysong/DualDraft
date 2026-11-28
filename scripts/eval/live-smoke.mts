/**
 * Live route-aware smoke test against the deployed translation engine.
 * Exercises every directed pair among kr/en/ru/jp without logging full output.
 * This is intentionally outside `npm test`: it needs network access and spends
 * a small amount of the public Workers AI allowance.
 */
import { hasPhraseLoop } from '../../functions/api/translate.ts'

const BASE = process.argv[2] ?? 'https://dualdraft.pages.dev'
const LANGS = ['kr', 'en', 'ru', 'jp'] as const
type Lang = (typeof LANGS)[number]

const SAMPLE: Record<Lang, string> = {
  kr: '이 문서는 번역 품질을 검토하기 위한 초안입니다. 반복되는 문장이나 빠진 내용이 없는지 확인해 주세요.',
  en: 'This document is a draft for reviewing translation quality. Please check that no sentences repeat or disappear.',
  ru: 'Этот документ является черновиком для проверки качества перевода. Убедитесь, что предложения не повторяются и не пропадают.',
  jp: 'この文書は翻訳品質を確認するための草案です。文の重複や欠落がないことを確認してください。',
}

interface Quality {
  primaryModel: string
  secondaryModel: string
  routes: { primary: number; secondary: number; floor: number }
  degraded: boolean
}

function targetScriptShare(text: string, target: Lang): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if (letters === 0) return 0
  const script = target === 'kr'
    ? text.match(/[가-힣ᄀ-ᇿ㄰-㆏]/g)?.length ?? 0
    : target === 'ru'
      ? text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0
      : target === 'jp'
        ? text.match(/[぀-ゟ゠-ヿㇰ-ㇿ一-鿿]/g)?.length ?? 0
        : text.match(/[A-Za-z]/g)?.length ?? 0
  return script / letters
}

let failed = 0
let primaryRoutes = 0
let secondaryRoutes = 0
let floorRoutes = 0
let slowestMs = 0
let primaryModel = ''
let secondaryModel = ''

for (const source of LANGS) {
  for (const target of LANGS) {
    if (source === target) continue
    const started = performance.now()
    const res = await fetch(`${BASE}/api/translate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts: [SAMPLE[source]], source, target }),
    })
    const elapsedMs = Math.round(performance.now() - started)
    slowestMs = Math.max(slowestMs, elapsedMs)
    if (!res.ok) {
      console.error(`${source}→${target} FAIL HTTP ${res.status}: ${await res.text()}`)
      failed++
      continue
    }

    const body = (await res.json()) as {
      translations?: string[]
      engine?: string
      quality?: Quality
    }
    const translation = body.translations?.[0] ?? ''
    const quality = body.quality
    const problems: string[] = []
    if (!translation.trim()) problems.push('EMPTY')
    if (hasPhraseLoop(translation)) problems.push('PHRASE_LOOP')
    if (targetScriptShare(translation, target) < (target === 'en' || target === 'ru' ? 0.55 : 0.35)) {
      problems.push('WRONG_SCRIPT')
    }
    if (!quality) {
      problems.push('NO_ROUTE_METADATA')
    } else {
      primaryModel ||= quality.primaryModel
      secondaryModel ||= quality.secondaryModel
      primaryRoutes += quality.routes.primary
      secondaryRoutes += quality.routes.secondary
      floorRoutes += quality.routes.floor
      if (quality.routes.floor > 0 || quality.degraded) problems.push('FLOOR_USED')
      if (quality.routes.primary + quality.routes.secondary + quality.routes.floor !== 1) {
        problems.push('ROUTE_COUNT')
      }
    }
    if (elapsedMs > 20_000) problems.push('TOO_SLOW')
    const verdict = problems.length ? `FAIL ${problems.join(',')}` : elapsedMs > 8_000 ? 'WARN slow' : 'ok'
    if (problems.length) failed++
    console.log(`${source}→${target} ${verdict} ${elapsedMs}ms route=${quality ? JSON.stringify(quality.routes) : 'unknown'}`)
  }
}

if (primaryRoutes === 0) {
  console.error('FAIL: the primary model served none of the 12 language directions')
  failed++
}

console.log(`models: primary=${primaryModel || 'unknown'} secondary=${secondaryModel || 'unknown'}`)
console.log(`routes: primary=${primaryRoutes} secondary=${secondaryRoutes} floor=${floorRoutes}; slowest=${slowestMs}ms`)
console.log(failed ? `${failed} live smoke checks failed` : 'all 12 language directions passed')
process.exit(failed ? 1 : 0)

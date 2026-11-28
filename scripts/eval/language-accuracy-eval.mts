/**
 * Language ACCURACY evaluation (not smoke): legal/contract fixtures through
 * the real /api/translate Workers path for all 12 kr/en/ru/jp directions.
 *
 * Usage: npx tsx scripts/eval/language-accuracy-eval.mts [baseUrl]
 * Writes: docs/language-accuracy-YYYYMMDD.md and /tmp/dualdraft-lang-accuracy.json
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { hasPhraseLoop, looksLikeAmountMagnitudeDrift, looksLikeCurrencyUnitDrift, looksLikePriorNoticeFlip } from '../../functions/api/translate.ts'

const BASE = process.argv[2] ?? 'https://dualdraft.pages.dev'
const LANGS = ['kr', 'en', 'ru', 'jp'] as const
type Lang = (typeof LANGS)[number]

/** Original short legal/contract snippets (2–4 sentences). Fake parties. */
const FIXTURES: Record<
  Lang,
  {
    id: string
    text: string
    /** Tokens that must survive translation (party / amount / date anchors). */
    mustKeep: string[]
  }
> = {
  en: {
    id: 'en-nda-payment',
    text:
      'This Non-Disclosure Agreement is entered into as of 15 March 2024 between Aurora Holdings Ltd. ("Disclosing Party") and Northbridge Analytics Inc. ("Receiving Party"). The Receiving Party shall pay a one-time confidentiality fee of USD 25,000 within thirty (30) days of the Effective Date. Either party may terminate this Agreement upon sixty (60) days\' prior written notice. Confidential Information excludes information that is or becomes publicly available through no fault of the Receiving Party.',
    mustKeep: ['15', '2024', '25,000', '30', '60', 'Aurora', 'Northbridge'],
  },
  kr: {
    id: 'kr-service-contract',
    text:
      '본 용역계약은 2024년 5월 2일 갑인 한빛솔루션 주식회사와 을인 미래데이터 주식회사 간에 체결된다. 갑은 을에게 계약금 금 일천오백만원(₩15,000,000)을 계약 체결일로부터 14일 이내에 지급하여야 한다. 을은 2024년 8월 31일까지 소프트웨어 납품을 완료하여야 하며, 지체 시 1일당 계약금액의 0.1%를 지체상금으로 지급한다. 본 계약의 준거법은 대한민국 법으로 한다.',
    mustKeep: ['2024', '5', '2', '15,000,000', '14', '8', '31', '0.1', '한빛', '미래데이터'],
  },
  ru: {
    id: 'ru-supply-agreement',
    text:
      'Настоящий договор поставки заключён 12 апреля 2024 года между ООО «ВостокТрейд» («Поставщик») и АО «СеверПром» («Покупатель»). Покупатель обязуется оплатить товар на сумму 3 450 000 (три миллиона четыреста пятьдесят тысяч) рублей в течение 20 (двадцати) банковских дней с даты подписания. Поставщик обязуется передать товар не позднее 30 июня 2024 года на склад Покупателя в г. Екатеринбурге. Споры подлежат рассмотрению в Арбитражном суде Свердловской области.',
    mustKeep: ['12', '2024', '3 450 000', '20', '30', 'июн', 'ВостокТрейд', 'СеверПром', 'Екатеринбург'],
  },
  jp: {
    id: 'jp-lease-clause',
    text:
      '本賃貸借契約は、2024年7月1日付で貸主である株式会社さくら不動産と借主である合同会社ブルーノートとの間で締結される。借主は、月額賃料壱百弐拾万円（¥1,200,000）を毎月末日までに貸主指定口座へ振り込むものとする。契約期間は2024年7月1日から2027年6月30日までの3年間とし、いずれの当事者も、90日前までに書面により解約の申入れをすることにより、本契約を中途解約することができる。本契約に関する紛争は東京地方裁判所を専属的合意管轄裁判所とする。',
    mustKeep: ['2024', '7', '1', '1,200,000', '2027', '6', '30', '90', 'さくら', 'ブルーノート', '東京'],
  },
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
  const script =
    target === 'kr'
      ? text.match(/[가-힣ᄀ-ᇿ㄰-㆏]/g)?.length ?? 0
      : target === 'ru'
        ? text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0
        : target === 'jp'
          ? text.match(/[぀-ゟ゠-ヿㇰ-ㇿ一-鿿]/g)?.length ?? 0
          : text.match(/[A-Za-z]/g)?.length ?? 0
  return script / letters
}

function missingAnchors(out: string, anchors: string[]): string[] {
  const norm = out.replace(/\s+/g, ' ')
  return anchors.filter((a) => {
    // Allow common numeric reformatting: 25,000 ↔ 25000 ↔ 25 000; ₩/USD stripped checks separately
    const compact = a.replace(/[,\s]/g, '')
    if (/^\d/.test(compact) || /\d/.test(a)) {
      const outDigits = norm.replace(/[^\d]/g, ' ')
      // Require the digit sequence to appear somewhere (ignoring separators)
      const needle = compact.replace(/\D/g, '')
      if (!needle) return !norm.includes(a)
      return !outDigits.replace(/\s+/g, '').includes(needle) && !norm.includes(a)
    }
    return !norm.includes(a)
  })
}

type Row = {
  source: Lang
  target: Lang
  fixtureId: string
  sourceText: string
  translation: string
  elapsedMs: number
  engine?: string
  quality?: Quality
  autoFlags: string[]
  missing: string[]
  scriptShare: number
}

const rows: Row[] = []
let failedHttp = 0

for (const source of LANGS) {
  for (const target of LANGS) {
    if (source === target) continue
    const fixture = FIXTURES[source]
    const started = performance.now()
    const res = await fetch(`${BASE}/api/translate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts: [fixture.text], source, target }),
    })
    const elapsedMs = Math.round(performance.now() - started)
    if (!res.ok) {
      failedHttp++
      const errText = await res.text()
      rows.push({
        source,
        target,
        fixtureId: fixture.id,
        sourceText: fixture.text,
        translation: '',
        elapsedMs,
        autoFlags: [`HTTP_${res.status}`, errText.slice(0, 200)],
        missing: fixture.mustKeep,
        scriptShare: 0,
      })
      console.error(`${source}→${target} HTTP ${res.status}`)
      // gentle backoff on rate limit
      if (res.status === 429) await new Promise((r) => setTimeout(r, 15_000))
      continue
    }
    const body = (await res.json()) as {
      translations?: string[]
      engine?: string
      quality?: Quality
    }
    const translation = body.translations?.[0] ?? ''
    const autoFlags: string[] = []
    if (!translation.trim()) autoFlags.push('EMPTY')
    if (hasPhraseLoop(translation)) autoFlags.push('PHRASE_LOOP')
    const share = targetScriptShare(translation, target)
    const minShare = target === 'en' || target === 'ru' ? 0.55 : 0.35
    if (share < minShare) autoFlags.push('WRONG_SCRIPT')
    if (body.quality?.routes.floor) autoFlags.push('FLOOR_USED')
    if (body.quality?.degraded) autoFlags.push('DEGRADED')
    // Bible edition bleed heuristics on legal text
    if (/the default Korean edition|공동번역|새번역|Синодальн|Новый русский перевод|Bible|성경|Библия/i.test(translation)) {
      autoFlags.push('BIBLE_EDITION_BLEED')
    }
    if (/^\s*(translation|перевод|번역|翻訳)\s*[:：]/i.test(translation)) {
      autoFlags.push('PREAMBLE')
    }
    if (translation.trim() && looksLikeAmountMagnitudeDrift(translation, fixture.text)) {
      autoFlags.push('AMOUNT_DRIFT')
    }
    if (translation.trim() && looksLikePriorNoticeFlip(translation, fixture.text)) {
      autoFlags.push('PRIOR_NOTICE_FLIP')
    }
    if (translation.trim() && looksLikeCurrencyUnitDrift(translation, fixture.text)) {
      autoFlags.push('CURRENCY_DRIFT')
    }
    const missing = missingAnchors(translation, fixture.mustKeep)
    if (missing.length) autoFlags.push(`MISSING_ANCHORS:${missing.join('|')}`)

    rows.push({
      source,
      target,
      fixtureId: fixture.id,
      sourceText: fixture.text,
      translation,
      elapsedMs,
      engine: body.engine,
      quality: body.quality,
      autoFlags,
      missing,
      scriptShare: share,
    })
    console.log(
      `${source}→${target} ${elapsedMs}ms flags=${autoFlags.length ? autoFlags.join(',') : 'none'} share=${share.toFixed(2)}`,
    )
    // Stay under public 30/min; one req per direction is fine, small pause anyway
    await new Promise((r) => setTimeout(r, 400))
  }
}

const stamp = new Date()
const ymd = stamp.toISOString().slice(0, 10).replace(/-/g, '')
const outJson = `/tmp/dualdraft-lang-accuracy.json`
writeFileSync(outJson, JSON.stringify({ base: BASE, generatedAt: stamp.toISOString(), fixtures: FIXTURES, rows }, null, 2))
console.log(`Wrote ${outJson} (${rows.length} rows, httpFails=${failedHttp})`)

// Offline self-test for the fixed regression set (no network). This is what
// CI runs (npm run regress:offline) and it is also picked up by npm test.
//
// It feeds the checker:
//   - the RECORDED outputs of the 2026-10-03 public run (legacy fixture), and
//   - the curated 2026-10-05 public regress drafts (judge inputs)
// and proves it flags the real drops + identical rows while no longer flagging
// the splitter-noise samples (heading / legitimate merge false positives).
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import {
  buildReport,
  checkRow,
  countSentences,
  engineFlags,
  isInlineHeading,
  normalize,
  sentencesPass,
  splitSentences,
  type Fixture,
  type RowObservation,
} from './regress/checks.mts'
import { finishRow, prepareRow } from './regress/app-shape.mts'

const HAS_RULES = existsSync(new URL('./regress/fixtures/contract-2026-10-03.en-kr.json', import.meta.url))
const load = (d: string) =>
  JSON.parse(readFileSync(new URL(`./regress/fixtures/contract-2026-10-03.${d}.json`, import.meta.url), 'utf8')) as Fixture
const enKr = HAS_RULES ? load('en-kr') : (null as unknown as Fixture)
const krEn = HAS_RULES ? load('kr-en') : (null as unknown as Fixture)
const rulesTest = (name: string, fn: () => void) =>
  test(name, { skip: HAS_RULES ? false : 'requires dualdraft-rules overlay (SEC fixtures)' }, fn)

const recorded = (f: Fixture) => new Map<number, RowObservation>(f.rows.map((r) => [r.id, { id: r.id, output: r.recorded }]))
const public05 = (f: Fixture) => {
  const rows = f.rows.filter((r) => r.recordedPublic2026_10_05 !== undefined)
  return {
    rows,
    obs: new Map<number, RowObservation>(rows.map((r) => [r.id, { id: r.id, output: r.recordedPublic2026_10_05! }])),
  }
}

rulesTest('fixture: 169 rows per direction, ids are the 1-based QA row numbers', () => {
  for (const f of [enKr, krEn]) {
    assert.equal(f.rows.length, 169)
    assert.deepEqual(f.rows.map((r) => r.id), Array.from({ length: 169 }, (_, i) => i + 1))
    for (const r of f.rows) assert.ok(r.source.trim() && r.recorded.trim(), `row ${r.id} empty`)
  }
  assert.equal(enKr.rows[0].source, 'Exhibit 10.51')
  assert.match(enKr.rows[3].source, /^This MASTER COMMERCIAL SERVICES AGREEMENT effectively dated/)
  assert.equal(enKr.rows[3].source.length, 635)
  assert.match(enKr.rows[159].source, /^IN WITNESS WHEREOF/)
  assert.equal(enKr.rows[168].source, 'Data Processing')
  assert.equal(enKr.rows[134].source, 'If to Syneos Health: | inVentiv Commercial Services, LLC')
  assert.equal(enKr.rows[163].source, 'Title: | CFO Deployment Solutions | Title: | CEO')
  assert.match(krEn.rows[26].source, /^1\.12\. "신요스 헬스 인력"은/)
})

rulesTest('fixture: KO→EN source is the EN→KO public output (round trip, row for row)', () => {
  for (let i = 0; i < 169; i++) assert.equal(normalize(krEn.rows[i].source), normalize(enKr.rows[i].recorded), `row ${i + 1}`)
})

rulesTest('fixture: identical-allowed rows each carry a reason; known failures are not exempt', () => {
  const allowed = enKr.rows.filter((r) => r.identicalAllowed !== undefined)
  assert.deepEqual(allowed.map((r) => r.id), [90, 136, 137, 140, 141, 144, 145, 148, 149, 150, 161])
  for (const r of allowed) assert.ok(r.identicalAllowed!.length > 20, `row ${r.id} reason too thin`)
  for (const k of [...enKr.knownFailures, ...krEn.knownFailures]) {
    assert.equal(load(k.id === 27 ? 'kr-en' : 'en-kr').rows[k.id - 1].identicalAllowed, undefined)
  }
})

rulesTest('fixture: 2026-10-05 public recordings cover real drops, identical rows, and splitter-noise samples', () => {
  const enCurated = enKr.rows.filter((r) => r.recordedPublic2026_10_05)
  const koCurated = krEn.rows.filter((r) => r.recordedPublic2026_10_05)
  assert.deepEqual(enCurated.filter((r) => r.judgeClass === 'real_drop').map((r) => r.id), [93])
  assert.deepEqual(enCurated.filter((r) => r.judgeClass === 'identical').map((r) => r.id), [4, 135, 164])
  assert.ok(enCurated.filter((r) => r.judgeClass === 'splitter_noise').length >= 10)
  assert.deepEqual(koCurated.filter((r) => r.judgeClass === 'real_drop').map((r) => r.id), [27, 32, 94, 120, 158])
  assert.ok(koCurated.filter((r) => r.judgeClass === 'splitter_noise').length >= 10)
  // No curated row is missing a judge class.
  for (const r of [...enCurated, ...koCurated]) assert.ok(r.judgeClass, `row ${r.id}`)
})

rulesTest('recorded 2026-10-03 run: check 1 passes; check 2 flags exactly EN→KO 4, 135, 164', () => {
  for (const f of [enKr, krEn]) assert.equal(buildReport(f, recorded(f)).summary.returned.status, 'PASS')
  const rep = buildReport(enKr, recorded(enKr))
  assert.equal(rep.summary.identical.status, 'FAIL')
  assert.deepEqual(rep.summary.identical.failingIds, [4, 135, 164])
  assert.equal(buildReport(krEn, recorded(krEn)).summary.identical.status, 'N/A')
})

rulesTest('recorded 2026-10-03 run: check 3 still flags KO→EN row 27 (known drop)', () => {
  const rep = buildReport(krEn, recorded(krEn))
  assert.ok(rep.summary.sentences.failingIds.includes(27))
  const r27 = rep.rows.find((r) => r.id === 27)!
  assert.match(r27.checks.sentences.detail ?? '', /proviso dropped|source 2 sentences/)
})

rulesTest('2026-10-05 public drafts: identical rows 4, 135, 164 still fail check 2', () => {
  const { rows, obs } = public05(enKr)
  const sub: Fixture = { ...enKr, rows }
  const rep = buildReport(sub, obs)
  assert.deepEqual(rep.summary.identical.failingIds, [4, 135, 164])
  for (const id of [4, 135, 164]) {
    const r = rows.find((x) => x.id === id)!
    assert.equal(normalize(r.recordedPublic2026_10_05!), normalize(r.source))
  }
})

rulesTest('2026-10-05 public drafts: all 6 real sentence drops still fail check 3', () => {
  for (const [f, ids] of [[enKr, [93]], [krEn, [27, 32, 94, 120, 158]]] as const) {
    const curated = f.rows.filter((r) => ids.includes(r.id))
    assert.equal(curated.length, ids.length)
    for (const row of curated) {
      assert.equal(row.judgeClass, 'real_drop')
      const res = checkRow(f, row, { id: row.id, output: row.recordedPublic2026_10_05! })
      assert.equal(res.checks.sentences.status, 'fail', `row ${row.id} should FAIL sentences: ${res.checks.sentences.detail}`)
    }
  }
})

rulesTest('2026-10-05 public drafts: splitter-noise samples no longer fail check 3', () => {
  for (const f of [enKr, krEn]) {
    const noise = f.rows.filter((r) => r.judgeClass === 'splitter_noise')
    assert.ok(noise.length >= 10, f.direction)
    for (const row of noise) {
      const res = checkRow(f, row, { id: row.id, output: row.recordedPublic2026_10_05! })
      assert.equal(
        res.checks.sentences.status,
        'pass',
        `row ${row.id} splitter_noise should PASS: ${res.checks.sentences.detail}`,
      )
    }
  }
})

rulesTest('negative control: the 2026-10-04 local fills of rows 4, 135, 164 and 27 pass checks 2 and 3', () => {
  const filled = [...enKr.rows, ...krEn.rows].filter((r) => r.localFill2026_10_04)
  assert.equal(filled.length, 4)
  for (const f of [enKr, krEn]) {
    for (const row of f.rows.filter((r) => r.localFill2026_10_04)) {
      const res = checkRow(f, row, { id: row.id, output: row.localFill2026_10_04! })
      assert.equal(res.checks.returned.status, 'pass', `row ${row.id}`)
      assert.notEqual(res.checks.identical.status, 'fail', `row ${row.id}`)
      assert.equal(res.checks.sentences.status, 'pass', `row ${row.id}: ${res.checks.sentences.detail}`)
    }
  }
})

rulesTest('recorded public run: check 4 is NOT EVALUATED (no response metadata) and the verdict is FAIL', () => {
  for (const f of [enKr, krEn]) {
    const rep = buildReport(f, recorded(f))
    assert.equal(rep.summary.engine.status, 'NOT EVALUATED')
    assert.equal(rep.verdict, 'FAIL')
  }
})

rulesTest('a clean live run of the recorded rows with local fills would pass checks 1-2 for EN→KO', () => {
  const obs = new Map<number, RowObservation>(
    enKr.rows.map((r) => [
      r.id,
      {
        id: r.id,
        output: r.localFill2026_10_04 ?? r.recorded,
        meta: {
          textsSent: 1,
          engine: 'workers-ai',
          quality: { routes: { primary: 1, secondary: 0, floor: 0 }, degraded: false },
        },
      },
    ]),
  )
  const rep = buildReport(enKr, obs)
  assert.equal(rep.summary.returned.status, 'PASS')
  assert.equal(rep.summary.identical.status, 'PASS')
  assert.equal(rep.summary.engine.status, 'PASS')
})

rulesTest('check 1: missing, errored and empty rows fail', () => {
  const row = enKr.rows[1]
  assert.equal(checkRow(enKr, row, { id: 2, output: null, error: 'HTTP 502 all_engines_failed' }).checks.returned.status, 'fail')
  assert.equal(checkRow(enKr, row, { id: 2, output: '   ' }).checks.returned.status, 'fail')
  const obs = recorded(enKr)
  obs.delete(2)
  const rep = buildReport(enKr, obs)
  assert.deepEqual(rep.summary.returned.failingIds, [2])
})

rulesTest('check 2: normalization is NFC + trim + collapsed whitespace; allowed rows need a reason', () => {
  assert.equal(normalize('  a \n\t b  '), 'a b')
  assert.equal(normalize('\u1100\u1161'), '\uAC00')
  const r4 = enKr.rows[3]
  const spaced = `  ${r4.source.replace(/ /g, '   ')}\n`
  assert.equal(checkRow(enKr, r4, { id: 4, output: spaced }).checks.identical.status, 'fail')
  const r145 = enKr.rows[144]
  const ok = checkRow(enKr, r145, { id: 145, output: 'K1V1C1' }).checks.identical
  assert.equal(ok.status, 'pass')
  assert.match(ok.detail!, /^identical, allowed: Canadian postal code/)
})

rulesTest('check 3 splitter + heading strip: Korean, decimals, headings, provisos, merges', () => {
  assert.deepEqual(splitSentences('특정한 정보는 제외되었습니다. 이는 중요하지 않기 때문입니다.'), [
    '특정한 정보는 제외되었습니다.',
    '이는 중요하지 않기 때문입니다.',
  ])
  assert.equal(countSentences('1.12. "신요스 헬스 인력"은 인력을 의미합니다.  명확히 말하면, 포함하지 않습니다.'), 2)
  assert.equal(countSentences('계약을 체결한다.본 계약은 유효하다.'), 2)
  assert.equal(countSentences('6.3.2.1. | [***].'), 0)
  assert.equal(countSentences('Fees are 0.5% under Section 6.3.2 of the Agreement.'), 1)
  assert.equal(countSentences('VBI Vaccines Inc. and inVentiv Co. signed at 222 Third St., Suite 2241.'), 1)
  assert.equal(countSentences('As defined in 42 C.F.R. § 1001.2, e.g. fraud, i.e. theft.'), 1)
  assert.equal(countSentences('Signed by Philip P. Moussally on the date.'), 1)
  assert.ok(isInlineHeading('Term .'))
  assert.ok(isInlineHeading('Data Use; De-Identification .'))
  assert.ok(isInlineHeading('해결.'))
  assert.ok(isInlineHeading('By Client .'))
  assert.equal(isInlineHeading('특정한 정보는 이 증거에서 제외되었습니다.'), false)
  // Heading strip: EN body count ignores "Term ."
  const headed = sentencesPass(
    'Term . This Agreement shall commence as of the Effective Date. Any Work Orders shall continue.',
    '이 계약은 유효일자부터 시작하여 5년 동안 지속된다. 이 계약의 만료일 현재 존재하는 작업 명령은 계속 적용된다.',
    'en',
  )
  assert.equal(headed.pass, true)
  assert.equal(headed.srcN, 2)
  // EN→KO real drop: count deficit after heading strip fails (no merge exception).
  const enDrop = sentencesPass(
    'Heading . First body sentence stays. Second body sentence is missing from the draft entirely.',
    '첫 번째 본문만 남는다.',
    'en',
  )
  assert.equal(enDrop.pass, false)
  // KO→EN merge of elaboration with (I)/(II) is allowed.
  const merge = sentencesPass(
    '특정한 정보는 제외되었습니다. 이는 (I) 중요하지 않으며 (II) 유해할 수 있기 때문입니다.',
    'Certain information was omitted, as it is (I) not material and (II) could be harmful.',
    'kr',
  )
  assert.equal(merge.pass, true)
  // KO→EN proviso drop is not allowed.
  const proviso = sentencesPass(
    '계열사가 Work Order를 체결할 수 있습니다. 다만, 그러한 Work Order는 이 계약의 조건에 따라야 합니다.',
    'Affiliates may enter into a Work Order.',
    'kr',
  )
  assert.equal(proviso.pass, false)
  assert.match(proviso.detail ?? '', /proviso/)
})

rulesTest('check 4: engineFlags reads fallback, floor, degraded, missing quality and silent passthrough', () => {
  const clean = { textsSent: 2, engine: 'workers-ai', quality: { routes: { primary: 1, secondary: 1, floor: 0 }, degraded: false } }
  assert.deepEqual(engineFlags(clean), [])
  assert.deepEqual(engineFlags({ ...clean, fallback: { from: 'deepl', reason: 'quota' } }), ['fallback={"from":"deepl","reason":"quota"}'])
  assert.deepEqual(engineFlags({ textsSent: 1, engine: 'workers-ai', quality: { routes: { primary: 0, secondary: 0, floor: 1 }, degraded: true } }), [
    'quality.routes.floor=1',
    'quality.degraded=true',
  ])
  assert.deepEqual(engineFlags({ textsSent: 8, engine: 'workers-ai', quality: { routes: { primary: 7, secondary: 0, floor: 0 }, degraded: false } }), [
    'routes total 7 < 8 texts sent (silent passthrough)',
  ])
  assert.deepEqual(engineFlags({ textsSent: 1, engine: 'workers-ai' }), ['quality metadata missing'])
})

rulesTest('runner request shape mirrors the app: marker stripped before send, re-attached after', () => {
  const p = prepareRow(krEn.rows[26].source)
  assert.equal(p.kind, 'send')
  if (p.kind !== 'send') return
  assert.equal(p.marker, '1.12.')
  assert.ok(p.body.startsWith('"신요스 헬스 인력"은'))
  assert.equal(finishRow(p, ' Body. '), '1.12. Body.')
  assert.deepEqual(prepareRow('1.'), { kind: 'passthrough', output: '1.' })
})

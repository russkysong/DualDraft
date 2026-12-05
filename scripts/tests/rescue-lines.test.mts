import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_SENTENCE_UNITS_PER_REQUEST, onRequestPost, splitRescueUnits } from '../../functions/api/translate.ts'
import { memoryKv } from './helpers/memory-kv.mts'

/** A 27-line checkbox schedule with almost no sentence stops, shaped like the
 * Insurance Minimums cell of a professional-services agreement. Synthetic. */
const COVERAGES = [
  'Commercial General Liability', 'Products and Completed Operations', 'Personal and Advertising Injury',
  'Automobile Liability', 'Hired and Non-Owned Auto', 'Umbrella or Excess Liability',
  "Workers' Compensation", "Employer's Liability", 'Professional Liability',
  'Errors and Omissions', 'Cyber Liability', 'Network Security and Privacy',
  'Media Liability', 'Crime and Fidelity', 'Third-Party Crime',
  'Property Insurance', 'Business Interruption', 'Inland Marine',
  'Pollution Liability', 'Directors and Officers', 'Employment Practices',
  'Fiduciary Liability', 'Kidnap and Ransom', 'Aviation Liability',
  'Marine Liability', 'Product Recall', 'Technology Errors and Omissions',
]
const KO = [
  '일반배상책임', '생산물 및 완성작업', '인격 및 광고 침해', '자동차배상책임', '임차 및 비소유 자동차',
  '포괄 또는 초과배상책임', '산재보상', '사용자배상책임', '전문직배상책임', '업무과실',
  '사이버배상책임', '네트워크 보안 및 개인정보', '미디어배상책임', '범죄 및 신원보증', '제3자 범죄',
  '재산보험', '기업휴지', '내륙운송', '오염배상책임', '임원배상책임', '고용관행',
  '수탁자배상책임', '납치 및 몸값', '항공배상책임', '해상배상책임', '제품회수', '기술 업무과실',
]
const SRC_LINES = COVERAGES.map((c, i) => `[ ] ${c}: $${(i + 1) * 100},000 per claim and in the aggregate`)
const KO_LINES = KO.map((c, i) => `[ ] ${c}: 청구당 및 총액 $${(i + 1) * 100},000`)
const SCHEDULE = ['Insurance Minimums. Provider will maintain the coverage checked below.', ...SRC_LINES].join('\n')
const SCHEDULE_KO = ['보험 최소 요건. 공급자는 아래에 표시된 보험을 유지한다.', ...KO_LINES].join('\n')

test('a multi-line unit packs whole lines into pieces inside the request budget', () => {
  const { units, joiners } = splitRescueUnits(SCHEDULE)
  assert.ok(units.length >= 2 && units.length <= MAX_SENTENCE_UNITS_PER_REQUEST, String(units.length))
  assert.equal(joiners.length, units.length - 1)
  for (const u of units) assert.ok(u.length <= 400, String(u.length))
  // Rejoining the source pieces gives the source back, line for line.
  assert.equal(units.map((u, k) => u + (joiners[k] ?? '')).join(''), SCHEDULE)
})

test('an overlong single line inside a list still splits by sentence', () => {
  const long = Array.from({ length: 8 }, (_, i) => `Clause ${i + 1} requires the provider to keep records for seven years.`).join(' ')
  const { units, joiners } = splitRescueUnits(`Schedule A\n${long}\nSchedule B`)
  assert.ok(units.length >= 3)
  assert.equal(units.map((u, k) => u + (joiners[k] ?? '')).join(''), `Schedule A\n${long}\nSchedule B`)
})

test('a unit without line breaks splits by sentence as before', () => {
  const { units, joiners } = splitRescueUnits('First sentence here. Second sentence here.')
  assert.deepEqual(units, ['First sentence here.', 'Second sentence here.'])
  assert.deepEqual(joiners, [' '])
  assert.deepEqual(splitRescueUnits('One sentence only.').units, [])
})

test('a long checkbox list that fails whole is rescued piece by piece with its lines intact', async () => {
  const byLine = new Map([...SCHEDULE.split('\n')].map((l, i) => [l, SCHEDULE_KO.split('\n')[i]!]))
  const ko = (text: string, sep: string) => text.split('\n').map((l) => byLine.get(l) ?? '').join(sep)
  const env = {
    RATE_LIMIT: memoryKv(),
    AI: {
      async run(model: string, input: { text?: string; messages?: { role: string; content: string }[] }) {
        const text = input.text ?? input.messages?.find((m) => m.role === 'user')?.content ?? ''
        // The whole schedule fails on every engine, as the real cell did
        // (timeout or truncation on a 2,000-char list).
        if (text === SCHEDULE) return model.includes('m2m100') ? { translated_text: '' } : { choices: [{ message: { content: '' } }] }
        // m2m100 drops line breaks; the prompted LLM keeps them on a short piece.
        if (model.includes('m2m100')) return { translated_text: ko(text, ' ') }
        return { choices: [{ message: { content: ko(text, '\n') }, finish_reason: 'stop' }] }
      },
    },
  }
  const res = await onRequestPost({
    request: new Request('https://dualdraft.test/api/translate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': 'rescue-lines' },
      body: JSON.stringify({ texts: [SCHEDULE], source: 'en', target: 'kr', mode: 'quality' }),
    }),
    env,
  } as never)
  assert.equal(res.status, 200)
  const body = (await res.json()) as { translations: string[]; quality: { routes: { floor: number }; degraded: boolean } }
  const out = body.translations[0]!
  assert.notEqual(out, SCHEDULE, 'fell back to passthrough')
  assert.equal(out.split('\n').length, SCHEDULE.split('\n').length)
  assert.equal(out.split('\n')[5], KO_LINES[4])
  assert.ok(body.quality.routes.floor >= 1 && body.quality.degraded)
})

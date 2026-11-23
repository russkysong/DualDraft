/**
 * Opt-in experimental EN→KR NMT routing (mocked child — no weights required for
 * protocol tests; identity tests use temp dirs / real cache when present).
 * Run: node --import tsx --test scripts/tests/experimental-en-ko-nmt.test.mts
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, it, afterEach } from 'node:test'
import { hasNmt, needsNmt } from '../fixtures/private-parts.mts'
import { PassThrough } from 'node:stream'
import { mkdtempSync, writeFileSync, rmSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DUALDRAFT_ENGINE_NO_LISTEN = '1'

// engine/nmt/ is private; without it every suite below is skipped.
const { PINNED_MODEL_ID, experimentalEnKoNmtEnabled, validatePinnedNmtIdentity } = hasNmt
  ? await import('../../engine/nmt/pinned.mts')
  : ({} as typeof import('../../engine/nmt/pinned.mts'))
const { NmtChildClient, NmtChildError, resetSharedNmtClientForTests } = hasNmt
  ? await import('../../engine/nmt/child.mts')
  : ({} as typeof import('../../engine/nmt/child.mts'))
const { usesExperimentalEnKoNmt, translateViaNmt } = await import('../../engine/server.mts')

const REAL_DIR = join(
  process.env.HOME || '',
  '.cache/dualdraft/nmt/opus-mt-tc-big-en-ko-ft-tokv3-data-v3-clean-plain-int8',
)

class MockChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
  exitCode: number | null = null
  constructor(private responder: (req: Record<string, unknown>) => object | 'crash' | null) {
    super()
    this.stdin.on('data', (buf: Buffer) => {
      for (const line of buf.toString('utf8').split('\n')) {
        if (!line.trim()) continue
        const req = JSON.parse(line) as Record<string, unknown>
        const resp = this.responder(req)
        if (resp === 'crash') {
          this.exitCode = 1
          this.emit('exit', 1, null)
          return
        }
        if (resp === null) continue
        this.stdout.write(JSON.stringify(resp) + '\n')
      }
    })
  }
  kill() {
    this.exitCode = 0
    this.emit('exit', 0, null)
  }
}

function mockSpawn(responder: ConstructorParameters<typeof MockChild>[0]) {
  return () => new MockChild(responder) as unknown as ReturnType<typeof import('node:child_process').spawn>
}

describe('experimental EN→KR opt-in flags', needsNmt, () => {
  afterEach(() => {
    delete process.env.DUALDRAFT_EXPERIMENTAL_EN_KO_NMT
    resetSharedNmtClientForTests()
  })

  it('defaults off', () => {
    assert.equal(experimentalEnKoNmtEnabled({}), false)
    assert.equal(usesExperimentalEnKoNmt('en', 'kr', {}), false)
  })

  it('enables only for en→kr when flag is 1', () => {
    const env = { DUALDRAFT_EXPERIMENTAL_EN_KO_NMT: '1' }
    assert.equal(experimentalEnKoNmtEnabled(env), true)
    assert.equal(usesExperimentalEnKoNmt('en', 'kr', env), true)
    assert.equal(usesExperimentalEnKoNmt('kr', 'en', env), false)
    assert.equal(usesExperimentalEnKoNmt('en', 'ru', env), false)
  })
})

describe('pinned NMT identity', needsNmt, () => {
  it('fails when artifacts are missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dd-nmt-empty-'))
    const r = validatePinnedNmtIdentity({ DUALDRAFT_NMT_DIR: dir })
    assert.equal(r.ok, false)
    if (!r.ok) assert.equal(r.code, 'nmt_artifact_missing')
    rmSync(dir, { recursive: true, force: true })
  })

  it('fails when model.bin hash mismatches pin', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dd-nmt-bad-'))
    for (const name of [
      'config.json',
      'source.spm',
      'target.spm',
      'source_vocabulary.json',
      'target_vocabulary.json',
      'model.bin',
    ]) {
      writeFileSync(join(dir, name), 'not-the-pinned-weights')
    }
    const r = validatePinnedNmtIdentity({ DUALDRAFT_NMT_DIR: dir })
    assert.equal(r.ok, false)
    if (!r.ok) assert.equal(r.code, 'nmt_identity_mismatch')
    rmSync(dir, { recursive: true, force: true })
  })

  it('accepts the pinned cache directory when present', { skip: !existsSync(join(REAL_DIR, 'model.bin')) }, () => {
    const r = validatePinnedNmtIdentity({ DUALDRAFT_NMT_DIR: REAL_DIR })
    assert.equal(r.ok, true)
    if (r.ok) assert.equal(r.modelId, PINNED_MODEL_ID)
  })

  for (const changed of ['config.json', 'source.spm', 'target.spm', 'source_vocabulary.json', 'target_vocabulary.json']) {
    it(`rejects mixed/tampered ${changed} even with correct model.bin`, { skip: !existsSync(join(REAL_DIR, 'model.bin')) }, () => {
      const dir = mkdtempSync(join(tmpdir(), 'dd-nmt-aux-'))
      try {
        for (const name of ['model.bin', 'config.json', 'source.spm', 'target.spm', 'source_vocabulary.json', 'target_vocabulary.json']) {
          if (name === changed) writeFileSync(join(dir, name), 'wrong-checkpoint-artifact')
          else symlinkSync(join(REAL_DIR, name), join(dir, name))
        }
        const r = validatePinnedNmtIdentity({ DUALDRAFT_NMT_DIR: dir })
        assert.equal(r.ok, false)
        if (!r.ok) assert.equal(r.code, 'nmt_identity_mismatch')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
})

describe('NmtChildClient with mocked spawn', needsNmt, () => {
  afterEach(() => {
    resetSharedNmtClientForTests()
  })

  it('all readiness callers wait for the Python health handshake',
    { skip: !existsSync(join(REAL_DIR, 'model.bin')) }, async () => {
      const tmp = mkdtempSync(join(tmpdir(), 'dd-nmt-startup-'))
      const serve = join(tmp, 'serve.py')
      writeFileSync(serve, '# mock\n')
      const child = new MockChild(() => null)
      const client = new NmtChildClient({
        env: { ...process.env, DUALDRAFT_NMT_DIR: REAL_DIR }, servePath: serve,
        spawnFn: () => child as unknown as ReturnType<typeof import('node:child_process').spawn>,
      })
      try {
        const first = client.ensureReady()
        let secondFinished = false
        const second = client.ensureReady().then(() => { secondFinished = true })
        await new Promise((resolve) => setImmediate(resolve))
        // Settle the promises even on failure so the regression leaves no timer behind.
        const premature = secondFinished || client.ready
        child.stdout.write(JSON.stringify({ ok: true, model: PINNED_MODEL_ID }) + '\n')
        await Promise.all([first, second])
        assert.equal(premature, false)
        assert.equal(client.ready, true)
      } finally {
        client.close()
        rmSync(tmp, { recursive: true, force: true })
      }
    })

  it('closes a timed-out stream so a late response cannot become another document',
    { skip: !existsSync(join(REAL_DIR, 'model.bin')) }, async () => {
      const tmp = mkdtempSync(join(tmpdir(), 'dd-nmt-timeout-'))
      const serve = join(tmp, 'serve.py')
      writeFileSync(serve, '# mock\n')
      const child = new MockChild((req) => req.op === 'health' ? { ok: true, model: PINNED_MODEL_ID } : null)
      const client = new NmtChildClient({
        env: { ...process.env, DUALDRAFT_NMT_DIR: REAL_DIR }, servePath: serve,
        spawnFn: () => child as unknown as ReturnType<typeof import('node:child_process').spawn>,
        requestMs: 30,
      })
      try {
        await client.ensureReady()
        const first = assert.rejects(() => client.translate(['first document']),
          (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_timeout')
        const second = assert.rejects(() => client.translate(['second document']),
          (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_closed')
        await Promise.all([first, second])
        assert.equal(client.ready, false)
        assert.notEqual(child.exitCode, null)
      } finally {
        client.close()
        rmSync(tmp, { recursive: true, force: true })
      }
    })

  it('ignores an old child exit after reconnecting',
    { skip: !existsSync(join(REAL_DIR, 'model.bin')) }, async () => {
      const tmp = mkdtempSync(join(tmpdir(), 'dd-nmt-reconnect-'))
      const serve = join(tmp, 'serve.py')
      writeFileSync(serve, '# mock\n')
      const oldChild = new MockChild((req) => req.op === 'health' ? { ok: true, model: PINNED_MODEL_ID } : null)
      oldChild.kill = () => {
        oldChild.exitCode = 0
        setTimeout(() => oldChild.emit('exit', 0, null), 50)
      }
      const newChild = new MockChild((req) => req.op === 'health'
        ? { ok: true, model: PINNED_MODEL_ID } : { translations: ['새 문서이다.'] })
      let starts = 0
      const client = new NmtChildClient({
        env: { ...process.env, DUALDRAFT_NMT_DIR: REAL_DIR }, servePath: serve,
        spawnFn: () => (++starts === 1 ? oldChild : newChild) as unknown as ReturnType<typeof import('node:child_process').spawn>,
        requestMs: 20,
      })
      try {
        await assert.rejects(() => client.translate(['old']), (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_timeout')
        await client.ensureReady()
        await new Promise((resolve) => setTimeout(resolve, 80))
        assert.equal(client.ready, true)
        assert.deepEqual(await client.translate(['new']), ['새 문서이다.'])
      } finally {
        client.close()
        rmSync(tmp, { recursive: true, force: true })
      }
    })

  it(
    'translates preserving order and length; rejects malformed length',
    { skip: !existsSync(join(REAL_DIR, 'model.bin')) },
    async () => {
      const tmp = mkdtempSync(join(tmpdir(), 'dd-nmt-mock-'))
      const serve = join(tmp, 'serve.py')
      writeFileSync(serve, '# mock\n')
      const env = { ...process.env, DUALDRAFT_NMT_DIR: REAL_DIR, DUALDRAFT_NMT_ID: PINNED_MODEL_ID }
      const texts = ['Hello ⟦1⟧.', 'Second.']
      const client = new NmtChildClient({
        env,
        servePath: serve,
        spawnFn: mockSpawn((req) => {
          if (req.op === 'health') return { ok: true, model: PINNED_MODEL_ID }
          const ts = req.texts as string[]
          return { translations: ts.map((t, i) => `KO${i}:${t.length}`), model: PINNED_MODEL_ID }
        }),
      })
      try {
        const out = await client.translate(texts)
        assert.deepEqual(
          out,
          texts.map((t, i) => `KO${i}:${t.length}`),
        )
        const bad = new NmtChildClient({
          env,
          servePath: serve,
          spawnFn: mockSpawn((req) => {
            if (req.op === 'health') return { ok: true, model: PINNED_MODEL_ID }
            return { translations: ['only-one'], model: PINNED_MODEL_ID }
          }),
        })
        try {
          await assert.rejects(
            () => bad.translate(['a', 'b']),
            (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_length_mismatch',
          )
        } finally {
          bad.close()
        }
      } finally {
        client.close()
        rmSync(tmp, { recursive: true, force: true })
      }
    },
  )

  it(
    'rejects in-flight request when child exits',
    { skip: !existsSync(join(REAL_DIR, 'model.bin')) },
    async () => {
      const tmp = mkdtempSync(join(tmpdir(), 'dd-nmt-crash-'))
      const serve = join(tmp, 'serve.py')
      writeFileSync(serve, '# mock\n')
      const env = { ...process.env, DUALDRAFT_NMT_DIR: REAL_DIR, DUALDRAFT_NMT_ID: PINNED_MODEL_ID }
      const client = new NmtChildClient({
        env,
        servePath: serve,
        spawnFn: mockSpawn((req) => {
          if (req.op === 'health') return { ok: true, model: PINNED_MODEL_ID }
          return 'crash'
        }),
      })
      try {
        await assert.rejects(
          () => client.translate(['a']),
          (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_child_exit',
        )
      } finally {
        client.close()
        rmSync(tmp, { recursive: true, force: true })
      }
    },
  )

  it(
    'rejects wrong model id from health',
    { skip: !existsSync(join(REAL_DIR, 'model.bin')) },
    async () => {
      const tmp = mkdtempSync(join(tmpdir(), 'dd-nmt-id-'))
      const serve = join(tmp, 'serve.py')
      writeFileSync(serve, '# mock\n')
      const env = { ...process.env, DUALDRAFT_NMT_DIR: REAL_DIR, DUALDRAFT_NMT_ID: PINNED_MODEL_ID }
      const client = new NmtChildClient({
        env,
        servePath: serve,
        spawnFn: mockSpawn((req) => {
          if (req.op === 'health') return { ok: true, model: 'wrong-model-id' }
          return { translations: [], model: 'wrong-model-id' }
        }),
      })
      try {
        await assert.rejects(
          () => client.ensureReady(),
          (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_identity_mismatch',
        )
      } finally {
        client.close()
        rmSync(tmp, { recursive: true, force: true })
      }
    },
  )
})

describe('translateViaNmt guards', needsNmt, () => {
  afterEach(() => resetSharedNmtClientForTests())

  for (const mode of ['fast', 'quality'] as const) {
    const rejected = [
      ['phrase loop', 'The buyer shall pay the invoice within 30 days.', '구매자는 청구서를 지급한다. '.repeat(12)],
      ['severe omission', 'The buyer shall pay within 30 days. The supplier shall deliver within 14 days. The buyer may reject damaged goods. The supplier must not disclose confidential information.', '구매자는 동의한다.'],
      ['missing rate', 'The rates are 3%, 5%, and 7%.', '세율은 3%와 7%이다.'],
      ['invented ellipsis', 'The buyer shall pay the invoice.', '구매자는 청구서를 지급하여야 한다. ...'],
      ['lost source ellipsis', 'The witness said, "I waited ... and then I left."', '증인은 "나는 기다렸다가 떠났다"고 말했다.'],
      ['missing placeholder', 'Party ⟦0⟧ shall notify Party ⟦1⟧.', '당사자 ⟦0⟧는 상대방에게 통지해야 한다.'],
      ['duplicated placeholder', 'Party ⟦0⟧ shall notify Party ⟦1⟧.', '당사자 ⟦0⟧는 당사자 ⟦1⟧와 당사자 ⟦1⟧에게 통지해야 한다.'],
    ]
    for (const [name, source, target] of rejected) {
      it(`${mode}: rejects ${name} instead of presenting a completed translation`, async () => {
        const client = { translate: async () => [target] } as unknown as InstanceType<typeof NmtChildClient>
        await assert.rejects(() => translateViaNmt([source], 'en', 'kr', mode, client),
          (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_guard_reject')
      })
    }

    const accepted = [
      ['ordinary draft', 'The buyer shall pay within 30 days.', '구매자는 30일 이내에 지급해야 한다.'],
      ['legitimate repetition', 'The witness spoke very very carefully.', '증인은 아주 아주 조심스럽게 말했다.'],
      ['source ellipsis', 'The witness said, "I waited ... and then I left."', '증인은 "기다렸다 … 그리고 떠났다"고 말했다.'],
      ['grouped amount', 'The buyer shall pay USD 12,500.', '구매자는 USD 12 500를 지급해야 한다.'],
      ['three grouped amounts', 'The buyer shall pay USD 1,250, USD 2,500, and USD 3,750.', '구매자는 USD 1250, USD 2500 및 USD 3750을 지급해야 한다.'],
      ['three space-grouped amounts', 'The buyer shall pay USD 1,250, USD 2,500, and USD 3,750.', '구매자는 USD 1 250, USD 2 500 및 USD 3 750을 지급해야 한다.'],
      ['space-grouped source currency', 'The buyer shall pay USD 12 500.', '구매자는 USD 12,500를 지급해야 한다.'],
      ['space-separated room identifiers', 'The room numbers are 150 151 and 152.', '방 번호는 150, 151 및 152이다.'],
      ['decimal amount', 'The buyer shall pay USD 12.50.', '구매자는 USD 12.50를 지급해야 한다.'],
      ['quoted content', '"The buyer shall pay."', '"구매자는 지급해야 한다."'],
      ['full placeholder clause', 'Party ⟦0⟧ shall notify Party ⟦1⟧.', '당사자 ⟦0⟧는 당사자 ⟦1⟧에게 통지해야 한다.'],
    ]
    for (const [name, source, target] of accepted) {
      it(`${mode}: preserves ${name}`, async () => {
        const client = { translate: async () => [target] } as unknown as InstanceType<typeof NmtChildClient>
        assert.deepEqual(await translateViaNmt([source], 'en', 'kr', mode, client), [target])
      })
    }
  }

  it('uses tokenizer-safe brackets and restores exact IDs without moving plain rows', async () => {
    const source = ['⟦0⟧ sends the signed receipt to ⟦1⟧ within 8 days.', 'Keep reference 003189.']
    const client = {
      translate: async (texts: string[]) => {
        assert.deepEqual(texts, ['[0] sends the signed receipt to [1] within 8 days.', source[1]])
        return ['[０]은 8일 이내에 [1]에게 서명된 영수증을 보낸다.', '참조 003189를 유지한다.']
      },
    } as unknown as InstanceType<typeof NmtChildClient>
    assert.deepEqual(await translateViaNmt(source, 'en', 'kr', 'quality', client),
      ['⟦0⟧은 8일 이내에 ⟦1⟧에게 서명된 영수증을 보낸다.', '참조 003189를 유지한다.'])
  })

  it('does not encode or guess labels when the source has a competing numeric bracket', async () => {
    for (const bracket of ['[0]', '［０］']) {
      const source = '⟦0⟧ refers to footnote ' + bracket + '.'
      const client = {
        translate: async (texts: string[]) => {
          assert.deepEqual(texts, [source])
          return ['[0]은 각주 [0]을 가리킨다.']
        },
      } as unknown as InstanceType<typeof NmtChildClient>
      await assert.rejects(() => translateViaNmt([source], 'en', 'kr', 'quality', client),
        (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_guard_reject')
    }
  })

  it('rejects a recovered label clause if the countersignature is lost', async () => {
    const client = {
      translate: async () => ['[0]은 서명된 원본을 보관해야 한다.'],
    } as unknown as InstanceType<typeof NmtChildClient>
    await assert.rejects(() => translateViaNmt(['⟦0⟧ shall retain the countersigned original.'], 'en', 'kr', 'quality', client),
      (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_guard_reject')
  })

  for (const mode of ['fast', 'quality'] as const) {
    it(`${mode}: retries only rejected strict thresholds in Quality and keeps the original row order`, async () => {
      const source = [
        'The penalty applies only if shipment is delayed by more than 26 days.',
        'Keep reference 003189.',
        'Storage fees apply only after more than 16 days of delay.',
      ]
      const calls: string[][] = []
      const client = {
        translate: async (texts: string[]) => {
          calls.push(texts)
          return calls.length === 1
            ? ['위약금은 선적이 26일 이상 지연된 경우에만 적용된다.', '참조 003189를 유지한다.', '보관료는 16일 이내에만 적용된다.']
            : ['위약금은 선적 지연이 26일을 초과한 경우에만 적용된다.', '보관료는 지연이 16일을 초과한 후에만 적용된다.']
        },
      } as unknown as InstanceType<typeof NmtChildClient>
      if (mode === 'fast') {
        await assert.rejects(() => translateViaNmt(source, 'en', 'kr', mode, client),
          (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_guard_reject')
        assert.equal(calls.length, 1)
      } else {
        assert.deepEqual(await translateViaNmt(source, 'en', 'kr', mode, client),
          ['위약금은 선적 지연이 26일을 초과한 경우에만 적용된다.', '참조 003189를 유지한다.', '보관료는 지연이 16일을 초과한 후에만 적용된다.'])
        assert.deepEqual(calls[1], [
          'The penalty applies only if shipment is delayed by a period exceeding 26 days.',
          'Storage fees apply only after the delay has exceeded 16 days.',
        ])
        assert.equal(calls.length, 2)
      }
    })
  }

  it('rejects a retry with a changed threshold or no explicit strict relationship', async () => {
    const source = 'The penalty applies only if shipment is delayed by more than 26 days.'
    for (const output of ['위약금은 선적이 27일을 초과한 경우에만 적용된다.', '선적이 지연되면 26일에 위약금을 지급한다.']) {
      let calls = 0
      const client = {
        translate: async () => [++calls === 1 ? '위약금은 선적이 26일 이상 지연된 경우에만 적용된다.' : output],
      } as unknown as InstanceType<typeof NmtChildClient>
      await assert.rejects(() => translateViaNmt([source], 'en', 'kr', 'quality', client),
        (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_guard_reject')
      assert.equal(calls, 2)
    }
  })

  it('accepts a countersignature expressed as signing by both parties', async () => {
    const client = {
      translate: async () => ['[0]은 양 당사자가 서명한 원본을 보관해야 한다.'],
    } as unknown as InstanceType<typeof NmtChildClient>
    assert.deepEqual(await translateViaNmt(['⟦0⟧ shall retain the countersigned original.'], 'en', 'kr', 'quality', client),
      ['⟦0⟧은 양 당사자가 서명한 원본을 보관해야 한다.'])
  })

  it('rejects an incorrect same-number threshold even if another clause has the strict marker', async () => {
    const source = 'The penalty applies only if shipment is delayed by more than 26 days. If inspection takes more than 26 days, submit a report.'
    let calls = 0
    const client = {
      translate: async () => [++calls === 1
        ? '위약금은 선적이 26일 이상 지연된 경우에만 적용된다. 검사가 26일 이상이면 보고서를 제출한다.'
        : '위약금은 선적이 26일 이내에 지연된 경우에만 적용된다. 검사가 26일을 초과하면 보고서를 제출한다.'],
    } as unknown as InstanceType<typeof NmtChildClient>
    await assert.rejects(() => translateViaNmt([source], 'en', 'kr', 'quality', client),
      (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_guard_reject')
    assert.equal(calls, 2)
  })

  it('polishes Korean calendar and label spacing without collapsing lines or references', async () => {
    const source = 'On 4 March 2027, ⟦0⟧ must send the signed copy to ⟦1⟧ within 7 days.\nKeep reference 008316.'
    const client = {
      translate: async () => ['2027 년 3 월 4 일에 [0] 은 서명된 사본을 7 일 이내에 [1] 로 보내야 한다.\n참조 008316을 유지한다.'],
    } as unknown as InstanceType<typeof NmtChildClient>
    assert.deepEqual(await translateViaNmt([source], 'en', 'kr', 'fast', client),
      ['2027년 3월 4일에 ⟦0⟧은 서명된 사본을 7일 이내에 ⟦1⟧로 보내야 한다.\n참조 008316을 유지한다.'])
  })

  it('preserves literal quotation spacing, demonstratives, and intentional multiple spaces', async () => {
    const source = 'Within 5 days, ⟦0⟧ shall show this contract and the words “Review ... 12 days”. Keep the 8-day record.'
    const client = {
      translate: async () => ['5 일 이내에 ⟦0⟧ 이 계약과 “검토 ... 12 일”이라는 문구를 보여야 한다. 8  일 기록을 유지한다.'],
    } as unknown as InstanceType<typeof NmtChildClient>
    assert.deepEqual(await translateViaNmt([source], 'en', 'kr', 'quality', client),
      ['5일 이내에 ⟦0⟧ 이 계약과 “검토 ... 12 일”이라는 문구를 보여야 한다. 8  일 기록을 유지한다.'])
  })

  it('leaves single quotes next to Hangul and apostrophes inside quoted names intact', async () => {
    const sources = [
      "The note reads 'Delivery ... within 5 days.'",
      "After 3 days, the note reads 'O'Neill ... within 5 days.'",
    ]
    const client = {
      translate: async () => [
        "메모에는'인도 ... 5 일 이내.'라고 적혀 있다.",
        "3 일 후 메모에는'O'Neill ... 5 일 이내.'라고 적혀 있다.",
      ],
    } as unknown as InstanceType<typeof NmtChildClient>
    assert.deepEqual(await translateViaNmt(sources, 'en', 'kr', 'quality', client), [
      "메모에는'인도 ... 5 일 이내.'라고 적혀 있다.",
      "3 일 후 메모에는'O'Neill ... 5 일 이내.'라고 적혀 있다.",
    ])
  })

  it('clarifies an exact-day sentence only with a matching comparison in the preceding sentence', async () => {
    const sources = [
      'Storage fees apply only after more than 23 days of delay. Exactly 23 days is excluded.',
      'Give notice at least 14 days before expiry. Exactly 14 days is permitted.',
      'It is permitted for exactly 14 days.',
      'The accounting period is 100 days. Exactly 23 days are excluded.',
    ]
    const client = {
      translate: async () => [
        '보관료는 지연이 23 일을 초과한 후에만 적용된다. 정확히 23 일 동안은 제외됩니다.',
        '만료 최소 14 일 전에 통지한다. 정확히 14 일 동안 허용됩니다.',
        '정확히 14 일 동안 허용됩니다.',
        '회계 기간은 100 일이다. 정확히 23 일 동안은 제외됩니다.',
      ],
    } as unknown as InstanceType<typeof NmtChildClient>
    assert.deepEqual(await translateViaNmt(sources, 'en', 'kr', 'quality', client), [
      '보관료는 지연이 23일을 초과한 후에만 적용된다. 정확히 23일인 경우는 제외됩니다.',
      '만료 최소 14일 전에 통지한다. 정확히 14일인 경우는 허용됩니다.',
      '정확히 14일 동안 허용됩니다.',
      '회계 기간은 100일이다. 정확히 23일 동안은 제외됩니다.',
    ])
  })

  it('smooths excess-duration phrasing after a guarded retry', async () => {
    const source = 'The penalty applies only if shipment is delayed by more than 26 days. Exactly 26 days is excluded.'
    let calls = 0
    const client = {
      translate: async () => [++calls === 1
        ? '위약금은 선적이 26일 이상 지연된 경우에만 적용된다. 정확히 26일은 제외된다.'
        : '위약금은 선적이 26 일을 초과하는 기간까지 지연된 경우에만 적용된다. 정확히 26 일 동안은 제외됩니다.'],
    } as unknown as InstanceType<typeof NmtChildClient>
    assert.deepEqual(await translateViaNmt([source], 'en', 'kr', 'quality', client),
      ['위약금은 선적이 26일을 초과해 지연된 경우에만 적용된다. 정확히 26일인 경우는 제외됩니다.'])
    assert.equal(calls, 2)
  })

  it(
    'does not return source text on empty NMT output',
    { skip: !existsSync(join(REAL_DIR, 'model.bin')) },
    async () => {
      const tmp = mkdtempSync(join(tmpdir(), 'dd-nmt-g-'))
      const serve = join(tmp, 'serve.py')
      writeFileSync(serve, '#\n')
      const env = { ...process.env, DUALDRAFT_NMT_DIR: REAL_DIR, DUALDRAFT_NMT_ID: PINNED_MODEL_ID }
      const client = new NmtChildClient({
        env,
        servePath: serve,
        spawnFn: mockSpawn((req) => {
          if (req.op === 'health') return { ok: true, model: PINNED_MODEL_ID }
          return { translations: [''], model: PINNED_MODEL_ID }
        }),
      })
      try {
        await assert.rejects(
          () => translateViaNmt(['The parties shall pay.'], 'en', 'kr', 'quality', client),
          (e: unknown) => e instanceof NmtChildError && e.code === 'nmt_guard_reject',
        )
      } finally {
        client.close()
        rmSync(tmp, { recursive: true, force: true })
      }
    },
  )
})

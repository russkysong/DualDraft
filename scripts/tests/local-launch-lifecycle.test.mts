import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  test(`local launcher forwards ${signal} and waits for its server`, { timeout: 10_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dd-launch-lifecycle-'))
    mkdirSync(join(dir, 'engine'))
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir')
    copyFileSync(join(ROOT, 'engine/launch.mjs'), join(dir, 'engine/launch.mjs'))
    const marker = join(dir, 'shutdown.txt')
    writeFileSync(join(dir, 'engine/server.mts'), `
      import { writeFileSync } from 'node:fs';
      for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
        writeFileSync(${JSON.stringify(marker)}, signal);
        process.exit(0);
      });
      console.log(process.pid);
      setInterval(() => {}, 1000);
    `)
    const proc = spawn(process.execPath, [join(dir, 'engine/launch.mjs')], { stdio: ['ignore', 'pipe', 'pipe'] })
    const lines = createInterface({ input: proc.stdout })
    let serverPid = 0
    try {
      const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(5000) })
      serverPid = Number(line)
      assert.ok(serverPid > 0)
      const exit = once(proc, 'exit')
      proc.kill(signal)
      await exit
      // A detached server must not survive the launcher's successful termination.
      assert.equal(readFileSync(marker, 'utf8'), signal)
      assert.throws(() => process.kill(serverPid, 0), { code: 'ESRCH' })
    } finally {
      lines.close()
      if (serverPid) { try { process.kill(serverPid, 'SIGKILL') } catch { /* already stopped */ } }
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
      rmSync(dir, { recursive: true, force: true })
    }
  })
}

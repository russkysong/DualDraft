// Node stand-in for src/qa-pattern-worker.ts: same job runner, worker_threads transport.
import { parentPort } from 'node:worker_threads'
import { runPatternJob, WORKER_READY, type PatternJob } from '../../src/qa-patterns.ts'

parentPort!.on('message', (job: PatternJob) => runPatternJob(job, (reply) => parentPort!.postMessage(reply)))
parentPort!.postMessage(WORKER_READY)

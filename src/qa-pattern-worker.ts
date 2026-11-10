/// <reference lib="webworker" />
// Web Worker entry for the review screen's pattern checks (see PatternRunner).
import { runPatternJob, WORKER_READY, type PatternJob } from './qa-patterns'

self.onmessage = (event: MessageEvent<PatternJob>) => runPatternJob(event.data, (reply) => self.postMessage(reply))
self.postMessage(WORKER_READY)

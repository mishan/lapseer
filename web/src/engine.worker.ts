import { type Job, run } from "./engine.js"

// One job at a time: the page ends this worker to stop one, and starts another.
self.onmessage = (e: MessageEvent<Job>) => postMessage(run(e.data))

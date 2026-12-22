import { abortError } from './errors.js'

/**
 * Per-source concurrency queue with optional minimum spacing. A source owns
 * one limiter instance; force/refresh never bypasses it.
 */
export function createLimiter({
  concurrency = 2,
  minIntervalMs = 0,
  now = Date.now,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
} = {}) {
  const queue = []
  let active = 0
  let timer = null
  let lastStart = -Infinity
  let disposed = false
  let scheduled = 0
  let completed = 0
  let rejected = 0

  function pump() {
    if (disposed || active >= concurrency) return
    if (!queue.length) return
    const wait = Math.max(0, lastStart + minIntervalMs - now())
    if (wait > 0) {
      if (!timer) timer = setTimeoutImpl(() => { timer = null; pump() }, wait)
      return
    }
    timer = null
    const job = queue.shift()
    if (job.signal?.aborted) {
      cleanup(job)
      rejected += 1
      job.reject(abortError())
      pump()
      return
    }
    active += 1
    lastStart = now()
    scheduled += 1
    Promise.resolve()
      .then(() => job.task())
      .then(
        (value) => { completed += 1; job.resolve(value) },
        (error) => { rejected += 1; job.reject(error) },
      )
      .finally(() => {
        active -= 1
        cleanup(job)
        pump()
      })
    pump()
  }

  function cleanup(job) {
    if (job.signal) job.signal.removeEventListener('abort', job.onAbort)
  }

  function schedule(task, { signal } = {}) {
    if (disposed || signal?.aborted) return Promise.reject(abortError(disposed ? 'limiter disposed' : '请求已取消'))
    return new Promise((resolve, reject) => {
      const job = { task, resolve, reject, signal }
      const remove = () => {
        const i = queue.indexOf(job)
        if (i >= 0) {
          queue.splice(i, 1)
          cleanup(job)
          rejected += 1
          reject(abortError())
        }
      }
      job.onAbort = remove
      if (signal) signal.addEventListener('abort', remove, { once: true })
      queue.push(job)
      pump()
    })
  }

  function dispose() {
    disposed = true
    if (timer) { clearTimeoutImpl(timer); timer = null }
    for (const job of queue.splice(0)) {
      cleanup(job)
      job.reject(abortError('limiter disposed'))
    }
  }

  function health() {
    return { concurrency, minIntervalMs, active, queued: queue.length, scheduled, completed, rejected, disposed }
  }

  return { schedule, dispose, health }
}

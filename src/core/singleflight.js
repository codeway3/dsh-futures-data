import { abortError } from './errors.js'

/**
 * Shared upstream execution with waiter-isolated cancellation.
 * The upstream controller is aborted only when the last active waiter cancels.
 */
export function createSingleFlight() {
  const entries = new Map()

  async function run(key, { signal } = {}, fn) {
    let entry = entries.get(key)
    if (!entry) {
      const controller = new AbortController()
      entry = { controller, waiters: 0, done: false }
      entries.set(key, entry)
      entry.promise = (async () => {
        try {
          return await fn(controller.signal)
        } finally {
          entry.done = true
          if (entries.get(key) === entry) entries.delete(key)
        }
      })()
    }

    entry.waiters += 1
    return await new Promise((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        if (signal) signal.removeEventListener('abort', onAbort)
      }
      const finish = (fn, value) => {
        if (settled) return
        settled = true
        cleanup()
        entry.waiters -= 1
        fn(value)
      }
      const onAbort = () => {
        finish(reject, abortError())
        if (entry.waiters === 0 && !entry.done) entry.controller.abort(signal.reason)
      }
      if (signal?.aborted) {
        onAbort()
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      entry.promise.then(
        (value) => finish(resolve, value),
        (error) => finish(reject, error),
      )
    })
  }

  function clear() {
    for (const entry of entries.values()) {
      if (!entry.done) entry.controller.abort(abortError('service disposed'))
    }
    entries.clear()
  }

  return { run, clear, size: () => entries.size }
}

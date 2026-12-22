import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryCache } from '../src/core/cache.js'
import { createSingleFlight } from '../src/core/singleflight.js'

test('cache fresh, stale and expiry', () => {
  let now = 1000
  const cache = createMemoryCache({ now: () => now, maxEntries: 2 })
  cache.set('a', 1, { ttlMs: 100, staleTtlMs: 500 })
  assert.deepEqual(cache.get('a'), { value: 1, stale: false, fetchedAt: 1000 })
  now = 1200
  assert.equal(cache.get('a', { allowStale: false }), null)
  assert.equal(cache.get('a').stale, true)
  now = 1600
  assert.equal(cache.get('a'), null)
})

test('single-flight isolates waiter cancellation', async () => {
  const sf = createSingleFlight()
  let release
  let upstreamAborted = false
  const gate = new Promise((resolve) => { release = resolve })
  let calls = 0
  const fn = async (signal) => {
    calls += 1
    signal.addEventListener('abort', () => { upstreamAborted = true })
    await gate
    return 'ok'
  }
  const ac1 = new AbortController()
  const p1 = sf.run('k', { signal: ac1.signal }, fn)
  const p2 = sf.run('k', {}, fn)
  ac1.abort()
  await assert.rejects(p1, (err) => err.name === 'AbortError')
  assert.equal(upstreamAborted, false)
  release()
  assert.equal(await p2, 'ok')
  assert.equal(calls, 1)
})

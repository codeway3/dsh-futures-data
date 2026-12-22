import test from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from '../src/engine.js'

test('legacy index fetch uses supplied AbortSignal and aborts upstream', async () => {
  const realFetch = globalThis.fetch
  let upstreamAborted = false
  globalThis.fetch = (url, { signal } = {}) => new Promise((resolve, reject) => {
    signal?.addEventListener('abort', () => {
      upstreamAborted = true
      const err = new Error('aborted')
      err.name = 'AbortError'
      reject(err)
    }, { once: true })
  })
  try {
    const engine = createEngine({ now: () => Date.parse('2026-12-19T12:00:00+08:00') })
    const ac = new AbortController()
    const pending = engine.getQuotes(['sh000300'], { market: 'index', signal: ac.signal })
    ac.abort()
    await assert.rejects(pending, (err) => err.name === 'AbortError')
    assert.equal(upstreamAborted, true)
    await engine.dispose()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('legacy source enters cooldown after three failures without hammering upstream', async () => {
  const realFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    return new Response('not found', { status: 404 })
  }
  try {
    const engine = createEngine({ now: () => 1790000000000 })
    for (let i = 0; i < 3; i += 1) {
      await assert.rejects(engine.getQuotes(['sh000300'], { market: 'index' }), (err) => err.code === 'UPSTREAM_HTTP')
    }
    const before = calls
    await assert.rejects(engine.getQuotes(['sh000300'], { market: 'index' }), (err) => err.code === 'RATE_LIMITED')
    assert.equal(calls, before)
    assert.ok(engine.getHealth().policies.sina?.cooldownUntil > 0)
    await engine.dispose()
  } finally {
    globalThis.fetch = realFetch
  }
})

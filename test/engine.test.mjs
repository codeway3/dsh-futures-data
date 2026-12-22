import test from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from '../src/engine.js'

function fakeFetch() {
  let calls = 0
  const fetchImpl = async (url) => {
    calls += 1
    const f = Array(18).fill('')
    f[0] = 'RB0'
    f[1] = '093000'
    f[2] = '3600'
    f[3] = '3630'
    f[4] = '3580'
    f[8] = '3610'
    f[10] = '3590'
    f[13] = '120000'
    f[14] = '345000'
    f[17] = '2026-12-18'
    const body = `var hq_str_nf_RB0="${f.join(',')}";`
    return new Response(body, { status: 200 })
  }
  return { fetchImpl, get calls() { return calls } }
}

test('getQuotes caches, force refreshes, and normalizes meta', async () => {
  const f = fakeFetch()
  const engine = createEngine({ fetchImpl: f.fetchImpl, now: () => 1790000000000 })
  const first = await engine.getQuotes(['rb0'])
  assert.equal(first.data[0].code, 'RB0')
  assert.equal(first.meta.source, 'sina')
  assert.equal(f.calls, 1)
  const second = await engine.getQuotes(['RB0'])
  assert.equal(second.meta.fromCache, true)
  assert.equal(f.calls, 1)
  const third = await engine.getQuotes(['RB0'], { force: true })
  assert.equal(third.meta.fromCache, false)
  assert.equal(f.calls, 2)
  await engine.dispose()
  await engine.dispose()
  assert.equal(engine.getHealth().disposed, true)
})

test('getMarketState requires code and market state exposes sessions', () => {
  const engine = createEngine({ now: () => Date.parse('2026-12-18T21:30:00+08:00') })
  assert.throws(() => engine.getMarketState({}), (err) => err.code === 'INVALID_REQUEST')
  const state = engine.getMarketState({ code: 'CM0' })
  assert.equal(state.code, 'CM0')
  assert.equal(state.session, 'night')
  assert.equal(state.isOpen, true)
  assert.equal(state.coverage.covered, true)
})

test('getMarketSession uses active universe and rejects unknown closePolicy', () => {
  const engine = createEngine({ now: () => Date.parse('2026-12-18T21:30:00+08:00') })
  const session = engine.getMarketSession({})
  assert.equal(session.scope, 'market')
  assert.equal(session.isOpen, true)
  assert.equal(session.session, 'night')
  assert.equal(session.closePolicy, 'market-1515')
  assert.throws(() => engine.getMarketSession({ closePolicy: 'other' }), (err) => err.code === 'INVALID_REQUEST')
})

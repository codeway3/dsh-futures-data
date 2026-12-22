import test from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from '../src/engine.js'
import { validateConfigInput } from '../src/config.js'

test('getQuotes index and foreign normalize namespaces and fields', async () => {
  const realFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async (url) => {
    calls += 1
    if (String(url).includes('list=s_sh000300')) {
      return new Response('var hq_str_s_sh000300="沪深300,3990.69,-1.84,-0.05,100,200";', { status: 200 })
    }
    if (String(url).includes('list=hf_S,')) {
      return new Response('var hq_str_hf_S="1269.83,0,0,0,0,0,04:59:59,1257.25,0,0,0,0,2026-12-18,美国大豆";', { status: 200 })
    }
    throw new Error(`unexpected ${url}`)
  }
  try {
    const engine = createEngine({ now: () => Date.parse('2026-12-19T12:00:00+08:00') })
    const index = await engine.getQuotes(['sh000300'], { market: 'index' })
    assert.equal(index.data[0].market, 'index')
    assert.equal(index.data[0].last, 3990.69)
    assert.equal(index.data[0].changePct, -0.05)
    const foreign = await engine.getQuotes(['hf_S'], { market: 'foreign' })
    assert.equal(foreign.data[0].market, 'foreign')
    assert.equal(foreign.data[0].last, 1269.83)
    assert.equal(foreign.data[0].prevClose, 1257.25)
    assert.ok(calls >= 2)
    await engine.dispose()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('getWarrantCodeMap and getEnergyRef expose envelopes and cache', async () => {
  const realFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async (url) => {
    calls += 1
    if (String(url).includes('RPT_FUTU_POSITIONCODE')) {
      return new Response(JSON.stringify({ result: { data: [{ TRADE_MARKET_CODE: '113', TRADE_CODE: 'M', TRADE_TYPE: '豆粕' }] } }), { status: 200 })
    }
    if (String(url).includes('hf_OIL')) {
      return new Response('var hq_str_hf_OIL="70.55,0";', { status: 200 })
    }
    if (String(url).includes('fx_susdcny')) {
      return new Response('var hq_str_fx_susdcny="12:00:00,7.12,7.11,7.13,7.14";', { status: 200 })
    }
    throw new Error(`unexpected ${url}`)
  }
  try {
    const engine = createEngine({ now: () => 1790000000000 })
    const map = await engine.getWarrantCodeMap()
    assert.equal(map.meta.source, 'eastmoney')
    assert.ok(map.data)
    const energy = await engine.getEnergyRef()
    assert.equal(energy.data.brent, 70.55)
    assert.equal(energy.data.usdcny, 7.12)
    await engine.dispose()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('Config standard schema validates and normalizes input', () => {
  const valid = validateConfigInput({ quoteTtlMs: 3000, limits: { eastmoneyMinIntervalMs: 0 } })
  assert.equal(valid.issues, undefined)
  assert.equal(valid.value.quoteTtlMs, 3000)
  const invalid = validateConfigInput({ requestTimeoutMs: -1, sources: { sina: 'yes' } })
  assert.ok(invalid.issues.length >= 2)
})

test('force bypasses freshness but still allows stale fallback and marks rows stale', async () => {
  const realFetch = globalThis.fetch
  let fail = false
  globalThis.fetch = async () => {
    if (fail) return new Response('down', { status: 404 })
    return new Response('var hq_str_s_sh000300="沪深300,3990.69,-1.84,-0.05,100,200";', { status: 200 })
  }
  try {
    const engine = createEngine({ now: () => 1790000000000 })
    const fresh = await engine.getQuotes(['sh000300'], { market: 'index' })
    assert.equal(fresh.meta.stale, false)
    fail = true
    const stale = await engine.getQuotes(['sh000300'], { market: 'index', force: true })
    assert.equal(stale.meta.stale, true)
    assert.equal(stale.meta.fromCache, true)
    assert.equal(stale.data[0].stale, true)
    assert.equal(stale.data[0].quality, 'stale')
    await assert.rejects(engine.getQuotes(['sh000300'], { market: 'index', force: true, allowStale: false }))
    await engine.dispose()
  } finally {
    globalThis.fetch = realFetch
  }
})

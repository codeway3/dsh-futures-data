import test from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from '../src/engine.js'
import { parseEastmoneyKlineJson, parseSinaKlineText } from '../src/pure/bars.js'

const NOW = Date.parse('2026-12-19T10:00:00+08:00')

function fixtureFetch() {
  let calls = 0
  const fetchImpl = async (url) => {
    calls += 1
    const text = String(url)
    if (text.includes('push2his.eastmoney.com')) {
      return new Response(JSON.stringify({
        data: {
          name: '螺纹钢加权',
          klines: [
            '2026-12-17,100,101,102,99,1000',
            '2026-12-18,101,103,104,100,1200',
          ],
        },
      }), { status: 200 })
    }
    if (text.includes('getFewMinLine')) {
      return new Response('var t=([{"d":"2026-12-18 09:00:00","o":"100","h":"102","l":"99","c":"101","v":"10","p":"20"},{"d":"2026-12-18 09:05:00","o":"101","h":"103","l":"100","c":"102","v":"11","p":"21"}]);', { status: 200 })
    }
    return new Response('var t=([{"d":"2026-12-17","o":"100","h":"102","l":"99","c":"101","v":"1000","p":"20"},{"d":"2026-12-18","o":"101","h":"103","l":"100","c":"102","v":"1200","p":"21"}]);', { status: 200 })
  }
  return { fetchImpl, get calls() { return calls } }
}

test('pure bar parsers handle Sina JSONP and Eastmoney klines', () => {
  assert.equal(parseSinaKlineText('var t=([{"d":"2026-12-18","o":"1","h":"2","l":"0.5","c":"1.5","v":"10"}]);')[0].close, 1.5)
  const em = parseEastmoneyKlineJson({ data: { klines: ['2026-12-18,1,2,3,0.5,10'] } })
  assert.equal(em.rows.length, 1)
  assert.equal(em.rows[0].source, 'eastmoney')
  assert.equal(em.rows[0].openInterest, null)
})

test('getDailyBars supports main and weighted series without fallback', async () => {
  const f = fixtureFetch()
  const engine = createEngine({ fetchImpl: f.fetchImpl, now: () => NOW, config: { limits: { eastmoneyMinIntervalMs: 0 } } })
  const main = await engine.getDailyBars({ code: 'RB0', series: 'main' })
  assert.equal(main.meta.source, 'sina')
  assert.equal(main.data.length, 2)
  assert.equal(main.data[0].series, 'main')
  assert.equal(main.data[1].finalized, true)
  assert.equal(main.data[1].seriesId, 'main:RB0:sina')
  const cached = await engine.getDailyBars({ code: 'RB0', series: 'main' })
  assert.equal(cached.meta.fromCache, true)
  assert.equal(f.calls, 1)

  const weighted = await engine.getDailyBars({ code: 'RB0', series: 'weighted' })
  assert.equal(weighted.meta.source, 'eastmoney')
  assert.equal(weighted.data[0].seriesId, 'weighted:RB0:eastmoney')
  assert.equal(weighted.data[0].openInterest, null)
  await assert.rejects(
    engine.getDailyBars({ code: 'CM0', series: 'weighted' }),
    (err) => err.code === 'CAPABILITY_UNAVAILABLE',
  )
  await engine.dispose()
})

test('weighted fetch errors fall back to the full-market provisional snapshot', async () => {
  const epoch = Math.floor(Date.parse('2026-12-22T07:00:00Z') / 1000)
  const fetchImpl = async (url) => {
    const text = String(url)
    if (text.includes('push2his.eastmoney.com')) throw new TypeError('fetch failed')
    if (text.includes('futsseapi.eastmoney.com/list/113')) {
      return new Response(JSON.stringify({ list: [{ dm: 'RB2605', o: 3000, h: 3010, l: 2990, p: 3005, ccl: 100, vol: 50, spsj: epoch }] }), { status: 200 })
    }
    if (text.includes('futsseapi.eastmoney.com/list/')) {
      return new Response(JSON.stringify({ list: [] }), { status: 200 })
    }
    throw new Error(`unexpected URL: ${text}`)
  }
  const engine = createEngine({ fetchImpl, now: () => NOW, config: { limits: { eastmoneyMinIntervalMs: 0 } } })
  const weighted = await engine.getDailyBars({ code: 'RB0', series: 'weighted' })
  assert.equal(weighted.data.length, 1)
  assert.equal(weighted.data[0].source, 'eastmoney-snapshot')
  assert.equal(weighted.data[0].close, 3005)
  assert.equal(weighted.meta.degraded, true)
  assert.match(weighted.meta.warnings.join(' '), /全市场快照/)
  await engine.dispose()
})

test('getDailyBars filters and getIntradayBars maps time to epoch', async () => {
  const f = fixtureFetch()
  const engine = createEngine({ fetchImpl: f.fetchImpl, now: () => NOW, config: { limits: { eastmoneyMinIntervalMs: 0 } } })
  const limited = await engine.getDailyBars({ code: 'RB0', series: 'main', from: '2026-12-18', limit: 1 })
  assert.deepEqual(limited.data.map((b) => b.date), ['2026-12-18'])
  const bars = await engine.getIntradayBars({ code: 'RB0', period: '5' })
  assert.equal(bars.meta.source, 'sina')
  assert.equal(bars.data.length, 2)
  assert.equal(bars.data[0].at, Date.parse('2026-12-18T09:00:00+08:00'))
  assert.equal(bars.data[0].period, '5')
  await assert.rejects(engine.getIntradayBars({ code: 'RB0', period: '7' }), (err) => err.code === 'INVALID_REQUEST')
  await engine.dispose()
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSnapshotLine, parseSnapshotText } from '../src/pure/quotes.js'

function commodityLine() {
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
  return `var hq_str_nf_RB0="${f.join(',')}";`
}

function cffexLine() {
  const f = Array(38).fill('')
  f[0] = '3650'
  f[1] = '3670'
  f[2] = '3640'
  f[3] = '3660'
  f[4] = '80000'
  f[6] = '90000'
  f[14] = '3655'
  f[36] = '2026-12-18'
  f[37] = '09:30:00'
  f.push('沪深300指数期货')
  return 'var hq_str_nf_IF0="' + f.join(',') + '";'
}

test('commodity snapshot fields normalize to canonical Quote', () => {
  const quote = parseSnapshotLine(commodityLine(), 1790000000000)
  assert.equal(quote.code, 'RB0')
  assert.equal(quote.market, 'futures')
  assert.equal(quote.last, 3610)
  assert.equal(quote.prevSettle, 3590)
  assert.equal(quote.open, 3600)
  assert.equal(quote.high, 3630)
  assert.equal(quote.low, 3580)
  assert.equal(quote.volume, 345000)
  assert.equal(quote.openInterest, 120000)
  assert.equal(quote.changePct, (20 / 3590) * 100)
  assert.ok(quote.quoteAt > 0)
  assert.equal(quote.tradingDay, '2026-12-18')
  assert.equal(quote.source, 'sina')
})

test('CFFEX field layout is detected and parsed', () => {
  const row = parseSnapshotText(cffexLine())[0]
  assert.equal(row.code, 'IF0')
  assert.equal(row.name, '沪深300指数期货')
  assert.equal(row.last, 3660)
  assert.equal(row.prevSettle, 3655)
  assert.equal(row.volume, 80000)
  assert.equal(row.openInterest, 90000)
  assert.equal(row.open, 3650)
  assert.ok(row.quoteAt > 0)
})

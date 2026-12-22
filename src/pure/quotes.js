/**
 * Pure Sina futures snapshot parser. The Host adapter and offline tools share
 * this module; it has no network or Cordis dependency.
 */
import { localDate } from './calendar.js'

export const decodeGb18030 = (buf) => {
  try {
    return new TextDecoder('gb18030').decode(buf)
  } catch {
    return Buffer.from(buf).toString('utf8')
  }
}

export function nullableNumber(v) {
  const s = String(v ?? '').trim()
  if (!s || s === '--') return null
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

export const num = (v) => nullableNumber(v) ?? 0

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const CLOCK_RE = /^\d{2}:\d{2}:\d{2}$/

export function parseQuoteTime(isCffex, f) {
  try {
    const date = String((isCffex ? f[36] : f[17]) || '').trim()
    let clock = String((isCffex ? f[37] : f[1]) || '').trim()
    if (!DATE_RE.test(date) || !clock) return null
    if (/^\d{6}$/.test(clock)) clock = `${clock.slice(0, 2)}:${clock.slice(2, 4)}:${clock.slice(4, 6)}`
    if (!CLOCK_RE.test(clock)) return null
    const t = Date.parse(`${date}T${clock}+08:00`)
    return Number.isFinite(t) ? t : null
  } catch {
    return null
  }
}

export function parseSnapshotLine(line, receivedAt = Date.now()) {
  const m = String(line).match(/var hq_str_nf_(\w+)="([^"]*)"/)
  if (!m) return null
  const code = m[1].toUpperCase()
  const f = m[2].split(',')
  if (f.length < 18) return null
  const head = String(f[0] || '').trim()
  const tail = String(f[f.length - 1] || '').trim()
  const cffex = head !== '' && Number.isFinite(Number(head)) && /[\u4e00-\u9fa5]/.test(tail)
  const last = nullableNumber(cffex ? f[3] : f[8])
  if (last === null || last === 0) return null
  const prevSettle = nullableNumber(cffex ? f[14] : f[10])
  const quoteAt = parseQuoteTime(cffex, f)
  const openInterest = nullableNumber(cffex ? f[6] : f[13])
  return {
    code,
    name: cffex ? tail : f[0] || code,
    market: 'futures',
    last,
    prevSettle,
    open: nullableNumber(cffex ? f[0] : f[2]),
    high: nullableNumber(cffex ? f[1] : f[3]),
    low: nullableNumber(cffex ? f[2] : f[4]),
    volume: nullableNumber(cffex ? f[4] : f[14]),
    openInterest,
    hold: openInterest, // legacy radar snapshot alias
    changePct: prevSettle && prevSettle > 0 ? ((last - prevSettle) / prevSettle) * 100 : null,
    quoteAt,
    receivedAt,
    tradingDay: quoteAt ? localDate(quoteAt) : null,
    stale: false,
    quality: 'ok',
    source: 'sina',
  }
}

export function parseSnapshotText(text, receivedAt = Date.now()) {
  const rows = []
  for (const line of String(text).split('\n')) {
    const row = parseSnapshotLine(line, receivedAt)
    if (row) rows.push(row)
  }
  return rows
}

/** Pure K-line parsers shared by Host and offline/standalone clients. */

function finite(v) {
  const n = Number(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

function parseJsonpArray(text) {
  const raw = String(text ?? '')
  const candidates = [
    [raw.indexOf('('), raw.lastIndexOf(')')],
    [raw.indexOf('['), raw.lastIndexOf(']')],
  ]
  for (const [start, end] of candidates) {
    if (start < 0 || end <= start) continue
    try {
      const value = JSON.parse(raw.slice(start + 1, end))
      if (Array.isArray(value)) return value
    } catch {
      // try the next envelope
    }
  }
  return null
}

/** Sina `getDailyKLine` / `getFewMinLine` JSONP envelope -> canonical raw bars. */
export function parseSinaKlineText(text) {
  const raw = parseJsonpArray(text)
  if (!raw) return []
  const rows = []
  for (const b of raw) {
    const date = String(b?.d ?? '').trim()
    const close = finite(b?.c)
    const open = finite(b?.o)
    const high = finite(b?.h)
    const low = finite(b?.l)
    if (!date || !(close > 0) || open === null || high === null || low === null) continue
    rows.push({
      date,
      open,
      high,
      low,
      close,
      volume: finite(b?.v),
      openInterest: finite(b?.p),
      source: 'sina',
    })
  }
  return rows
}

/** Split a Sina intraday `d` field into a Shanghai epoch-ms timestamp. */
export function parseSinaBarAt(dateText) {
  const text = String(dateText ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return Date.parse(`${text}T15:00:00+08:00`)
  const m = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/)
  if (!m) return null
  const at = Date.parse(`${m[1]}T${m[2]}:${m[3] ?? '00'}+08:00`)
  return Number.isFinite(at) ? at : null
}

/** Eastmoney push2his kline payload -> canonical raw bars. */
export function parseEastmoneyKlineJson(json) {
  const klines = json?.data?.klines
  const rows = []
  for (const line of Array.isArray(klines) ? klines : []) {
    const [date, o, c, h, l, v] = String(line).split(',')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const open = finite(o), close = finite(c), high = finite(h), low = finite(l)
    if (!(close > 0) || open === null || high === null || low === null) continue
    rows.push({ date, open, high, low, close, volume: finite(v), openInterest: null, source: 'eastmoney' })
  }
  return { name: json?.data?.name ?? null, rows }
}

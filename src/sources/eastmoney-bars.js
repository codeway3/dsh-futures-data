import crypto from 'node:crypto'
import { fetchWithTimeout } from '../core/http.js'
import { FuturesDataError } from '../core/errors.js'
import { parseEastmoneyKlineJson } from '../pure/bars.js'

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'
const FIELDS = 'f51,f52,f53,f54,f55,f56'
const TOKEN = 'fa5fd1943c7b386f172d6893dbfba10b'
const MARKET_IDS = { shfe: '113', dce: '114', czce: '115', gfex: '225', ine: '142' }
const pad2 = (n) => String(n).padStart(2, '0')
const hex = (n) => crypto.randomBytes(n).toString('hex').slice(0, n)
const digits = (n) => Array.from({ length: n }, () => crypto.randomInt(0, 10)).join('')
const chars = (n) => {
  const pool = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  return Array.from({ length: n }, () => pool[crypto.randomInt(0, pool.length)]).join('')
}

export function buildEastmoneyCookie(now = new Date()) {
  const day = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
  const time = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`
  const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`
  const ms = now.getTime()
  return `qgqp_b_id=${hex(32)}; st_pvi=${digits(14)}; st_si=${digits(14)}; st_sp=${encodeURIComponent(`${day} ${time}`)}; st_inirUrl=; st_sn=1; st_psi=${stamp}${digits(2)}-${digits(12)}-${digits(10)}; st_asi=delete; st_nvi=${chars(22)}; nid18=${hex(32)}; nid18_create_time=${ms}; gviem=${chars(25)}; gviem_create_time=${ms}`
}

export function eastmoneyWeightedUrl(varLower, begin = '0', end = '20500101') {
  const secid = `159.${varLower}fi`
  return `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&ut=${TOKEN}&klt=101&fqt=1&beg=${begin}&end=${end}&fields1=f1,f2,f3&fields2=${FIELDS}`
}

export function eastmoneyIndexUrl(symbol, limit = 6000) {
  const raw = String(symbol).toLowerCase()
  const apiSymbol = raw.replace(/^(sh|sz)/, '')
  const market = raw.startsWith('sh') ? 1 : 0
  return `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${market}.${apiSymbol}&ut=${TOKEN}&klt=101&fqt=0&lmt=${limit}&end=20500101&fields1=f1,f2,f3&fields2=${FIELDS}`
}

function easternDate(seconds) {
  const d = new Date((Number(seconds) || 0) * 1000 + 8 * 60 * 60 * 1000)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

/**
 * Eastmoney visitor-cookie session owned by one adapter instance.
 * Never module-level: multiple service instances/tests must not share cooldown state.
 */
export function createEastmoneyKlineSource({ fetchImpl, now = Date.now } = {}) {
  let session = null
  const newSession = () => ({ cookie: buildEastmoneyCookie(new Date(now())), at: now() })
  const headers = (varLower) => {
    if (!session) session = newSession()
    return {
      'user-agent': UA,
      referer: `https://quote.eastmoney.com/q/159.${varLower}.html`,
      accept: '*/*',
      'accept-language': 'zh-CN,zh;q=0.9',
      cookie: session.cookie,
    }
  }
  const dropSession = () => { session = null }
  async function fetchWeighted({ varLower, begin = '0', end = '20500101', signal, timeoutMs = 15_000 } = {}) {
    if (typeof fetchImpl !== 'function') throw new FuturesDataError('UPSTREAM_NETWORK', 'fetchImpl is not available', { source: 'eastmoney' })
    let lastError = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetchWithTimeout(fetchImpl, eastmoneyWeightedUrl(varLower, begin, end), {
          headers: headers(varLower),
          timeoutMs,
          signal,
        })
        if (!response.ok) throw new FuturesDataError('UPSTREAM_HTTP', `东财日线返回 HTTP ${response.status}`, { source: 'eastmoney', retryable: response.status === 429 || response.status >= 500 })
        let json = null
        try { json = await response.json() } catch { json = null }
        const parsed = parseEastmoneyKlineJson(json)
        if (parsed.rows.length) return { name: parsed.name || varLower, rows: parsed.rows }
        dropSession()
        if (attempt === 0) continue
        return { name: parsed.name || varLower, rows: [] }
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        lastError = error
        dropSession()
        if (attempt === 0) continue
      }
    }
    throw lastError instanceof FuturesDataError ? lastError : new FuturesDataError('UPSTREAM_NETWORK', `东财日线请求失败: ${lastError?.message ?? lastError}`, { source: 'eastmoney', retryable: true, cause: lastError })
  }
  async function fetchIndex({ symbol, limit = 6000, signal, timeoutMs = 15_000 } = {}) {
    if (typeof fetchImpl !== 'function') throw new FuturesDataError('UPSTREAM_NETWORK', 'fetchImpl is not available', { source: 'eastmoney' })
    let lastError = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetchWithTimeout(fetchImpl, eastmoneyIndexUrl(symbol, limit), {
          headers: headers('sh000300'),
          timeoutMs,
          signal,
        })
        if (!response.ok) throw new FuturesDataError('UPSTREAM_HTTP', `东财指数日线返回 HTTP ${response.status}`, { source: 'eastmoney', retryable: response.status === 429 || response.status >= 500 })
        let json = null
        try { json = await response.json() } catch { json = null }
        const parsed = parseEastmoneyKlineJson(json)
        if (parsed.rows.length) return { name: parsed.name || symbol, rows: parsed.rows }
        dropSession()
        if (attempt === 0) continue
        return { name: parsed.name || symbol, rows: [] }
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        lastError = error
        dropSession()
        if (attempt === 0) continue
      }
    }
    throw lastError instanceof FuturesDataError ? lastError : new FuturesDataError('UPSTREAM_NETWORK', `东财指数日线请求失败: ${lastError?.message ?? lastError}`, { source: 'eastmoney', retryable: true, cause: lastError })
  }
  /** Full-market snapshot => open-interest weighted provisional current bar for all varieties. */
  async function fetchMarketDaily({ markets = Object.values(MARKET_IDS), signal, timeoutMs = 20_000 } = {}) {
    if (typeof fetchImpl !== 'function') throw new FuturesDataError('UPSTREAM_NETWORK', 'fetchImpl is not available', { source: 'eastmoney' })
    const acc = new Map()
    const failedMarkets = []
    let latestDate = null
    for (const market of markets) {
      const list = []
      try {
        for (let page = 0; page < 4; page += 1) {
          const q = new URLSearchParams({
            orderBy: 'dm', sort: 'asc', pageIndex: String(page), pageSize: '500', _: String(now()),
          })
          const response = await fetchWithTimeout(fetchImpl, `https://futsseapi.eastmoney.com/list/${market}?${q}`, {
            headers: { 'user-agent': UA, referer: 'https://qhweb.eastmoney.com/', accept: '*/*' },
            timeoutMs,
            signal,
          })
          if (!response.ok) throw new FuturesDataError('UPSTREAM_HTTP', `futsseapi ${market} ${response.status}`, { source: 'eastmoney', retryable: response.status === 429 || response.status >= 500 })
          const json = await response.json()
          const rows = Array.isArray(json?.list) ? json.list : []
          list.push(...rows)
          if (rows.length < 500) break
        }
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        failedMarkets.push(`${market}:${String(error?.message || error)}`)
        continue
      }
      for (const row of list) {
        const m = /^([A-Za-z]{1,2})(\d{3,4})$/.exec(String(row?.dm || ''))
        if (!m) continue
        const variety = m[1].toUpperCase()
        const o = Number(row.o), h = Number(row.h), l = Number(row.l), c = Number(row.p), oi = Number(row.ccl)
        if (![o, h, l, c].every((n) => Number.isFinite(n) && n > 0) || !(oi > 0)) continue
        const date = easternDate(row.spsj || row.utime)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
        if (!acc.has(variety)) acc.set(variety, { date, oi: 0, o: 0, h: 0, l: 0, c: 0, v: 0 })
        const a = acc.get(variety)
        if (date > a.date) {
          Object.assign(a, { date, oi: 0, o: 0, h: 0, l: 0, c: 0, v: 0 })
        }
        if (date !== a.date) continue
        a.oi += oi; a.o += o * oi; a.h += h * oi; a.l += l * oi; a.c += c * oi; a.v += Number(row.vol) || 0
        if (!latestDate || date > latestDate) latestDate = date
      }
    }
    const bars = new Map()
    for (const [variety, a] of acc) {
      if (!(a.oi > 0)) continue
      bars.set(variety, { date: a.date, o: a.o / a.oi, h: a.h / a.oi, l: a.l / a.oi, c: a.c / a.oi, v: a.v, source: 'snapshot' })
    }
    return { bars, date: latestDate, failedMarkets }
  }
  return { fetchWeighted, fetchIndex, fetchMarketDaily, getSession: () => session }
}

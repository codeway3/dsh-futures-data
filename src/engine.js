import { createMemoryCache } from './core/cache.js'
import { createLimiter } from './core/limiter.js'
import { createSingleFlight } from './core/singleflight.js'
import { fetchWithTimeout } from './core/http.js'
import { FuturesDataError, invalidRequest, capabilityUnavailable } from './core/errors.js'
import { normalizeConfig, DEFAULT_CONFIG } from './config.js'
import { activeVarieties, findProduct, getCatalog, searchProducts } from './catalog.js'
import {
  calendarInfo, coverageFor, localDate, shanghaiParts, epochAtShanghai,
  tradingDayOfAt, previousTradingDayDate, closedTradingDayAt, closedTradingDayForCodeAt,
  isTradingDayDate, isBarFinalAt, barFinalMinutesOfCode, marketCloseMinutesOfCode,
  sessionWindowsOf, openSessionOf, isDayBreakAt,
} from './pure/calendar.js'
import { fetchSinaQuoteBatch } from './sources/sina-quotes.js'
import { fetchSinaDaily, fetchSinaIntraday } from './sources/sina-bars.js'
import { createEastmoneyKlineSource } from './sources/eastmoney-bars.js'
import { parseSinaBarAt } from './pure/bars.js'
import { runWithHttpContext } from './sources/basis-http.js'
import {
  indexQuotes as fetchIndexQuotes,
  sinaForeign as fetchSinaForeign,
  spotFutureTable,
  mysteelSunflowerSpot,
  warrantSeries,
  warrantCodeMap,
  brentDaily,
  fxDaily,
  scfisLatest,
  cffexNotices,
  energyRef,
  chinagrainNews,
  CHINAGRAIN_SECTIONS,
  jin10FlashNews,
  eastmoneyFuturesNews,
  sinaLiveNews,
} from './sources/basis-sources.js'
import { fetchOptionChain, fetchNearestOptionUnderlying } from './sources/options-sources.js'
import fs from 'node:fs'

const quoteKey = (code) => `quote:sina:${String(code).toUpperCase()}`
function optionCatalog() {
  return JSON.parse(fs.readFileSync(new URL('../data/options.json', import.meta.url), 'utf8')).products
}

function maxQuoteAt(rows) {
  let max = null
  for (const row of rows) if (row.quoteAt != null && (max == null || row.quoteAt > max)) max = row.quoteAt
  return max
}

function normalizeSourceError(error, source) {
  if (error instanceof FuturesDataError) return error
  if (error?.name === 'AbortError') return error
  const message = error?.message ?? String(error)
  if (error?.name === 'TimeoutError' || /timeout|超时/i.test(message)) {
    return new FuturesDataError('UPSTREAM_TIMEOUT', message, { source, retryable: true, cause: error })
  }
  if (/JSON|解析|格式|无法解析|返回不是|页面/.test(message)) {
    return new FuturesDataError('PARSE_ERROR', message, { source, cause: error })
  }
  return new FuturesDataError('UPSTREAM_NETWORK', message, { source, retryable: true, cause: error })
}

export function createEngine({ config = {}, fetchImpl = globalThis.fetch, now = Date.now, logger = null } = {}) {
  const cfg = normalizeConfig(config)
  const current = () => Number(now())
  const startedAt = current()
  const cache = createMemoryCache({ now: current, maxEntries: cfg.cacheMaxEntries })
  const singleFlight = createSingleFlight()
  const limiter = createLimiter({
    concurrency: cfg.limits.sinaQuotesConcurrency,
    minIntervalMs: cfg.limits.sinaQuotesMinIntervalMs,
    now: current,
  })
  const sinaKlineLimiter = createLimiter({
    concurrency: cfg.limits.sinaKlineConcurrency,
    minIntervalMs: 0,
    now: current,
  })
  const eastmoneyLimiter = createLimiter({
    concurrency: cfg.limits.eastmoneyConcurrency,
    minIntervalMs: cfg.limits.eastmoneyMinIntervalMs,
    now: current,
  })
  const eastmoneyKline = createEastmoneyKlineSource({ fetchImpl, now: current })
  const sourceStats = Object.fromEntries(
    ['sina', 'eastmoney', '100ppi', 'mysteel', 'frankfurter', 'sse', 'cffex', 'news', 'chinagrain', 'jin10'].map((source) => [
      source,
      { requests: 0, successes: 0, failures: 0, lastSuccessAt: null, lastError: null, cooldownUntil: null, rateLimited: 0 },
    ]),
  )
  const sourcePolicies = new Map()
  let disposed = false

  function log(level, message, fields = {}) {
    try {
      const writer = logger?.[level] ?? (level === 'warn' ? logger?.warning : null)
      writer?.(`futures-data: ${message} ${JSON.stringify(fields)}`)
    } catch {
      // Logging must never break data access.
    }
  }

  function ensureOpen() {
    if (disposed) throw new Error('futuresData client is disposed')
  }

  async function callLegacy(source, fn, { signal } = {}) {
    const policy = sourcePolicies.get(source) ?? { failures: 0, cooldownUntil: 0 }
    sourcePolicies.set(source, policy)
    if (current() < policy.cooldownUntil) {
      const err = new FuturesDataError('RATE_LIMITED', `${source} 连续失败，冷却中`, { source, retryable: true })
      throw err
    }
    try {
      const value = await runWithHttpContext({ fetchImpl, signal, timeoutMs: cfg.requestTimeoutMs }, fn)
      policy.failures = 0
      policy.cooldownUntil = 0
      return value
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      const normalized = normalizeSourceError(error, source)
      policy.failures += 1
      if (policy.failures >= 3) policy.cooldownUntil = current() + 60_000
      throw normalized
    }
  }

  async function getIndexQuotesImpl(codes, { allowStale = true, force = false, signal } = {}) {
    if (!Array.isArray(codes) || codes.length === 0) throw invalidRequest('getQuotes 需要非空代码数组')
    const unique = [...new Set(codes.map((c) => String(c).trim().replace(/^s_/i, '').toLowerCase()).filter(Boolean))]
    if (!unique.length) throw invalidRequest('getQuotes 代码无效')
    const key = `quotes:index:${unique.slice().sort().join(',')}`
    const hit = cache.get(key, { allowStale: true })
    let rows = null
    let fetched = false
    let requestError = null
    if (force || !hit || hit.stale) {
      try {
        const receivedAt = current()
        const raw = await singleFlight.run(key, { signal }, (upstreamSignal) => callLegacy('sina', () => fetchIndexQuotes(unique), { signal: upstreamSignal }))
        recordSource('sina', null)
        rows = raw.map((row) => ({
          code: String(row.symbol).toLowerCase(),
          name: row.name,
          market: 'index',
          last: row.last,
          prevSettle: null,
          open: null,
          high: null,
          low: null,
          volume: null,
          openInterest: null,
          change: row.change,
          changePct: row.changePct,
          quoteAt: null,
          receivedAt,
          tradingDay: localDate(receivedAt),
          stale: false,
          quality: 'ok',
          source: 'sina',
        }))
        fetched = true
        cache.set(key, rows, { ttlMs: cfg.quoteTtlMs, staleTtlMs: cfg.quoteStaleMs, fetchedAt: receivedAt })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        requestError = normalizeSourceError(error, 'sina')
        recordSource('sina', requestError)
      }
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      rows = hit.value
    } else if (!rows) rows = hit.value
    const byCode = new Map(rows.map((r) => [r.code, r]))
    const usedStale = Boolean(requestError && hit)
    const data = unique.map((code) => byCode.get(code)).filter(Boolean)
      .map((row) => usedStale ? { ...row, stale: true, quality: 'stale' } : row)
    const warnings = unique.filter((code) => !byCode.has(code)).map((code) => `新浪未返回指数 ${code}`)
    if (requestError) warnings.push(`上游失败，返回旧值: ${requestError.message}`)
    return {
      data,
      meta: { source: 'sina', market: 'index', asOf: null, fetchedAt: current(), stale: usedStale, fromCache: !fetched, degraded: warnings.length > 0, warnings },
    }
  }

  async function getForeignQuotesImpl(codes, { allowStale = true, force = false, signal } = {}) {
    if (!Array.isArray(codes) || codes.length === 0) throw invalidRequest('getQuotes 需要非空代码数组')
    const unique = [...new Set(codes.map((c) => String(c).trim().replace(/^hf_/i, '').toUpperCase()).filter(Boolean))]
    if (!unique.length) throw invalidRequest('getQuotes 代码无效')
    const key = 'quotes:foreign'
    const hit = cache.get(key, { allowStale: true })
    let rows = null
    let fetched = false
    let requestError = null
    if (force || !hit || hit.stale) {
      try {
        const receivedAt = current()
        const raw = await singleFlight.run(key, { signal }, (upstreamSignal) => callLegacy('sina', () => fetchSinaForeign(), { signal: upstreamSignal }))
        recordSource('sina', null)
        rows = raw.map((row) => {
          const quoteAt = Date.parse(row.at)
          return {
            code: String(row.code).toUpperCase(),
            name: row.name,
            market: 'foreign',
            last: row.last,
            prevSettle: null,
            prevClose: row.prevClose,
            open: null,
            high: null,
            low: null,
            volume: null,
            openInterest: null,
            change: row.prevClose ? row.last - row.prevClose : null,
            changePct: row.prevClose > 0 ? ((row.last - row.prevClose) / row.prevClose) * 100 : null,
            quoteAt: Number.isFinite(quoteAt) ? quoteAt : null,
            receivedAt,
            tradingDay: Number.isFinite(quoteAt) ? localDate(quoteAt) : null,
            stale: false,
            quality: 'ok',
            source: 'sina',
          }
        })
        fetched = true
        cache.set(key, rows, { ttlMs: cfg.quoteTtlMs, staleTtlMs: cfg.quoteStaleMs, fetchedAt: receivedAt })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        requestError = normalizeSourceError(error, 'sina')
        recordSource('sina', requestError)
      }
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      rows = hit.value
    } else if (!rows) rows = hit.value
    const byCode = new Map(rows.map((r) => [r.code, r]))
    const usedStale = Boolean(requestError && hit)
    const data = unique.map((code) => byCode.get(code)).filter(Boolean)
      .map((row) => usedStale ? { ...row, stale: true, quality: 'stale' } : row)
    const warnings = unique.filter((code) => !byCode.has(code)).map((code) => `新浪未返回外盘 ${code}`)
    if (requestError) warnings.push(`上游失败，返回旧值: ${requestError.message}`)
    const asOf = data.reduce((max, r) => (r.quoteAt != null && (max == null || r.quoteAt > max) ? r.quoteAt : max), null)
    return {
      data,
      meta: { source: 'sina', market: 'foreign', asOf, fetchedAt: current(), stale: usedStale, fromCache: !fetched, degraded: warnings.length > 0, warnings },
    }
  }

  function getCatalogInfo({ at = current() } = {}) {
    ensureOpen()
    return getCatalog(at)
  }

  function getCalendarInfo({ at = current() } = {}) {
    ensureOpen()
    return calendarInfo(at)
  }

  function getMarketState({ code, at = current() } = {}) {
    ensureOpen()
    if (!code) throw invalidRequest('getMarketState 需要 code；市场级日期使用 getCalendarInfo/getMarketSession')
    const product = findProduct(code)
    if (!product) throw invalidRequest(`未知期货品种代码: ${code}`)
    const canonicalCode = String(code).toUpperCase()
    const openSession = openSessionOf(canonicalCode, at)
    const coverage = coverageFor(at)
    const warnings = coverage.warning ? [coverage.warning] : []
    let phase = 'closed'
    if (openSession) phase = 'open'
    else if (isDayBreakAt(at)) phase = 'break'
    return {
      at,
      code: canonicalCode,
      tradingDay: tradingDayOfAt(at),
      previousTradingDay: previousTradingDayDate(localDate(at)),
      closedTradingDay: closedTradingDayForCodeAt(canonicalCode, at),
      isTradingDay: isTradingDayDate(localDate(at)),
      phase,
      session: openSession ?? 'none',
      sessionWindows: sessionWindowsOf(canonicalCode, at),
      isOpen: openSession !== null,
      closeAt: epochAtShanghai(localDate(at), marketCloseMinutesOfCode(canonicalCode)),
      nextOpenAt: null,
      barFinal: isBarFinalAt(canonicalCode, at),
      barFinalAt: epochAtShanghai(localDate(at), barFinalMinutesOfCode(canonicalCode)),
      settlementWindow: null,
      coverage,
      warnings,
    }
  }

  function getMarketSession({ at = current(), closePolicy = 'market-1515' } = {}) {
    ensureOpen()
    if (closePolicy !== 'market-1515') throw invalidRequest(`不支持的 closePolicy: ${closePolicy}`)
    const products = activeVarieties(at)
    let openKind = null
    for (const product of products) {
      const kind = openSessionOf(product.code, at)
      if (kind === 'night') { openKind = 'night'; break }
      if (kind === 'day') openKind = 'day'
    }
    const coverage = coverageFor(at)
    return {
      at,
      scope: 'market',
      tradingDay: tradingDayOfAt(at),
      previousTradingDay: previousTradingDayDate(localDate(at)),
      isOpen: openKind !== null,
      phase: openKind ? 'open' : isDayBreakAt(at) ? 'break' : 'closed',
      session: openKind ?? 'none',
      nextOpenAt: null,
      closedTradingDay: closedTradingDayAt(at, 15 * 60 + 15),
      closePolicy,
      coverage,
      warnings: coverage.warning ? [coverage.warning] : [],
    }
  }

  function getHealth() {
    return {
      service: 'dsh-futures-data',
      apiVersion: 1,
      startedAt,
      disposed,
      cache: cache.health(),
      limiter: limiter.health(),
      limiters: {
        sinaQuotes: limiter.health(),
        sinaKline: sinaKlineLimiter.health(),
        eastmoney: eastmoneyLimiter.health(),
      },
      policies: Object.fromEntries([...sourcePolicies.entries()].map(([name, p]) => [name, { ...p }])),
      inFlight: singleFlight.size(),
      sources: sourceStats,
      config: {
        quoteTtlMs: cfg.quoteTtlMs,
        quoteStaleMs: cfg.quoteStaleMs,
        quoteBatchSize: cfg.quoteBatchSize,
        dailyBarTtlMs: cfg.dailyBarTtlMs,
        dailyBarStaleMs: cfg.dailyBarStaleMs,
        intradayBarTtlMs: cfg.intradayBarTtlMs,
        intradayBarStaleMs: cfg.intradayBarStaleMs,
        limits: cfg.limits,
        sources: cfg.sources,
        defaults: DEFAULT_CONFIG,
      },
    }
  }

  async function getQuotes(codes, { market = 'futures', allowStale = true, force = false, signal } = {}) {
    ensureOpen()
    if (market === 'index' || market === 'foreign') {
      if (!cfg.sources.sina) throw capabilityUnavailable('新浪来源已在配置中关闭', 'sina')
      return market === 'index'
        ? await getIndexQuotesImpl(codes, { allowStale, force, signal })
        : await getForeignQuotesImpl(codes, { allowStale, force, signal })
    }
    if (!Array.isArray(codes) || codes.length === 0) throw invalidRequest('getQuotes 需要非空代码数组')
    if (market !== 'futures') throw invalidRequest(`不支持的行情市场: ${market}`)
    if (!cfg.sources.sina) throw capabilityUnavailable('新浪来源已在配置中关闭', 'sina')
    if (typeof fetchImpl !== 'function') throw new FuturesDataError('UPSTREAM_NETWORK', 'fetchImpl 不可用', { source: 'sina' })
    const unique = [...new Set(codes.map((c) => String(c).trim().toUpperCase()).filter(Boolean))]
    if (unique.length === 0) throw invalidRequest('getQuotes 代码无效')

    const fresh = new Map()
    const stale = new Map()
    const toFetch = []
    for (const code of unique) {
      if (signal?.aborted) { const err = new Error('请求已取消'); err.name = 'AbortError'; throw err }
      const hit = cache.get(quoteKey(code), { allowStale: true })
      if (!force && hit && !hit.stale) fresh.set(code, hit.value)
      else {
        if (hit) stale.set(code, hit.value)
        toFetch.push(code)
      }
    }

    const warnings = []
    let fetched = false
    let requestError = null
    if (toFetch.length) {
      const sortCodes = [...toFetch].sort()
      try {
        const result = await singleFlight.run(`quotes:${sortCodes.join(',')}`, { signal }, async (upstreamSignal) => {
          const rows = []
          const missing = []
          let receivedAt = current()
          for (let i = 0; i < sortCodes.length; i += cfg.quoteBatchSize) {
            const batch = sortCodes.slice(i, i + cfg.quoteBatchSize)
            const out = await limiter.schedule(
              () => fetchSinaQuoteBatch(batch, { fetchImpl, signal: upstreamSignal, timeoutMs: cfg.requestTimeoutMs, now: current }),
              { signal: upstreamSignal },
            )
            rows.push(...out.rows)
            missing.push(...out.missing)
            receivedAt = Math.max(receivedAt, out.receivedAt)
          }
          return { rows, missing, receivedAt }
        })
        fetched = true
        sourceStats.sina.requests += 1
        sourceStats.sina.successes += 1
        sourceStats.sina.lastSuccessAt = current()
        for (const row of result.rows) {
          cache.set(quoteKey(row.code), row, { ttlMs: cfg.quoteTtlMs, staleTtlMs: cfg.quoteStaleMs, fetchedAt: current() })
          fresh.set(row.code.toUpperCase(), row)
        }
        for (const code of result.missing) warnings.push(`新浪未返回 ${code}`)
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        requestError = normalizeSourceError(error, 'sina')
        sourceStats.sina.requests += 1
        sourceStats.sina.failures += 1
        sourceStats.sina.lastError = requestError?.message ?? String(requestError)
      }
    }

    if (requestError) {
      if (!allowStale) throw requestError
      if (stale.size === 0) throw requestError
      warnings.push(`上游失败，返回旧值: ${requestError.message}`)
    }
    const data = unique
      .map((code) => {
        if (fresh.has(code)) return fresh.get(code)
        if (stale.has(code)) return { ...stale.get(code), stale: true, quality: 'stale' }
        return null
      })
      .filter(Boolean)
    const usedStale = data.some((row) => row.stale)
    return {
      data,
      meta: {
        source: 'sina',
        asOf: maxQuoteAt(data),
        fetchedAt: current(),
        stale: usedStale,
        fromCache: !fetched,
        degraded: usedStale || warnings.length > 0,
        warnings,
      },
    }
  }

  function recordSource(source, error = null) {
    const stat = sourceStats[source]
    if (!stat) return
    stat.requests += 1
    if (error) {
      stat.failures += 1
      stat.lastError = error?.message ?? String(error)
      log('warn', 'source request failed', { source, code: error?.code ?? null, message: stat.lastError })
    } else {
      stat.successes += 1
      stat.lastSuccessAt = current()
    }
  }

  async function getDailyBars({
    code, series, from, to, limit, finalizedOnly = false, allowStale = true, force = false, signal,
  } = {}) {
    ensureOpen()
    if (!code) throw invalidRequest('getDailyBars 需要 code')
    if (!series) throw invalidRequest('getDailyBars 需要 series（weighted/main）')
    const upper = String(code).trim().toUpperCase()
    const product = series === 'index' ? null : findProduct(upper)
    if (series !== 'index' && !product) throw invalidRequest(`未知期货品种代码: ${code}`)
    let source
    if (series === 'main') source = 'sina'
    else if (series === 'weighted') {
      if (product.variety === 'CM') {
        throw capabilityUnavailable('东财暂无瓦楞原纸加权指数（159.cmfi 实为化工板块），等待加权历史', 'eastmoney')
      }
      source = 'eastmoney'
    } else if (series === 'index') {
      if (!/^(sh|sz)\d{6}$/i.test(upper)) throw invalidRequest('指数日线 code 应类似 sh000300 / sz399001')
      source = 'eastmoney'
    } else {
      throw invalidRequest(`不支持的 series: ${series}`)
    }
    if (source === 'sina' && !cfg.sources.sina) throw capabilityUnavailable('新浪来源已在配置中关闭', 'sina')
    const key = `daily:${series}:${source}:${upper}`
    const hit = cache.get(key, { allowStale: true })
    let rows = null
    let fetched = false
    let requestError = null
    const fallbackWarnings = []

    if (force || !hit || hit.stale) {
      try {
        const result = await singleFlight.run(key, { signal }, async (upstreamSignal) => {
          if (source === 'sina') {
            return await sinaKlineLimiter.schedule(
              () => fetchSinaDaily({ code: upper, fetchImpl, signal: upstreamSignal, timeoutMs: cfg.requestTimeoutMs }),
              { signal: upstreamSignal },
            )
          }
          if (series === 'index') {
            return await eastmoneyLimiter.schedule(
              () => eastmoneyKline.fetchIndex({
                symbol: upper,
                signal: upstreamSignal,
                timeoutMs: cfg.requestTimeoutMs,
              }),
              { signal: upstreamSignal },
            )
          }
          let weighted = null
          let weightedError = null
          try {
            weighted = await eastmoneyLimiter.schedule(
              () => eastmoneyKline.fetchWeighted({
                varLower: product.variety.toLowerCase(),
                signal: upstreamSignal,
                timeoutMs: cfg.requestTimeoutMs,
              }),
              { signal: upstreamSignal },
            )
          } catch (error) {
            if (error?.name === 'AbortError') throw error
            weightedError = error
          }
          let rowsWithFallback = weighted?.rows ?? []
          let fallbackWarning = null
          if (!rowsWithFallback.length) {
            try {
              const marketSnapshot = (await getEastmoneyMarketSnapshot({ signal: upstreamSignal })).data
              const provisional = marketSnapshot.bars.get(product.variety)
              if (provisional) {
                rowsWithFallback = [{
                  date: provisional.date,
                  open: provisional.o,
                  high: provisional.h,
                  low: provisional.l,
                  close: provisional.c,
                  volume: provisional.v ?? null,
                  openInterest: null,
                  source: 'eastmoney-snapshot',
                }]
                fallbackWarning = weightedError
                  ? `东财加权日线失败，使用全市场快照聚合的暂定值: ${weightedError.message}`
                  : '东财加权日线为空，使用全市场快照聚合的暂定值'
              }
            } catch (fallbackError) {
              if (fallbackError?.name === 'AbortError') throw fallbackError
              if (weightedError) throw weightedError
            }
          }
          if (!rowsWithFallback.length && weightedError) throw weightedError
          return { name: weighted?.name ?? product.name, rows: rowsWithFallback, fallbackWarning }
        })
        fetched = true
        recordSource(source, null)
        const rawRows = Array.isArray(result) ? result : result?.rows ?? []
        if (result?.fallbackWarning) fallbackWarnings.push(result.fallbackWarning)
        const today = localDate(current())
        const finalNow = isBarFinalAt(upper || 'IF0', current())
        rows = rawRows.map((b) => ({
          code: upper,
          date: b.date,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume ?? null,
          openInterest: b.openInterest ?? null,
          source: b.source ?? source,
          series,
          seriesId: `${series}:${upper}:${source}`,
          adjusted: false,
          finalized: b.date < today || (b.date === today && finalNow),
        }))
        cache.set(key, rows, { ttlMs: cfg.dailyBarTtlMs, staleTtlMs: cfg.dailyBarStaleMs, fetchedAt: current() })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        requestError = normalizeSourceError(error, source)
        recordSource(source, requestError)
      }
    }

    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      rows = hit.value
    } else if (!rows) {
      rows = hit.value
    }
    let data = Array.isArray(rows) ? [...rows] : []
    if (from) data = data.filter((b) => b.date >= from)
    if (to) data = data.filter((b) => b.date <= to)
    if (finalizedOnly) data = data.filter((b) => b.finalized)
    if (limit != null) data = data.slice(-Math.max(0, Number(limit) || 0))
    const warnings = []
    warnings.push(...fallbackWarnings)
    if (requestError) warnings.push(`上游失败，返回旧值: ${requestError.message}`)
    if (!data.length) warnings.push('上游未返回日线数据')
    const stale = Boolean(requestError && hit)
    if (stale) data = data.map((bar) => ({ ...bar, finalized: bar.finalized }))
    return {
      data,
      meta: {
        source,
        asOf: data.length ? epochAtShanghai(data.at(-1).date, 15 * 60) : null,
        fetchedAt: current(),
        stale,
        fromCache: !fetched,
        degraded: warnings.length > 0,
        warnings,
      },
    }
  }

  async function getIntradayBars({ code, period = '5', limit, allowStale = true, force = false, signal } = {}) {
    ensureOpen()
    if (!code) throw invalidRequest('getIntradayBars 需要 code')
    const periodText = String(period)
    if (!['5', '15', '30', '60'].includes(periodText)) throw invalidRequest(`不支持的 period: ${period}`)
    const upper = String(code).trim().toUpperCase()
    if (!findProduct(upper)) throw invalidRequest(`未知期货品种代码: ${code}`)
    if (!cfg.sources.sina) throw capabilityUnavailable('新浪来源已在配置中关闭', 'sina')
    const key = `intraday:${upper}:${periodText}`
    const hit = cache.get(key, { allowStale: true })
    let rows = null
    let fetched = false
    let requestError = null
    if (force || !hit || hit.stale) {
      try {
        const result = await singleFlight.run(key, { signal }, async (upstreamSignal) => (
          await sinaKlineLimiter.schedule(
            () => fetchSinaIntraday({ code: upper, period: periodText, fetchImpl, signal: upstreamSignal, timeoutMs: cfg.requestTimeoutMs }),
            { signal: upstreamSignal },
          )
        ))
        fetched = true
        recordSource('sina', null)
        rows = (Array.isArray(result) ? result : result?.rows ?? []).map((b) => {
          const at = parseSinaBarAt(b.date)
          if (!Number.isFinite(at)) return null
          return {
            code: upper,
            at,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume ?? null,
            openInterest: b.openInterest ?? null,
            period: periodText,
            finalized: at + Number(periodText) * 60_000 <= current(),
            source: 'sina',
          }
        }).filter(Boolean).sort((a, b) => a.at - b.at)
        cache.set(key, rows, { ttlMs: cfg.intradayBarTtlMs, staleTtlMs: cfg.intradayBarStaleMs, fetchedAt: current() })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        requestError = normalizeSourceError(error, 'sina')
        recordSource('sina', requestError)
      }
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      rows = hit.value
    } else if (!rows) {
      rows = hit.value
    }
    let data = Array.isArray(rows) ? [...rows] : []
    if (limit != null) data = data.slice(-Math.max(0, Number(limit) || 0))
    const warnings = []
    if (requestError) warnings.push(`上游失败，返回旧值: ${requestError.message}`)
    if (!data.length) warnings.push('上游未返回分时数据')
    return {
      data,
      meta: {
        source: 'sina',
        asOf: data.length ? data.at(-1).at : null,
        fetchedAt: current(),
        stale: Boolean(requestError && hit),
        fromCache: !fetched,
        degraded: warnings.length > 0,
        warnings,
      },
    }
  }

  function optionFetch(signal) {
    return {
      async fetchText(url) {
        const response = await fetchWithTimeout(fetchImpl, url, {
          headers: { referer: 'https://stock.finance.sina.com.cn/futures/view/optionsDP.php', 'user-agent': 'Mozilla/5.0' },
          timeoutMs: cfg.requestTimeoutMs,
          signal,
        })
        if (!response.ok) throw new FuturesDataError('UPSTREAM_HTTP', `期权页面 HTTP ${response.status}`, { source: 'sina', retryable: response.status === 429 || response.status >= 500 })
        return await response.text()
      },
      async fetchJson(url, { referer } = {}) {
        const response = await fetchWithTimeout(fetchImpl, url, {
          headers: { referer: referer || 'https://stock.finance.sina.com.cn/futures/view/optionsDP.php', 'user-agent': 'Mozilla/5.0' },
          timeoutMs: cfg.requestTimeoutMs,
          signal,
        })
        if (!response.ok) throw new FuturesDataError('UPSTREAM_HTTP', `期权链接口 HTTP ${response.status}`, { source: 'sina', retryable: response.status === 429 || response.status >= 500 })
        return await response.json()
      },
    }
  }

  async function getOptionMeta({ product, exchange, fresh = false, allowStale = true, signal } = {}) {
    ensureOpen()
    if (!product) throw invalidRequest('getOptionMeta 需要 product')
    const keyProduct = String(product).toLowerCase()
    const entry = optionCatalog().find((item) => item.product === keyProduct && (!exchange || item.exchange === String(exchange).toLowerCase()))
    if (!entry) throw capabilityUnavailable(`新浪期权页当前没有 ${product}${exchange ? `/${exchange}` : ''} 的目录条目`, 'sina')
    const key = `option:meta:${entry.product}:${entry.exchange}`
    const hit = cache.get(key, { allowStale: true })
    if (!fresh && hit && !hit.stale) return { data: hit.value, meta: { source: 'sina', fetchedAt: current(), stale: false, fromCache: true, degraded: false, warnings: [] } }
    try {
      const fetchedAt = current()
      const underlying = await singleFlight.run(key, { signal }, (upstreamSignal) => {
        const { fetchText } = optionFetch(upstreamSignal)
        return fetchNearestOptionUnderlying({
          sinaProduct: entry.sinaProduct,
          exchange: entry.exchange,
          fetchText,
        })
      })
      if (!underlying) throw capabilityUnavailable(`新浪未返回 ${entry.product}/${entry.exchange} 的最近期权月份`, 'sina')
      recordSource('sina', null)
      const meta = { ...entry, underlying, underlyingCode: String(underlying).toUpperCase(), source: 'sina', fetchedAt }
      cache.set(key, meta, { ttlMs: 6 * 60 * 60_000, staleTtlMs: 48 * 60 * 60_000, fetchedAt })
      return { data: meta, meta: { source: 'sina', fetchedAt, stale: false, fromCache: false, degraded: false, warnings: [] } }
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      let normalized = error
      if (!(error instanceof FuturesDataError)) {
        const message = String(error?.message ?? error)
        normalized = /无法读取|未返回|没有|无法识别/.test(message)
          ? capabilityUnavailable(`无法读取 ${entry.product}/${entry.exchange} 的最近期权月份: ${message}`, 'sina')
          : normalizeSourceError(error, 'sina')
      }
      recordSource('sina', normalized)
      if (allowStale && hit) return { data: hit.value, meta: { source: 'sina', fetchedAt: current(), stale: true, fromCache: true, degraded: true, warnings: [normalized.message] } }
      throw normalized
    }
  }

  async function getOptionChain({ product, exchange, underlying, allowStale = true, force = false, signal } = {}) {
    ensureOpen()
    if (!product || !exchange || !underlying) throw invalidRequest('getOptionChain 需要 product、exchange、underlying')
    const key = `option:chain:${String(product).toLowerCase()}:${String(exchange).toLowerCase()}:${String(underlying).toLowerCase()}`
    const hit = cache.get(key, { allowStale: true })
    let rows = null
    let fetched = false
    let requestError = null
    if (force || !hit || hit.stale) {
      try {
        rows = await singleFlight.run(key, { signal }, (upstreamSignal) => {
          const { fetchJson } = optionFetch(upstreamSignal)
          return fetchOptionChain({
            product,
            exchange,
            underlying,
            fetchJson,
          })
        })
        recordSource('sina', null)
        fetched = true
        cache.set(key, rows, { ttlMs: 15_000, staleTtlMs: 5 * 60_000, fetchedAt: current() })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        requestError = normalizeSourceError(error, 'sina')
        recordSource('sina', requestError)
      }
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      rows = hit.value
    } else if (!rows) rows = hit.value
    const warnings = []
    if (requestError) warnings.push(`上游失败，返回旧值: ${requestError.message}`)
    if (!rows.length) warnings.push('新浪未返回期权链数据')
    return {
      data: rows,
      meta: { source: 'sina', fetchedAt: current(), stale: Boolean(requestError && hit), fromCache: !fetched, degraded: warnings.length > 0, warnings },
    }
  }

  async function getSpotTable({ date, source = '100ppi', allowStale = true, signal } = {}) {
    ensureOpen()
    const isMysteel = source === 'mysteel' || source === 'sunflower'
    const key = isMysteel ? 'spot:mysteel:sunflower' : `spot:100ppi:${date || localDate(current())}`
    const hit = cache.get(key, { allowStale: true })
    if (hit && !hit.stale) {
      return { data: hit.value, meta: { source: isMysteel ? 'mysteel' : '100ppi', fetchedAt: current(), stale: false, fromCache: true, degraded: hit.value.length === 0, warnings: hit.value.length === 0 ? ['上游成功但暂无现货表数据'] : [] } }
    }
    let rows = null
    let fetched = false
    let requestError = null
    try {
      const spotSource = isMysteel ? 'mysteel' : '100ppi'
      rows = await singleFlight.run(key, { signal }, (upstreamSignal) => callLegacy(
        spotSource,
        () => (isMysteel ? mysteelSunflowerSpot() : spotFutureTable(date || localDate(current()))),
        { signal: upstreamSignal },
      ))
      recordSource(isMysteel ? 'mysteel' : '100ppi', null)
      fetched = true
      sourceStats[isMysteel ? 'mysteel' : '100ppi'] ??= { requests: 0, successes: 0, failures: 0, lastSuccessAt: null, lastError: null }
      cache.set(key, rows, { ttlMs: 5 * 60_000, staleTtlMs: 24 * 60 * 60_000, fetchedAt: current() })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      const spotSource = isMysteel ? 'mysteel' : '100ppi'
      requestError = normalizeSourceError(error, spotSource)
      recordSource(spotSource, requestError)
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      rows = hit.value
    } else if (!rows) rows = hit.value
    const warnings = []
    if (requestError) warnings.push(`上游失败，返回旧值: ${requestError.message}`)
    if (!rows.length) warnings.push('上游成功但当前日期尚无现货表数据')
    return { data: rows, meta: { source: isMysteel ? 'mysteel' : '100ppi', fetchedAt: current(), stale: Boolean(requestError && hit), fromCache: !fetched, degraded: warnings.length > 0, warnings } }
  }

  async function getWarrants({ product, code, allowStale = true, signal } = {}) {
    ensureOpen()
    const target = String(product || code || '').trim().toUpperCase()
    if (!target) throw invalidRequest('getWarrants 需要 product 或 code')
    const key = `warrants:${target}`
    const hit = cache.get(key, { allowStale: true })
    if (hit && !hit.stale) {
      return { data: hit.value, meta: { source: 'eastmoney', fetchedAt: current(), stale: false, fromCache: true, degraded: hit.value.length === 0, warnings: hit.value.length === 0 ? ['上游成功但暂无仓单数据'] : [] } }
    }
    let rows = null
    let fetched = false
    let requestError = null
    try {
      rows = await singleFlight.run(key, { signal }, (upstreamSignal) => callLegacy('eastmoney', () => warrantSeries(target), { signal: upstreamSignal }))
      recordSource('eastmoney', null)
      fetched = true
      cache.set(key, rows, { ttlMs: 30 * 60_000, staleTtlMs: 24 * 60 * 60_000, fetchedAt: current() })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      requestError = normalizeSourceError(error, 'eastmoney')
      recordSource('eastmoney', requestError)
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      rows = hit.value
    } else if (!rows) rows = hit.value
    const warnings = []
    if (requestError) warnings.push(`上游失败，返回旧值: ${requestError.message}`)
    if (!rows.length) warnings.push('上游成功但暂无仓单数据')
    return { data: rows, meta: { source: 'eastmoney', fetchedAt: current(), stale: Boolean(requestError && hit), fromCache: !fetched, degraded: warnings.length > 0, warnings } }
  }

  async function getReference({ kind, from, to, limit, allowStale = true, signal } = {}) {
    ensureOpen()
    if (!kind) throw invalidRequest('getReference 需要 kind')
    const allowed = new Set(['brent', 'fx', 'scfis', 'cffex-notice'])
    if (!allowed.has(kind)) throw invalidRequest(`不支持的 reference kind: ${kind}`)
    if (kind === 'fx' && !from) throw invalidRequest('fx 参考序列需要 from')
    const key = `reference:${kind}:${from ?? ''}:${to ?? ''}`
    const hit = cache.get(key, { allowStale: true })
    if (hit && !hit.stale) {
      let data = hit.value
      if (limit != null) data = data.slice(0, Math.max(0, Number(limit) || 0))
      return { data, meta: { source: { brent: 'sina', fx: 'frankfurter', scfis: 'sse', 'cffex-notice': 'cffex' }[kind], fetchedAt: current(), stale: false, fromCache: true, degraded: false, warnings: [] } }
    }
    let rows = null
    let fetched = false
    let requestError = null
    try {
      rows = await singleFlight.run(key, { signal }, async (upstreamSignal) => {
        if (kind === 'brent') return await callLegacy('sina', () => brentDaily(), { signal: upstreamSignal })
        if (kind === 'fx') return await callLegacy('frankfurter', () => fxDaily(from, to), { signal: upstreamSignal })
        if (kind === 'scfis') return [await callLegacy('sse', () => scfisLatest(), { signal: upstreamSignal })]
        return await callLegacy('cffex', () => cffexNotices(), { signal: upstreamSignal })
      })
      const source = { brent: 'sina', fx: 'frankfurter', scfis: 'sse', 'cffex-notice': 'cffex' }[kind]
      recordSource(source, null)
      fetched = true
      cache.set(key, rows, { ttlMs: 5 * 60_000, staleTtlMs: 24 * 60 * 60_000, fetchedAt: current() })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      requestError = normalizeSourceError(error, { brent: 'sina', fx: 'frankfurter', scfis: 'sse', 'cffex-notice': 'cffex' }[kind])
      recordSource({ brent: 'sina', fx: 'frankfurter', scfis: 'sse', 'cffex-notice': 'cffex' }[kind], requestError)
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      rows = hit.value
    } else if (!rows) rows = hit.value
    let data = Array.isArray(rows) ? [...rows] : []
    if (limit != null) data = data.slice(0, Math.max(0, Number(limit) || 0))
    const warnings = requestError ? [`上游失败，返回旧值: ${requestError.message}`] : []
    if (!data.length) warnings.push('上游成功但暂无参考数据')
    return { data, meta: { source: { brent: 'sina', fx: 'frankfurter', scfis: 'sse', 'cffex-notice': 'cffex' }[kind], fetchedAt: current(), stale: Boolean(requestError && hit), fromCache: !fetched, degraded: warnings.length > 0, warnings } }
  }

  async function getNews({ channel, limit, params = {}, allowStale = true, signal } = {}) {
    ensureOpen()
    const channels = {
      chinagrain: () => chinagrainNews(params.sections ?? CHINAGRAIN_SECTIONS),
      cffex: () => cffexNotices(),
      jin10: () => jin10FlashNews(),
      eastmoney: () => eastmoneyFuturesNews(),
      'sina-live': () => sinaLiveNews(),
    }
    if (!channel || !channels[channel]) throw invalidRequest(`不支持的资讯频道: ${channel}`)
    const key = `news:${channel}:${JSON.stringify(params)}`
    const hit = cache.get(key, { allowStale: true })
    if (hit && !hit.stale) {
      const data = limit != null ? hit.value.slice(0, Math.max(0, Number(limit) || 0)) : hit.value
      return { data, meta: { source: channel, fetchedAt: current(), stale: false, fromCache: true, degraded: false, warnings: [] } }
    }
    let rows = null
    let fetched = false
    let requestError = null
    try {
      rows = await singleFlight.run(key, { signal }, (upstreamSignal) => callLegacy(channel, () => channels[channel](), { signal: upstreamSignal }))
      recordSource('news', null)
      fetched = true
      cache.set(key, rows, { ttlMs: 60_000, staleTtlMs: 10 * 60_000, fetchedAt: current() })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      requestError = normalizeSourceError(error, channel)
      recordSource('news', requestError)
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      rows = hit.value
    } else if (!rows) rows = hit.value
    const data = (limit != null ? rows.slice(0, Math.max(0, Number(limit) || 0)) : rows).map((item) => ({
      ...item,
      tags: Array.isArray(item.tags) ? item.tags : [],
      source: item.source || channel,
    }))
    const warnings = requestError ? [`上游失败，返回旧值: ${requestError.message}`] : []
    if (!data.length) warnings.push('上游成功但暂无资讯数据')
    return { data, meta: { source: channel, fetchedAt: current(), stale: Boolean(requestError && hit), fromCache: !fetched, degraded: warnings.length > 0, warnings } }
  }

  async function getEnergyRef({ allowStale = true, signal } = {}) {
    ensureOpen()
    const key = 'reference:energy'
    const hit = cache.get(key, { allowStale: true })
    if (hit && !hit.stale) return { data: hit.value, meta: { source: 'sina', fetchedAt: current(), stale: false, fromCache: true, degraded: false, warnings: [] } }
    let value = null
    let fetched = false
    let requestError = null
    try {
      value = await singleFlight.run(key, { signal }, (upstreamSignal) => callLegacy('sina', () => energyRef(), { signal: upstreamSignal }))
      recordSource('sina', null)
      fetched = true
      cache.set(key, value, { ttlMs: 60_000, staleTtlMs: 24 * 60 * 60_000, fetchedAt: current() })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      requestError = normalizeSourceError(error, 'sina')
      recordSource('sina', requestError)
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      value = hit.value
    } else if (!value) value = hit?.value ?? null
    const warnings = requestError ? [`上游失败，返回旧值: ${requestError.message}`] : []
    return { data: value, meta: { source: 'sina', fetchedAt: current(), stale: Boolean(requestError && hit), fromCache: !fetched, degraded: warnings.length > 0, warnings } }
  }

  async function getWarrantCodeMap({ allowStale = true, signal } = {}) {
    ensureOpen()
    const key = 'warrants:code-map'
    const hit = cache.get(key, { allowStale: true })
    if (hit && !hit.stale) return { data: hit.value, meta: { source: 'eastmoney', fetchedAt: current(), stale: false, fromCache: true, degraded: false, warnings: [] } }
    let value = null
    let fetched = false
    let requestError = null
    try {
      value = await singleFlight.run(key, { signal }, (upstreamSignal) => callLegacy('eastmoney', () => warrantCodeMap(), { signal: upstreamSignal }))
      recordSource('eastmoney', null)
      fetched = true
      cache.set(key, value, { ttlMs: 6 * 60 * 60_000, staleTtlMs: 24 * 60 * 60_000, fetchedAt: current() })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      requestError = normalizeSourceError(error, 'eastmoney')
      recordSource('eastmoney', requestError)
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      value = hit.value
    } else if (!value) value = hit?.value ?? {}
    const warnings = requestError ? [`上游失败，返回旧值: ${requestError.message}`] : []
    return { data: value, meta: { source: 'eastmoney', fetchedAt: current(), stale: Boolean(requestError && hit), fromCache: !fetched, degraded: warnings.length > 0, warnings } }
  }

  /** Public form of the Eastmoney full-market provisional daily snapshot. */
  async function getEastmoneyMarketSnapshot({ allowStale = true, force = false, signal } = {}) {
    ensureOpen()
    const key = 'eastmoney:market-daily'
    const hit = cache.get(key, { allowStale: true })
    if (!force && hit && !hit.stale) {
      const warnings = hit.value.failedMarkets?.length ? [`部分市场失败: ${hit.value.failedMarkets.join('; ')}`] : []
      return { data: hit.value, meta: { source: 'eastmoney', asOf: hit.value.date ? Date.parse(`${hit.value.date}T15:00:00+08:00`) : null, fetchedAt: current(), stale: false, fromCache: true, degraded: warnings.length > 0, warnings, failedMarkets: hit.value.failedMarkets ?? [] } }
    }
    let value = null
    let fetched = false
    let requestError = null
    if (force || !hit || hit.stale) {
      try {
        value = await singleFlight.run(key, { signal }, (upstreamSignal) => eastmoneyLimiter.schedule(
          () => eastmoneyKline.fetchMarketDaily({ signal: upstreamSignal, timeoutMs: cfg.requestTimeoutMs }),
          { signal: upstreamSignal },
        ))
        recordSource('eastmoney', null)
        fetched = true
        cache.set(key, value, { ttlMs: value?.failedMarkets?.length ? 15_000 : 60_000, staleTtlMs: 10 * 60_000, fetchedAt: current() })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        requestError = normalizeSourceError(error, 'eastmoney')
        recordSource('eastmoney', requestError)
      }
    }
    if (requestError) {
      if (!allowStale) throw requestError
      if (!hit) throw requestError
      value = hit.value
    } else if (!value) value = hit?.value ?? null
    const warnings = []
    if (requestError) warnings.push(`上游失败，返回旧值: ${requestError.message}`)
    if (value?.failedMarkets?.length) warnings.push(`部分市场失败: ${value.failedMarkets.join('; ')}`)
    return { data: value, meta: { source: 'eastmoney', asOf: value?.date ? Date.parse(`${value.date}T15:00:00+08:00`) : null, fetchedAt: current(), stale: Boolean(requestError && hit), fromCache: !fetched, degraded: warnings.length > 0, warnings, failedMarkets: value?.failedMarkets ?? [] } }
  }

  async function dispose() {
    if (disposed) return
    disposed = true
    log('info', 'service disposed', { startedAt })
    singleFlight.clear()
    limiter.dispose()
    sinaKlineLimiter.dispose()
    eastmoneyLimiter.dispose()
    cache.clear()
  }

  return {
    apiVersion: 1,
    getQuotes,
    getDailyBars,
    getIntradayBars,
    getOptionMeta,
    getOptionChain,
    getSpotTable,
    getWarrants,
    getReference,
    getNews,
    getEnergyRef,
    getWarrantCodeMap,
    getEastmoneyMarketSnapshot,
    getCatalog: getCatalogInfo,
    getCalendarInfo,
    getMarketState,
    getMarketSession,
    getHealth,
    searchProducts,
    dispose,
  }
}

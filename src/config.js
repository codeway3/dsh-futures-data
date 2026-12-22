export const DEFAULT_CONFIG = Object.freeze({
  requestTimeoutMs: 12_000,
  quoteTtlMs: 2_000,
  quoteStaleMs: 5 * 60_000,
  quoteBatchSize: 50,
  dailyBarTtlMs: 5 * 60_000,
  dailyBarStaleMs: 24 * 60 * 60_000,
  intradayBarTtlMs: 20_000,
  intradayBarStaleMs: 5 * 60_000,
  cacheMaxEntries: 300,
  limits: {
    sinaQuotesConcurrency: 2,
    sinaQuotesMinIntervalMs: 0,
    sinaKlineConcurrency: 2,
    eastmoneyConcurrency: 2,
    eastmoneyMinIntervalMs: 1_500,
  },
  sources: {
    sina: true,
  },
})

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function normalizeConfig(input = {}) {
  const value = plainObject(input)
  const limits = plainObject(value.limits)
  const sources = plainObject(value.sources)
  const positive = (v, fallback) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback)
  return {
    requestTimeoutMs: positive(value.requestTimeoutMs, DEFAULT_CONFIG.requestTimeoutMs),
    quoteTtlMs: positive(value.quoteTtlMs, DEFAULT_CONFIG.quoteTtlMs),
    quoteStaleMs: positive(value.quoteStaleMs, DEFAULT_CONFIG.quoteStaleMs),
    quoteBatchSize: positive(value.quoteBatchSize, DEFAULT_CONFIG.quoteBatchSize),
    dailyBarTtlMs: positive(value.dailyBarTtlMs, DEFAULT_CONFIG.dailyBarTtlMs),
    dailyBarStaleMs: positive(value.dailyBarStaleMs, DEFAULT_CONFIG.dailyBarStaleMs),
    intradayBarTtlMs: positive(value.intradayBarTtlMs, DEFAULT_CONFIG.intradayBarTtlMs),
    intradayBarStaleMs: positive(value.intradayBarStaleMs, DEFAULT_CONFIG.intradayBarStaleMs),
    cacheMaxEntries: positive(value.cacheMaxEntries, DEFAULT_CONFIG.cacheMaxEntries),
    limits: {
      sinaQuotesConcurrency: positive(limits.sinaQuotesConcurrency, DEFAULT_CONFIG.limits.sinaQuotesConcurrency),
      sinaQuotesMinIntervalMs: Number.isFinite(Number(limits.sinaQuotesMinIntervalMs)) && Number(limits.sinaQuotesMinIntervalMs) >= 0
        ? Number(limits.sinaQuotesMinIntervalMs)
        : DEFAULT_CONFIG.limits.sinaQuotesMinIntervalMs,
      sinaKlineConcurrency: positive(limits.sinaKlineConcurrency, DEFAULT_CONFIG.limits.sinaKlineConcurrency),
      eastmoneyConcurrency: positive(limits.eastmoneyConcurrency, DEFAULT_CONFIG.limits.eastmoneyConcurrency),
      eastmoneyMinIntervalMs: Number.isFinite(Number(limits.eastmoneyMinIntervalMs)) && Number(limits.eastmoneyMinIntervalMs) >= 0
        ? Number(limits.eastmoneyMinIntervalMs)
        : DEFAULT_CONFIG.limits.eastmoneyMinIntervalMs,
    },
    sources: {
      sina: sources.sina !== false,
    },
  }
}

/** Standard-schema validation used by Cordis before apply(). */
export function validateConfigInput(input = {}) {
  const value = input ?? {}
  const issues = []
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { issues: [{ message: 'config must be an object' }] }
  }
  const numericPositive = ['requestTimeoutMs', 'quoteTtlMs', 'quoteStaleMs', 'quoteBatchSize', 'cacheMaxEntries', 'dailyBarTtlMs', 'dailyBarStaleMs', 'intradayBarTtlMs', 'intradayBarStaleMs']
  for (const key of numericPositive) {
    if (value[key] != null && !(Number(value[key]) > 0)) issues.push({ path: [key], message: `${key} must be a positive number` })
  }
  const limits = value.limits ?? {}
  if (typeof limits !== 'object' || Array.isArray(limits)) {
    issues.push({ path: ['limits'], message: 'limits must be an object' })
  } else {
    for (const key of ['sinaQuotesConcurrency', 'sinaKlineConcurrency', 'eastmoneyConcurrency']) {
      if (limits[key] != null && !(Number(limits[key]) > 0)) issues.push({ path: ['limits', key], message: `${key} must be a positive number` })
    }
    for (const key of ['sinaQuotesMinIntervalMs', 'eastmoneyMinIntervalMs']) {
      if (limits[key] != null && !(Number(limits[key]) >= 0)) issues.push({ path: ['limits', key], message: `${key} must be >= 0` })
    }
  }
  if (value.sources != null && (typeof value.sources !== 'object' || Array.isArray(value.sources))) {
    issues.push({ path: ['sources'], message: 'sources must be an object' })
  } else if (value.sources?.sina != null && typeof value.sources.sina !== 'boolean') {
    issues.push({ path: ['sources', 'sina'], message: 'sources.sina must be a boolean' })
  }
  if (issues.length) return { issues }
  return { value: normalizeConfig(value) }
}

/** Minimal Standard Schema implementation understood by Cordis resolveConfig. */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-futures-data',
    validate: validateConfigInput,
  },
}

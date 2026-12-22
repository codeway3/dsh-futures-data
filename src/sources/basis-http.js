/** Compatibility HTTP helpers for the migrated basis-watch source adapters. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { FuturesDataError, abortError } from '../core/errors.js'

const httpContext = new AsyncLocalStorage()

/** Supply the Host service's fetch implementation and AbortSignal to legacy adapters. */
export function runWithHttpContext(context, fn) {
  return httpContext.run(context, fn)
}

function sourceOf(url) {
  try {
    const host = new URL(url).hostname
    if (host.includes('sina')) return 'sina'
    if (host.includes('eastmoney')) return 'eastmoney'
    if (host.includes('100ppi')) return '100ppi'
    if (host.includes('mysteel')) return 'mysteel'
    if (host.includes('chinagrain')) return 'chinagrain'
    if (host.includes('jin10')) return 'jin10'
    if (host.includes('cffex')) return 'cffex'
    if (host.includes('sse.net.cn')) return 'sse'
    if (host.includes('frankfurter')) return 'frankfurter'
    return host
  } catch {
    return 'upstream'
  }
}
export function decodeGb18030(buf) {
  try { return new TextDecoder('gb18030').decode(buf) } catch { return Buffer.from(buf).toString('utf8') }
}

export function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)) }

export async function getBytes(url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 15000
  const retries = opts.retries ?? 2
  const context = httpContext.getStore()
  const fetchImpl = context?.fetchImpl ?? fetch
  const parentSignal = context?.signal
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (parentSignal?.aborted) throw abortError()
    try {
      const timeoutSignal = AbortSignal.timeout(timeoutMs)
      const signal = parentSignal ? AbortSignal.any([parentSignal, timeoutSignal]) : timeoutSignal
      const res = await fetchImpl(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', ...(opts.headers ?? {}) },
        signal,
      })
      if (!res.ok) {
        throw new FuturesDataError('UPSTREAM_HTTP', `上游 HTTP ${res.status}`, {
          source: sourceOf(url), retryable: res.status === 429 || res.status >= 500,
        })
      }
      return new Uint8Array(await res.arrayBuffer())
    } catch (error) {
      if (parentSignal?.aborted) throw abortError()
      lastError = error
      if (error?.name === 'TimeoutError') {
        lastError = new FuturesDataError('UPSTREAM_TIMEOUT', '上游请求超时', { source: sourceOf(url), retryable: true, cause: error })
      } else if (!(error instanceof FuturesDataError)) {
        lastError = new FuturesDataError('UPSTREAM_NETWORK', `上游请求失败: ${error instanceof Error ? error.message : String(error)}`, { source: sourceOf(url), retryable: true, cause: error })
      }
      if (lastError instanceof FuturesDataError && !lastError.retryable) break
      if (attempt < retries) await sleep(300 * (attempt + 1))
      if (parentSignal?.aborted) throw abortError()
    }
  }
  throw lastError instanceof FuturesDataError
    ? lastError
    : new FuturesDataError('UPSTREAM_NETWORK', `请求失败 ${url}`, { source: sourceOf(url), retryable: true, cause: lastError })
}

export async function getText(url, opts = {}) {
  const bytes = await getBytes(url, opts)
  return opts.encoding === 'gb18030' ? decodeGb18030(bytes) : Buffer.from(bytes).toString('utf8')
}

export async function getJson(url, opts = {}) {
  const text = await getText(url, opts)
  try { return JSON.parse(text) } catch (error) {
    throw new FuturesDataError('PARSE_ERROR', `上游返回不是 JSON: ${url}`, { source: sourceOf(url), cause: error })
  }
}

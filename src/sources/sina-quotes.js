import { fetchWithTimeout } from '../core/http.js'
import { FuturesDataError } from '../core/errors.js'
import { decodeGb18030, parseSnapshotText } from '../pure/quotes.js'

const SINA_REFERER = 'https://finance.sina.com.cn/'
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'

export function sinaQuoteUrl(codes) {
  return `https://hq.sinajs.cn/list=${codes.map((c) => `nf_${String(c).toUpperCase()}`).join(',')}`
}

/**
 * Fetch one Sina quote batch. The caller owns batching and rate limiting.
 * @returns {Promise<{rows: object[], missing: string[], receivedAt: number}>}
 */
export async function fetchSinaQuoteBatch(codes, { fetchImpl, signal, timeoutMs = 12_000, now = Date.now }) {
  if (typeof fetchImpl !== 'function') throw new FuturesDataError('UPSTREAM_NETWORK', 'fetchImpl is not available', { source: 'sina' })
  if (!codes.length) return { rows: [], missing: [], receivedAt: now() }
  let response
  try {
    response = await fetchWithTimeout(fetchImpl, sinaQuoteUrl(codes), {
      headers: { 'user-agent': USER_AGENT, referer: SINA_REFERER },
      timeoutMs,
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    if (error?.name === 'TimeoutError') {
      throw new FuturesDataError('UPSTREAM_TIMEOUT', '新浪快照请求超时', { source: 'sina', retryable: true, cause: error })
    }
    throw new FuturesDataError('UPSTREAM_NETWORK', `新浪快照请求失败: ${error?.message ?? error}`, { source: 'sina', retryable: true, cause: error })
  }
  if (!response.ok) {
    throw new FuturesDataError('UPSTREAM_HTTP', `新浪快照返回 HTTP ${response.status}`, { source: 'sina', retryable: response.status === 429 || response.status >= 500 })
  }
  let text
  try {
    const buf = await response.arrayBuffer()
    text = decodeGb18030(new Uint8Array(buf))
  } catch (error) {
    if (signal?.aborted) throw error
    throw new FuturesDataError('UPSTREAM_NETWORK', `读取新浪快照响应失败: ${error?.message ?? error}`, { source: 'sina', retryable: true, cause: error })
  }
  const receivedAt = now()
  const rows = parseSnapshotText(text, receivedAt)
  const got = new Set(rows.map((r) => r.code.toUpperCase()))
  return { rows, missing: codes.filter((c) => !got.has(c.toUpperCase())), receivedAt }
}

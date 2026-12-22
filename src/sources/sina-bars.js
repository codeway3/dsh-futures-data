import { fetchWithTimeout } from '../core/http.js'
import { FuturesDataError } from '../core/errors.js'
import { parseSinaKlineText } from '../pure/bars.js'

const SINA_REFERER = 'https://finance.sina.com.cn/'
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'

export function sinaDailyUrl(code) {
  return `https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/InnerFuturesNewService.getDailyKLine?symbol=${encodeURIComponent(code)}`
}

export function sinaIntradayUrl(code, period) {
  return `https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/InnerFuturesNewService.getFewMinLine?symbol=${encodeURIComponent(code)}&type=${encodeURIComponent(period)}`
}

export async function fetchSinaBars(url, { fetchImpl, signal, timeoutMs = 20_000 } = {}) {
  if (typeof fetchImpl !== 'function') throw new FuturesDataError('UPSTREAM_NETWORK', 'fetchImpl is not available', { source: 'sina' })
  let response
  try {
    response = await fetchWithTimeout(fetchImpl, url, {
      headers: { 'user-agent': USER_AGENT, referer: SINA_REFERER },
      timeoutMs,
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    if (error?.name === 'TimeoutError') throw new FuturesDataError('UPSTREAM_TIMEOUT', '新浪K线请求超时', { source: 'sina', retryable: true, cause: error })
    throw new FuturesDataError('UPSTREAM_NETWORK', `新浪K线请求失败: ${error?.message ?? error}`, { source: 'sina', retryable: true, cause: error })
  }
  if (!response.ok) throw new FuturesDataError('UPSTREAM_HTTP', `新浪K线返回 HTTP ${response.status}`, { source: 'sina', retryable: response.status === 429 || response.status >= 500 })
  let text
  try { text = await response.text() } catch (error) {
    if (signal?.aborted) throw error
    throw new FuturesDataError('UPSTREAM_NETWORK', `读取新浪K线失败: ${error?.message ?? error}`, { source: 'sina', retryable: true, cause: error })
  }
  return parseSinaKlineText(text)
}

export const fetchSinaDaily = ({ code, ...opts }) => fetchSinaBars(sinaDailyUrl(code), opts)
export const fetchSinaIntraday = ({ code, period, ...opts }) => fetchSinaBars(sinaIntradayUrl(code, period), opts)

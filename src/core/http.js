import { abortError } from './errors.js'

export async function fetchWithTimeout(fetchImpl, url, { headers = {}, timeoutMs = 15000, signal } = {}) {
  const timeout = AbortSignal.timeout(Math.max(1, Number(timeoutMs) || 15000))
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    return await fetchImpl(url, { headers, signal: combined })
  } catch (error) {
    if (signal?.aborted) throw abortError()
    throw error
  }
}

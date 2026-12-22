/**
 * Small in-memory TTL + stale LRU cache. One instance belongs to one service
 * or standalone client; no module-level state.
 */
export function createMemoryCache({ now = Date.now, maxEntries = 300 } = {}) {
  const entries = new Map()
  const stats = { hits: 0, misses: 0, staleHits: 0, sets: 0, evictions: 0 }

  function touch(entry) {
    entries.delete(entry.key)
    entries.set(entry.key, entry)
  }

  function get(key, { allowStale = true } = {}) {
    const entry = entries.get(key)
    if (!entry) { stats.misses += 1; return null }
    const at = now()
    if (at < entry.freshUntil) {
      stats.hits += 1
      touch(entry)
      return { value: entry.value, stale: false, fetchedAt: entry.fetchedAt }
    }
    if (allowStale && at < entry.staleUntil) {
      stats.staleHits += 1
      touch(entry)
      return { value: entry.value, stale: true, fetchedAt: entry.fetchedAt }
    }
    stats.misses += 1
    return null
  }

  function set(key, value, { ttlMs = 2000, staleTtlMs = 5 * 60_000, fetchedAt = now() } = {}) {
    const at = now()
    const entry = {
      key,
      value,
      fetchedAt,
      freshUntil: at + Math.max(0, ttlMs),
      staleUntil: at + Math.max(ttlMs, staleTtlMs),
    }
    if (entries.has(key)) entries.delete(key)
    entries.set(key, entry)
    stats.sets += 1
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value
      entries.delete(oldest)
      stats.evictions += 1
    }
  }

  function deleteKey(key) { entries.delete(key) }
  function clear() { entries.clear() }
  function health() { return { ...stats, keys: entries.size, maxEntries } }
  return { get, set, delete: deleteKey, clear, health }
}

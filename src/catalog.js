/** Canonical futures catalog. Runtime data is bundled in data/products.json. */
import fs from 'node:fs'

const RAW = JSON.parse(fs.readFileSync(new URL('../data/products.json', import.meta.url), 'utf8'))
export const PRODUCTS = Object.freeze(RAW.products.map((p) => ({ ...p, months: [...(p.months ?? [])], aliases: [...(p.aliases ?? [])] })))
const BY_CODE = new Map(PRODUCTS.map((p) => [p.code.toUpperCase(), p]))

export function varietyOfCode(code) {
  return String(code ?? '').trim().toUpperCase().replace(/\d+$/, '')
}

export function findProduct(code) {
  const key = String(code ?? '').trim().toUpperCase()
  return BY_CODE.get(key) ?? PRODUCTS.find((p) => p.variety === varietyOfCode(key)) ?? null
}

export function resolveCatalog(at = Date.now()) {
  return PRODUCTS.map((p) => {
    let effectiveStatus = p.status
    if (p.status === 'upcoming' && p.listedAt) {
      const listedAt = Date.parse(`${p.listedAt}T00:00:00+08:00`)
      if (Number.isFinite(listedAt) && listedAt <= at) effectiveStatus = 'active'
    }
    return { ...p, effectiveStatus }
  })
}

/** Active futures only: listed upcoming products switch at 00:00 Asia/Shanghai. */
export function activeVarieties(at = Date.now()) {
  return resolveCatalog(at).filter((p) => p.effectiveStatus === 'active')
}

export function getCatalog(at = Date.now()) {
  return {
    at,
    products: resolveCatalog(at),
    count: PRODUCTS.length,
    activeCount: activeVarieties(at).length,
  }
}

export function searchProducts(query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return []
  return PRODUCTS.filter((p) => {
    const haystack = [p.code, p.variety, p.name, ...(p.aliases ?? [])].join(' ').toLowerCase()
    return haystack.includes(q)
  })
}

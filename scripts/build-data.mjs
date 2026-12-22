/**
 * One-time migration helper for the canonical catalog and holiday data.
 * The generated JSON under data/ is checked in; runtime code never imports
 * another plugin's modules.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG = path.resolve(HERE, '..')
const WORKSPACE = path.resolve(PKG, '..')

const radarCatalog = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'dsh-futures-radar/data/catalog.json'), 'utf8'))
const ribbonCatalog = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'dsh-futures-ribbon/data/catalog.json'), 'utf8'))
const multipliers = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'dsh-futures-radar/data/multipliers.json'), 'utf8'))
const optionsCatalog = JSON.parse(fs.readFileSync(path.join(WORKSPACE, 'dsh-futures-radar/data/options-catalog.json'), 'utf8'))
const basisCatalogModule = await import(pathToFileURL(path.join(WORKSPACE, 'dsh-basis-watch/lib/catalog.js')).href)
const basisCalendarModule = await import(pathToFileURL(path.join(WORKSPACE, 'dsh-basis-watch/lib/calendar.js')).href)

const basisByCode = new Map(basisCatalogModule.CATALOG.map((v) => [v.code, v]))
const radarByCode = new Map(radarCatalog.map((v) => [v.code, v]))
const ribbonByCode = new Map(ribbonCatalog.map((v) => [v.code, v]))
const aliases = { CM: ['瓦楞纸'] }

const exchangeMap = { cffex: 'CFFEX', dce: 'DCE', czce: 'CZCE', shfe: 'SHFE', gfex: 'GFEX', ine: 'INE' }

const codes = new Set([...radarCatalog.map((v) => v.code), ...basisCatalogModule.CATALOG.map((v) => v.code)])
const products = [...codes].map((code) => {
  const r = radarByCode.get(code)
  const b = basisByCode.get(code)
  const ribbon = ribbonByCode.get(code)
  const variety = code.replace(/\d+$/, '')
  const exchange = b?.exchange ?? exchangeMap[String(r?.exchange ?? '').toLowerCase()] ?? String(r?.exchange ?? '').toUpperCase()
  return {
    code,
    variety,
    name: b?.name ?? ribbon?.label ?? r?.label ?? r?.name ?? code,
    aliases: aliases[variety] ?? [],
    exchange,
    kind: b?.kind ?? null,
    multiplier: multipliers.contracts?.[variety] ?? null,
    tickSize: variety === 'CM' ? 1 : null,
    listedAt: b?.listDate ?? null,
    firstContract: b?.firstContract ?? null,
    months: b?.months ?? [],
    status: b?.status ?? (r?.liquid === false ? 'retired' : 'active'),
    liquid: r?.liquid !== false,
  }
}).sort((a, b) => a.code.localeCompare(b.code))

fs.mkdirSync(path.join(PKG, 'data'), { recursive: true })
fs.writeFileSync(path.join(PKG, 'data/products.json'), JSON.stringify({
  generatedAt: '2026-12-19',
  source: 'migration from radar/ribbon catalogs + basis catalog + radar multipliers',
  products,
}, null, 2) + '\n')

fs.writeFileSync(path.join(PKG, 'data/calendar.json'), JSON.stringify({
  generatedAt: '2026-12-19',
  coverage: basisCalendarModule.COVERAGE,
  holidays: basisCalendarModule.HOLIDAYS,
}, null, 2) + '\n')

fs.writeFileSync(path.join(PKG, 'data/options.json'), JSON.stringify({
  generatedAt: '2026-12-19',
  source: 'migration from radar options-catalog.json',
  products: optionsCatalog,
}, null, 2) + '\n')

console.log(`products: ${products.length}, holidays: ${Object.keys(basisCalendarModule.HOLIDAYS).length}`)

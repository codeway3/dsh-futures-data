import test from 'node:test'
import assert from 'node:assert/strict'
import { getCatalog, activeVarieties, findProduct, searchProducts } from '../src/catalog.js'

test('catalog contains all merged products and validates CM metadata', () => {
  const snapshot = getCatalog(Date.parse('2026-12-19T10:00:00+08:00'))
  assert.ok(snapshot.products.length >= 86)
  const cm = snapshot.products.find((p) => p.code === 'CM0')
  assert.ok(cm)
  assert.equal(cm.name, '瓦楞原纸')
  assert.deepEqual(cm.aliases, ['瓦楞纸'])
  assert.equal(cm.multiplier, 60)
  assert.equal(cm.tickSize, 1)
  assert.equal(cm.listedAt, '2026-12-18')
  assert.equal(cm.effectiveStatus, 'active')
  assert.equal(findProduct('CM2705')?.code, 'CM0')
  assert.equal(searchProducts('瓦楞纸')[0]?.code, 'CM0')
})

test('upcoming product is not active before its listing date', () => {
  const before = activeVarieties(Date.parse('2026-12-17T23:59:59+08:00')).map((p) => p.code)
  const after = activeVarieties(Date.parse('2026-12-18T00:00:00+08:00')).map((p) => p.code)
  assert.equal(before.includes('CM0'), false)
  assert.equal(after.includes('CM0'), true)
})

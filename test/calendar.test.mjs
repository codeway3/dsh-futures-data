import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calendarInfo, coverageFor, localDate, tradingDayOfAt, closedTradingDayAt,
  openSessionOf, isBarFinalAt, HOLIDAY_EVES, sessionWindowsOf,
} from '../src/pure/calendar.js'

const at = (iso) => Date.parse(iso)

test('calendar coverage and holiday info', () => {
  assert.deepEqual(coverageFor(at('2026-12-18T12:00:00+08:00')).covered, true)
  const holiday = calendarInfo(at('2026-10-01T12:00:00+08:00'))
  assert.equal(holiday.isTradingDay, false)
  assert.equal(holiday.holiday, '国庆')
  assert.equal(holiday.coverage.covered, true)
  const outside = calendarInfo(at('2030-01-02T12:00:00+08:00'))
  assert.equal(outside.coverage.covered, false)
  assert.equal(outside.coverage.fallback, 'weekend-only')
  assert.ok(outside.warnings.length > 0)
})

test('night session trading-day attribution', () => {
  assert.equal(tradingDayOfAt(at('2026-12-18T22:00:00+08:00')), '2026-12-21')
  assert.equal(tradingDayOfAt(at('2026-12-19T01:00:00+08:00')), '2026-12-21')
  assert.equal(tradingDayOfAt(at('2026-12-15T01:00:00+08:00')), '2026-12-15')
  assert.equal(localDate(at('2026-12-18T22:00:00+08:00')), '2026-12-18')
})

test('closed trading day window', () => {
  assert.equal(closedTradingDayAt(at('2026-12-18T15:14:00+08:00')), '2026-12-17')
  assert.equal(closedTradingDayAt(at('2026-12-18T15:15:00+08:00')), '2026-12-18')
})

test('sessions for commodity, CFFEX, long night and no-night products', () => {
  assert.equal(openSessionOf('CU0', at('2026-12-19T00:30:00+08:00')), 'night')
  assert.equal(openSessionOf('AU0', at('2026-12-19T02:00:00+08:00')), 'night')
  assert.equal(openSessionOf('M0', at('2026-12-19T01:00:00+08:00')), null)
  assert.equal(openSessionOf('IF0', at('2026-12-18T21:30:00+08:00')), null)
  assert.equal(openSessionOf('CM0', at('2026-12-18T21:30:00+08:00')), 'night')
  assert.equal(openSessionOf('RB0', at('2026-12-18T10:20:00+08:00')), null)
  assert.equal(openSessionOf('RB0', at('2026-12-18T09:30:00+08:00')), 'day')
})

test('holiday eve has no night session', () => {
  assert.ok(HOLIDAY_EVES.has('2026-12-31'))
  assert.equal(openSessionOf('RB0', at('2026-12-31T21:30:00+08:00')), null)
  assert.equal(openSessionOf('RB0', at('2026-12-31T10:00:00+08:00')), 'day')
})

test('session windows and bar finality', () => {
  const windows = sessionWindowsOf('CM0', at('2026-12-18T10:00:00+08:00'))
  assert.equal(windows.length, 4)
  assert.equal(windows.at(-1).kind, 'night')
  assert.equal(isBarFinalAt('CM0', at('2026-12-18T15:04:00+08:00')), false)
  assert.equal(isBarFinalAt('CM0', at('2026-12-18T15:05:00+08:00')), true)
})

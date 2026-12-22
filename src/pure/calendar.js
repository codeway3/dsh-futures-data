/**
 * Pure trading-calendar and session calculations (no Cordis, no network).
 * All wall-clock calculations use Asia/Shanghai regardless of host timezone.
 */
import fs from 'node:fs'

const DATA = JSON.parse(fs.readFileSync(new URL('../../data/calendar.json', import.meta.url), 'utf8'))
export const COVERAGE = Object.freeze({ ...DATA.coverage })
export const HOLIDAYS = Object.freeze({ ...DATA.holidays })

const SHANGHAI_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
})

export function shanghaiParts(at = Date.now()) {
  const parts = Object.fromEntries(SHANGHAI_PARTS.formatToParts(new Date(at)).map((p) => [p.type, p.value]))
  const hour = Number(parts.hour) % 24
  const minute = Number(parts.minute)
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: hour * 60 + minute,
    hour,
    minute,
  }
}

export function localDate(at = Date.now()) {
  return shanghaiParts(at).date
}

export function shanghaiMinutes(at = Date.now()) {
  return shanghaiParts(at).minutes
}

export function addDays(date, days) {
  const [y, m, d] = String(date).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d) + days * 86400000)
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export function weekdayOf(date) {
  const [y, m, d] = String(date).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function isWeekend(date) {
  const wd = weekdayOf(date)
  return wd === 0 || wd === 6
}

export function isTradingDayDate(date) {
  if (isWeekend(date)) return false
  return !Object.prototype.hasOwnProperty.call(HOLIDAYS, date)
}

export function nextTradingDayDate(date) {
  let d = date
  for (let i = 0; i < 40; i += 1) {
    if (isTradingDayDate(d)) return d
    d = addDays(d, 1)
  }
  return d
}

export function previousTradingDayDate(date) {
  let d = date
  for (let i = 0; i < 40; i += 1) {
    d = addDays(d, -1)
    if (isTradingDayDate(d)) return d
  }
  return d
}

/** Derived once from continuous holiday blocks: the last trading day before a holiday has no night session. */
export const HOLIDAY_EVES = (() => {
  const out = new Set()
  for (const holiday of Object.keys(HOLIDAYS)) {
    let start = holiday
    let guard = 0
    while (!isTradingDayDate(addDays(start, -1)) && guard < 30) { start = addDays(start, -1); guard += 1 }
    let eve = addDays(start, -1)
    guard = 0
    while (!isTradingDayDate(eve) && guard < 30) { eve = addDays(eve, -1); guard += 1 }
    out.add(eve)
  }
  return out
})()

export function coverageFor(at = Date.now()) {
  const date = localDate(at)
  const covered = date >= COVERAGE.from && date <= COVERAGE.to
  return {
    from: COVERAGE.from,
    to: COVERAGE.to,
    covered,
    fallback: covered ? null : 'weekend-only',
    ...(covered ? {} : { warning: `交易日历仅覆盖 ${COVERAGE.from} 至 ${COVERAGE.to}；当前日期只按周末降级判断` }),
  }
}

export function holidayOf(date) {
  return Object.prototype.hasOwnProperty.call(HOLIDAYS, date) ? HOLIDAYS[date] : null
}

/** Today's trading-day attribution for the market (night session rolls to the next trading day). */
export function tradingDayOfAt(at = Date.now()) {
  const { date, minutes } = shanghaiParts(at)
  if (minutes >= 21 * 60) return nextTradingDayDate(addDays(date, 1))
  if (minutes < 2 * 60 + 30) return isTradingDayDate(date) ? date : nextTradingDayDate(date)
  return isTradingDayDate(date) ? date : nextTradingDayDate(addDays(date, 1))
}

export function closedTradingDayAt(at = Date.now(), closeMinutes = 15 * 60 + 15) {
  let { date, minutes } = shanghaiParts(at)
  if (minutes < closeMinutes) date = addDays(date, -1)
  while (!isTradingDayDate(date)) date = addDays(date, -1)
  return date
}

export function calendarInfo(at = Date.now()) {
  const { date } = shanghaiParts(at)
  const covered = coverageFor(at)
  const holiday = holidayOf(date)
  const isTrading = isTradingDayDate(date)
  return {
    at,
    date,
    isTradingDay: isTrading,
    holiday,
    tradingDay: tradingDayOfAt(at),
    previousTradingDay: previousTradingDayDate(date),
    coverage: covered,
    warnings: covered.warning ? [covered.warning] : [],
  }
}

export function isTradingDayAt(at = Date.now()) {
  return isTradingDayDate(localDate(at))
}

const DAY_COMMODITY = [[9 * 60, 10 * 60 + 15], [10 * 60 + 30, 11 * 60 + 30], [13 * 60 + 30, 15 * 60]]
const DAY_CFFEX_INDEX = [[9 * 60 + 30, 11 * 60 + 30], [13 * 60, 15 * 60]]
const DAY_CFFEX_BOND = [[9 * 60 + 30, 11 * 60 + 30], [13 * 60, 15 * 60 + 15]]
const CFFEX_VARIETIES = new Set(['IF', 'IH', 'IC', 'IM', 'TF', 'TS', 'T', 'TL'])
const BOND_VARIETIES = new Set(['TF', 'TS', 'T', 'TL'])
const NIGHT_0230 = new Set(['AU', 'AG', 'SC'])
const NIGHT_0100 = new Set(['CU', 'AL', 'ZN', 'PB', 'NI', 'SN', 'SS', 'BC', 'AO', 'AD'])
// Updated from ribbon's 0.2.7 table; these varieties have no night session.
const NO_NIGHT = new Set([
  'IF', 'IH', 'IC', 'IM', 'TF', 'TS', 'T', 'TL',
  'SI', 'PS', 'LC', 'LI', 'PT', 'PD', 'EC', 'WR',
  'JD', 'LH', 'LG', 'BB', 'FB',
  'AP', 'CJ', 'PK', 'SF', 'SM', 'UR', 'WH', 'PM', 'RS', 'RI', 'LR', 'JR',
])

export function varietyOf(code) {
  return String(code ?? '').replace(/\d+$/, '').toUpperCase()
}

export function sessionsOfCode(code) {
  const v = varietyOf(code)
  if (CFFEX_VARIETIES.has(v)) {
    return { day: BOND_VARIETIES.has(v) ? DAY_CFFEX_BOND : DAY_CFFEX_INDEX, night: null }
  }
  if (NO_NIGHT.has(v)) return { day: DAY_COMMODITY, night: null }
  const end = NIGHT_0230.has(v) ? 150 : NIGHT_0100.has(v) ? 60 : 23 * 60
  return { day: DAY_COMMODITY, night: [21 * 60, end] }
}

export function nightSessionOf(code) {
  const n = sessionsOfCode(code).night
  return n ? [n] : []
}

export function marketCloseMinutesOfCode(code) {
  const v = varietyOf(code)
  return BOND_VARIETIES.has(v) ? 15 * 60 + 15 : 15 * 60
}

export function barFinalMinutesOfCode(code) {
  return marketCloseMinutesOfCode(code) + 5
}

function inRange(minute, [from, to]) {
  return to > from ? minute >= from && minute < to : minute >= from || minute < to
}

/** 'day' | 'night' | null for one instrument at a timestamp. */
export function openSessionOf(code, at = Date.now()) {
  const { date, minutes } = shanghaiParts(at)
  const sessions = sessionsOfCode(code)
  let day = date
  if (sessions.night && sessions.night[1] < sessions.night[0] && minutes < sessions.night[1]) {
    day = addDays(date, -1)
  }
  if (!isTradingDayDate(day)) return null
  if (sessions.day.some((r) => inRange(minutes, r)) && isTradingDayDate(date)) return 'day'
  if (sessions.night) {
    if (HOLIDAY_EVES.has(day)) return null
    if (inRange(minutes, sessions.night)) return 'night'
  }
  return null
}

export function isTradingSessionAt(code, at = Date.now()) {
  return openSessionOf(code, at) !== null
}

/** Whether a specific code's morning/afternoon day sessions have a break at `at` on a trading day. */
export function isDayBreakAt(at = Date.now()) {
  const { date, minutes } = shanghaiParts(at)
  if (!isTradingDayDate(date)) return false
  if (minutes >= 10 * 60 + 15 && minutes < 10 * 60 + 30) return true
  if (minutes >= 11 * 60 + 30 && minutes < 13 * 60 + 30) return true
  return false
}

export function epochAtShanghai(date, minutes) {
  const day = addDays(date, Math.floor(minutes / 1440))
  const m = ((minutes % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  const mm = m % 60
  return Date.parse(`${day}T${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+08:00`)
}

export function sessionWindowsOf(code, at = Date.now()) {
  const { date } = shanghaiParts(at)
  const sessions = sessionsOfCode(code)
  const windows = []
  for (const [from, to] of sessions.day) {
    windows.push({ kind: 'day', openAt: epochAtShanghai(date, from), closeAt: epochAtShanghai(date, to) })
  }
  if (sessions.night) {
    const [from, to] = sessions.night
    windows.push({
      kind: 'night',
      openAt: epochAtShanghai(date, from),
      closeAt: epochAtShanghai(date, to > from ? to : to + 1440),
    })
  }
  return windows
}

export function isBarFinalAt(code, at = Date.now()) {
  return shanghaiMinutes(at) >= barFinalMinutesOfCode(code)
}

export function closedTradingDayForCodeAt(code, at = Date.now()) {
  const { date, minutes } = shanghaiParts(at)
  let d = minutes < barFinalMinutesOfCode(code) ? addDays(date, -1) : date
  while (!isTradingDayDate(d)) d = addDays(d, -1)
  return d
}

export { DAY_COMMODITY, DAY_CFFEX_INDEX, DAY_CFFEX_BOND, NO_NIGHT }

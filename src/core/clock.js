export function createClock(now = Date.now) {
  return {
    now: () => Number(now()),
  }
}

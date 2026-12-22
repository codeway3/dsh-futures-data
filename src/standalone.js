import { createEngine } from './engine.js'

/**
 * Create a Cordis-free data client for CLIs, collectors and tests.
 * Call dispose() when finished; it is idempotent.
 */
export function createClient(options = {}) {
  return createEngine(options)
}

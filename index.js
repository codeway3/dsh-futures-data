import { Config } from './src/config.js'

export { Config }

// Cache-bust the engine module so a DSH plugin reload picks up data-file and
// runtime changes without requiring a full application restart.
const ENGINE_RELOAD_TAG = 'phase-1g-option-catalog'
const { createEngine } = await import(`./src/engine.js?${ENGINE_RELOAD_TAG}-${Date.now()}`)

/**
 * Host-only Cordis plugin. This is a function plugin because local profile
 * bundles resolve their own peer dependencies; it registers the same public
 * service through ctx.provide.
 */
export function apply(ctx, config = {}) {
  const engine = createEngine({ config, logger: ctx.logger })
  ctx.provide('futuresData', engine)
  ctx.effect(() => () => engine.dispose())
}

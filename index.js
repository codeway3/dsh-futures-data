import { createEngine } from './src/engine.js'
import { Config } from './src/config.js'

export { Config }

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

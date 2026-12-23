import type { Plugin } from 'vite'

/** Only a local dev entry point: the independent LPM server owns its UI and API. */
export function lpmDevRoutePlugin(): Plugin {
  return {
    name: 'local-lpm-entry',
    apply: (_config, env) => env.command === 'serve' && !env.isPreview && env.mode !== 'production' && !process.env.VERCEL && process.env.NODE_ENV !== 'production',
    configureServer(server) {
      const port = Number(process.env.LPM_DEV_PORT || 5175)
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('INVALID_LOCAL_LPM_PORT')
      server.middlewares.use((req, res, next) => {
        const host = String(req.headers.host || '').toLowerCase()
        if (!/^(127\.0\.0\.1|localhost)(?::\d+)?$/.test(host) || !['GET', 'HEAD'].includes(req.method || '')) { next(); return }
        const url = new URL(req.url || '/', 'http://localhost')
        if (!/^\/dev\/engine2-lpm\/?$/.test(url.pathname)) { next(); return }
        // Canonical loopback origin preserves the existing cookie/CSRF boundary.
        // React/App and the legacy API must never receive this navigation.
        res.statusCode = 307
        res.setHeader('Location', `http://127.0.0.1:${port}/dev/engine2-lpm${url.search}`)
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('X-Robots-Tag', 'noindex, nofollow')
        res.end()
      })
    },
  }
}

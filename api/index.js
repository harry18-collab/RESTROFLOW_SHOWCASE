/**
 * Vercel Function entry point for the RestroFlow API.
 *
 * All /api/* requests are rewritten here (see vercel.json). Vercel keeps the
 * original path and query string in req.url, so the Express app routes them
 * exactly as it does locally.
 *
 * backend/dist/app.js is produced during the Vercel build:
 *   installCommand: npm ci (root) + npm ci --prefix backend (runs prisma generate)
 *   buildCommand:   npm run build:all (vite build + tsc in backend/)
 *
 * The app is loaded lazily so that a startup failure (for example a missing
 * environment variable rejected by backend/src/config/env.ts) returns a JSON
 * 503 that names the problem, instead of an opaque FUNCTION_INVOCATION_FAILED.
 * Messages never include environment values; connection URLs are redacted.
 *
 * Local development does not use this file; backend/src/server.ts calls
 * app.listen() instead.
 */

let appPromise = null

function loadApp() {
  if (!appPromise) {
    appPromise = import('../backend/dist/app.js').then((module) => module.default)
  }
  return appPromise
}

function describeStartupError(error) {
  const first = String(error && error.message ? error.message : error)
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
  return (first || 'unknown startup error')
    .replace(/(postgres(ql)?|rediss?|https?):\/\/\S+/gi, '[redacted-url]')
    .slice(0, 300)
}

export default async function handler(req, res) {
  let app
  try {
    app = await loadApp()
  } catch (error) {
    appPromise = null
    const reason = describeStartupError(error)
    console.error(`[startup] RestroFlow API failed to start: ${reason}`)
    const path = String(req.url || '').split('?')[0]
    res.statusCode = 503
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(
      JSON.stringify({
        success: false,
        error: {
          message: 'The server is not configured correctly. Please contact the administrator.',
          // Health checks report the reason (variable names only) for operators.
          ...(path === '/api/health' ? { startupError: reason } : {}),
        },
      })
    )
    return
  }
  return app(req, res)
}

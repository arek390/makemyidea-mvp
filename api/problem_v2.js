import { readJsonBody, resolveAiSupportEnabled, sendJson } from '../src/lib/server/http.js'
import { runProblemV2 } from '../src/lib/server/makemyproblem-v2/problemV2Flow.js'
import { PROBLEM_V2_REQUEST_BUDGET_MS } from '../src/lib/server/makemyproblem-v2/problemV2FacilitationTransport.js'

export default async function handler(req, res) {
  const requestDeadlineAt = Date.now() + PROBLEM_V2_REQUEST_BUDGET_MS
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' })
  const body = await readJsonBody(req)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { ok: false, error: 'INVALID_JSON' })
  // Fail explicitly instead of silently dropping older conversation context.
  if (JSON.stringify(body).length > 250_000) return sendJson(res, 413, { ok: false, error: 'SESSION_TOO_LARGE' })
  try {
    const result = await runProblemV2(body, {
      apiKey: process.env.OPENAI_API_KEY,
      aiSupportEnabled: resolveAiSupportEnabled(req, body),
      requestDeadlineAt,
    })
    // Application errors include the retained session and retry operation.
    return sendJson(res, 200, result)
  } catch {
    return sendJson(res, 400, { ok: false, error: 'INVALID_SESSION' })
  }
}

// Thin client for the FastAPI backend. Every call is triggered by a user action:
// no polling and no automatic retries.
const BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '')

// The server caps a pipeline at 240s; allow bounded response overhead.
const RUN_TIMEOUT_MS = 270_000
const READ_TIMEOUT_MS = 15_000

export class ApiError extends Error {
  constructor({ code, message, status = 0, details = null, requestId = null, retryAfter = null }) {
    super(message)
    this.name = 'ApiError'
    Object.assign(this, { code, status, details, requestId, retryAfter })
  }
}

async function request(path, { timeoutMs, timeoutMessage, ...options }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${BASE_URL}${path}`, { ...options, signal: controller.signal })
    const body = await response.json().catch((error) => {
      if (controller.signal.aborted) throw error
      return null
    })
    if (!response.ok) {
      // Backend shape: { error: { code, message, request_id, details } }
      const error = body?.error
      throw new ApiError({
        code: error?.code ?? `http_${response.status}`,
        message: error?.message ?? `The server returned HTTP ${response.status}.`,
        status: response.status,
        details: error?.details,
        requestId: error?.request_id ?? response.headers.get('X-Request-ID'),
        retryAfter: response.headers.get('Retry-After'),
      })
    }
    if (body === null) {
      throw new ApiError({
        code: 'invalid_response',
        message: 'The server sent a response that is not valid JSON.',
        status: response.status,
      })
    }
    return body
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (controller.signal.aborted) {
      throw new ApiError({ code: 'client_timeout', message: timeoutMessage })
    }
    // fetch() reports an unreachable server and a CORS rejection the same way.
    throw new ApiError({
      code: 'network_error',
      message: `Could not reach the API at ${BASE_URL}. Check that the backend is running and allows this origin.`,
    })
  } finally {
    clearTimeout(timer)
  }
}

export function previewQueries({ brandName, category, targetUrl }) {
  return request('/api/investigations/preview-queries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      brand_name: brandName,
      category,
      target_url: targetUrl || null,
    }),
    timeoutMs: READ_TIMEOUT_MS,
    timeoutMessage: 'Preparing editable shopper queries took too long.',
  })
}

export function createInvestigation({ brandName, category, targetUrl, customQueries = null, asyncMode = false }) {
  const payload = {
    brand_name: brandName,
    category,
    target_url: targetUrl || null,
  }
  if (Array.isArray(customQueries) && customQueries.length > 0) {
    payload.custom_queries = customQueries
  }
  const suffix = asyncMode ? '?async_mode=true' : ''
  return request(`/api/investigations${suffix}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    timeoutMs: asyncMode ? READ_TIMEOUT_MS : RUN_TIMEOUT_MS,
    timeoutMessage:
      'No response in time. The run may still be in progress on the server; running again creates a new investigation.',
  })
}

export function getInvestigationStatus(investigationId) {
  return request(`/api/investigations/${encodeURIComponent(investigationId)}/status`, {
    timeoutMs: READ_TIMEOUT_MS,
    timeoutMessage: 'Checking audit progress took too long.',
  })
}

export function replayFix(investigationId, targetCause = null) {
  return request(`/api/investigations/${encodeURIComponent(investigationId)}/replay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_cause: targetCause }),
    timeoutMs: READ_TIMEOUT_MS,
    timeoutMessage: 'Running the fix replay simulation took too long.',
  })
}

export function getDashboard(investigationId) {
  return request(`/api/investigations/${encodeURIComponent(investigationId)}/dashboard`, {
    timeoutMs: READ_TIMEOUT_MS,
    timeoutMessage: 'Loading the dashboard took too long.',
  })
}

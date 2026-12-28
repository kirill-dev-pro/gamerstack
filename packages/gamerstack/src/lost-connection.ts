// Errors that mean the database was not reached, or its answer never came
// back: a pooled connection the far side had already closed, a refused or
// timed-out socket, or the edge in front of it answering 502 for a moment.
const CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_SOCKET',
  'ConnectionClosed',
  'ConnectionRefused',
])
const MESSAGE =
  /\b(ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|ETIMEDOUT)\b|socket connection was closed unexpectedly|^fetch failed/i
const STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524])

export function isLostConnection(error: unknown): boolean {
  let current = error
  // The driver wraps the real reason in `cause`.
  for (let depth = 0; depth < 6; depth++) {
    if (current === null || typeof current !== 'object') return false
    const { code, status, message, cause } = current as Record<string, unknown>
    if (typeof code === 'string' && CODES.has(code)) return true
    if (typeof status === 'number' && STATUSES.has(status)) return true
    if (typeof message === 'string' && MESSAGE.test(message)) return true
    current = cause
  }
  return false
}

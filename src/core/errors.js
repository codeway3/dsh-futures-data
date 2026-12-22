export class FuturesDataError extends Error {
  constructor(code, message, { source = null, retryable = false, cause = null } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'FuturesDataError'
    this.code = code
    this.source = source
    this.retryable = retryable
  }
}

export function invalidRequest(message) {
  return new FuturesDataError('INVALID_REQUEST', message)
}

export function capabilityUnavailable(message, source = null) {
  return new FuturesDataError('CAPABILITY_UNAVAILABLE', message, { source })
}

export function abortError(message = '请求已取消') {
  const err = new Error(message)
  err.name = 'AbortError'
  err.code = 'ABORT_ERR'
  return err
}

export function isAbortError(error) {
  return error?.name === 'AbortError' || error?.code === 'ABORT_ERR'
}

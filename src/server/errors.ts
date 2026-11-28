/** Domain error with HTTP mapping. Thrown by services, rendered by api wrapper. */
export class BusinessError extends Error {
  code: string
  details?: unknown
  constructor(code: string, message: string, details?: unknown) {
    super(message)
    this.code = code
    this.details = details
  }
}

export class ApiError extends BusinessError {}

export class AppError extends Error {
  constructor(message, statusCode = 500, { code, details } = {}) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace?.(this, AppError);
  }

  static badRequest(message = 'Bad request', opts) {
    return new AppError(message, 400, opts);
  }
  static unauthorized(message = 'Authentication required', opts) {
    return new AppError(message, 401, { code: 'UNAUTHORIZED', ...opts });
  }
  static forbidden(message = 'You are not authorized to access this resource', opts) {
    return new AppError(message, 403, { code: 'FORBIDDEN', ...opts });
  }
  static notFound(message = 'Resource not found', opts) {
    return new AppError(message, 404, { code: 'NOT_FOUND', ...opts });
  }
  static conflict(message = 'Resource already exists', opts) {
    return new AppError(message, 409, { code: 'CONFLICT', ...opts });
  }
  static unprocessable(message = 'Validation failed', details) {
    return new AppError(message, 422, { code: 'VALIDATION_ERROR', details });
  }
  static serviceUnavailable(message = 'Service temporarily unavailable', opts) {
    return new AppError(message, 503, { code: 'SERVICE_UNAVAILABLE', ...opts });
  }
  static tooManyRequests(message = 'Too many requests, please try again later') {
    return new AppError(message, 429, { code: 'RATE_LIMITED' });
  }
}

export class GeckoqlError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(message: string, code = 'GECKOQL_ERROR', statusCode = 500, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ValidationError extends GeckoqlError {
  constructor(message: string, details?: unknown) {
    super(message, 'VALIDATION_ERROR', 400, details);
  }
}

export class SecurityPolicyError extends GeckoqlError {
  constructor(message: string, details?: unknown) {
    super(message, 'SECURITY_POLICY_ERROR', 403, details);
  }
}

export class ConnectionError extends GeckoqlError {
  constructor(message: string, details?: unknown) {
    super(message, 'CONNECTION_ERROR', 502, details);
  }
}

export class CompilationError extends GeckoqlError {
  constructor(message: string, details?: unknown) {
    super(message, 'COMPILATION_ERROR', 422, details);
  }
}

export class NotFoundError extends GeckoqlError {
  constructor(message: string, details?: unknown) {
    super(message, 'NOT_FOUND', 404, details);
  }
}

export class ModelNotLoadedError extends GeckoqlError {
  constructor(message = 'No local inference model is currently loaded.') {
    super(message, 'MODEL_NOT_LOADED', 503);
  }
}

export class InsufficientResourcesError extends GeckoqlError {
  constructor(message: string) {
    super(message, 'INSUFFICIENT_RESOURCES', 507);
  }
}

export class UnsupportedCapabilityError extends GeckoqlError {
  constructor(message: string) {
    super(message, 'UNSUPPORTED_CAPABILITY', 501);
  }
}

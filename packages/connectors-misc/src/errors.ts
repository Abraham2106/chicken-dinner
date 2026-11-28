// Errores tipados compartidos por todos los clientes del paquete.
// Ningún error se representa con `false`, `null` ni una lista vacía: un fallo
// siempre lanza ConnectorError con un código estable y el proveedor implicado.

export const CONNECTOR_ERROR_CODES = [
  'invalid_request',
  'auth',
  'not_found',
  'rate_limited',
  'remote',
  'transport',
  'malformed',
  'api_error',
] as const;

export type ConnectorErrorCode = (typeof CONNECTOR_ERROR_CODES)[number];

export type ConnectorProvider =
  | 'exa'
  | 'tavily'
  | 'firecrawl'
  | 'agentmail'
  | 'resend'
  | 'slack'
  | 'github';

export interface ConnectorErrorOptions {
  readonly cause?: unknown;
  readonly status?: number;
  readonly provider?: ConnectorProvider;
}

export class ConnectorError extends Error {
  readonly code: ConnectorErrorCode;
  readonly status: number | null;
  readonly provider: ConnectorProvider | null;

  constructor(code: ConnectorErrorCode, message: string, options: ConnectorErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'ConnectorError';
    this.code = code;
    this.status = options.status ?? null;
    this.provider = options.provider ?? null;
  }
}

export function isConnectorError(error: unknown, code?: ConnectorErrorCode): error is ConnectorError {
  return error instanceof ConnectorError && (code === undefined || error.code === code);
}

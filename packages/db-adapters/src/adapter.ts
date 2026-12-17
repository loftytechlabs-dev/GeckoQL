import type {
  DatabaseCapabilities,
  ExplainPlanResult,
  SqlConnectResult,
  SqlConnectionConfig,
  SqlEngineType,
  SqlProcedureInfo,
  SqlQueryResult,
} from '@geckoql/shared';

export interface ExecuteQueryOptions {
  params?: unknown[];
  signal?: AbortSignal;
  timeoutMs?: number;
  maxRows?: number;
  queryId?: string;
}

export interface DatabaseAdapter {
  readonly engine: SqlEngineType;
  getCapabilities(): DatabaseCapabilities;
  connect(config: SqlConnectionConfig): Promise<SqlConnectResult>;
  listProcedures?(config: SqlConnectionConfig): Promise<SqlProcedureInfo[]>;
  execute(config: SqlConnectionConfig, query: string, options?: ExecuteQueryOptions): Promise<SqlQueryResult>;
  explain(config: SqlConnectionConfig, query: string): Promise<ExplainPlanResult>;
  cancelQuery?(queryId: string): Promise<boolean>;
  beginTransaction?(config: SqlConnectionConfig): Promise<string>;
  commitTransaction?(txId: string): Promise<boolean>;
  rollbackTransaction?(txId: string): Promise<boolean>;
  executeInTransaction?(txId: string, query: string, params?: unknown[]): Promise<SqlQueryResult>;
}

export function classifyDbError(
  message: string
): SqlQueryResult['errorClassification'] {
  const lower = (message || '').toLowerCase();
  if (lower.includes('cancel') || lower.includes('abort')) return 'cancelled';
  if (lower.includes('timeout') || lower.includes('timed out')) return 'timeout';
  if (lower.includes('syntax error') || lower.includes('parse error') || lower.includes('near "')) return 'syntax';
  if (
    lower.includes('no such table') ||
    lower.includes('no such column') ||
    lower.includes('does not exist') ||
    lower.includes('unknown column') ||
    lower.includes("doesn't exist")
  ) {
    return 'schema';
  }
  if (
    lower.includes('constraint') ||
    lower.includes('unique') ||
    lower.includes('foreign key') ||
    lower.includes('not null') ||
    lower.includes('duplicate entry')
  ) {
    return 'constraint';
  }
  if (lower.includes('permission') || lower.includes('access denied') || lower.includes('read-only')) {
    return 'permission';
  }
  if (lower.includes('econnrefused') || lower.includes('enotfound') || lower.includes('connection')) {
    return 'connection';
  }
  return 'unknown';
}

export function classifyConnectError(
  message: string
): SqlConnectResult['errorClassification'] {
  const lower = (message || '').toLowerCase();
  if (lower.includes('not installed') || lower.includes('enoent') || lower.includes('driver')) {
    return 'driver_missing';
  }
  if (lower.includes('ssl') || lower.includes('certificate') || lower.includes('tls')) return 'ssl';
  if (lower.includes('password') || lower.includes('authentication') || lower.includes('access denied')) {
    return 'auth';
  }
  if (lower.includes('does not exist') || lower.includes('unknown database') || lower.includes('enoent')) {
    return 'not_found';
  }
  if (lower.includes('econnrefused') || lower.includes('etimedout') || lower.includes('enotfound')) {
    return 'network';
  }
  return 'unknown';
}

import type {
  DatabaseCapabilities,
  ExplainPlanResult,
  SqlConnectResult,
  SqlConnectionConfig,
  SqlQueryResult,
} from '@geckoql/shared';
import { classifySqlStatement } from '@geckoql/security';
import { classifyConnectError, classifyDbError, type DatabaseAdapter, type ExecuteQueryOptions } from './adapter.js';

export class LoftyDbAdapter implements DatabaseAdapter {
  public readonly engine = 'loftydb' as const;

  public getCapabilities(): DatabaseCapabilities {
    return {
      transactions: false,
      explain: false,
      cancellation: true,
      parameterized: false,
      ssl: false,
      ddl: false,
      storedProcedures: false,
      triggers: false,
      schemaSwitch: false,
      unsupportedNotes: [
        'LoftyDB exposes HTTP /collections and /sql endpoints; transactions, EXPLAIN plans, triggers, and stored procedures are not supported.',
      ],
    };
  }

  private getBaseUrl(config: SqlConnectionConfig): string {
    return `http://${config.host || '127.0.0.1'}:${config.port || 8090}`;
  }

  public async connect(config: SqlConnectionConfig): Promise<SqlConnectResult> {
    const baseUrl = this.getBaseUrl(config);
    try {
      const res = await fetch(`${baseUrl}/collections`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error(`LoftyDB returned HTTP ${res.status}`);
      const json = (await res.json()) as any;
      const cols: string[] = Array.isArray(json?.collections)
        ? json.collections
        : Array.isArray(json)
        ? json
        : [];

      return {
        connected: true,
        connectionId: config.id || `loftydb:${baseUrl}`,
        engine: 'loftydb',
        targetLabel: `LoftyDB (${baseUrl})`,
        tables: cols.map((name) => ({
          name: String(name),
          type: 'table',
          columns: [
            { name: 'id', type: 'TEXT', primaryKey: true },
            { name: 'data', type: 'JSON' },
          ],
        })),
        procedures: [],
        capabilities: this.getCapabilities(),
        version: 'LoftyDB HTTP SQL',
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      return {
        connected: false,
        engine: 'loftydb',
        targetLabel: `LoftyDB (${baseUrl})`,
        tables: [],
        capabilities: this.getCapabilities(),
        error: msg,
        errorClassification: classifyConnectError(msg),
      };
    }
  }

  public async execute(
    config: SqlConnectionConfig,
    query: string,
    options?: ExecuteQueryOptions
  ): Promise<SqlQueryResult> {
    const start = Date.now();
    const baseUrl = this.getBaseUrl(config);
    const category = classifySqlStatement(query);
    try {
      const timeoutSignal = AbortSignal.timeout(options?.timeoutMs ?? 12000);
      const signal = options?.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
      const res = await fetch(`${baseUrl}/sql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
        signal,
      });
      const json = (await res.json()) as any;
      if (!res.ok) {
        const msg = json?.error || `LoftyDB HTTP ${res.status}`;
        return {
          success: false,
          columns: [],
          rows: [],
          rowCount: 0,
          durationMs: Date.now() - start,
          statementCategory: category,
          error: msg,
          errorClassification: classifyDbError(msg),
        };
      }

      const rows: Array<Record<string, unknown>> = Array.isArray(json?.rows)
        ? json.rows
        : Array.isArray(json)
        ? json
        : [];
      const columns =
        Array.isArray(json?.columns) && json.columns.length > 0
          ? json.columns
          : rows.length > 0
          ? Object.keys(rows[0])
          : [];
      return {
        success: true,
        columns,
        rows,
        rowCount: rows.length,
        durationMs: Date.now() - start,
        statementCategory: category,
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: Date.now() - start,
        statementCategory: category,
        error: msg,
        errorClassification: classifyDbError(msg),
      };
    }
  }

  public async explain(): Promise<ExplainPlanResult> {
    return {
      supported: false,
      engine: 'loftydb',
      rawPlan: '',
      nodes: [],
      warnings: [],
      durationMs: 0,
      error: 'LoftyDB does not support EXPLAIN execution plans.',
    };
  }
}

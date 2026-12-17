import * as crypto from 'node:crypto';
import type {
  DatabaseCapabilities,
  ExplainPlanResult,
  SqlConnectResult,
  SqlConnectionConfig,
  SqlEngineType,
  SqlQueryResult,
} from '@geckoql/shared';
import type { DatabaseAdapter, ExecuteQueryOptions } from './adapter.js';
import { DuckDbAdapter } from './duckdbAdapter.js';
import { LoftyDbAdapter } from './loftydbAdapter.js';
import { MssqlAdapter } from './mssqlAdapter.js';
import { MysqlAdapter } from './mysqlAdapter.js';
import { PostgresAdapter } from './postgresAdapter.js';
import { SqliteAdapter } from './sqliteAdapter.js';

export interface ActiveRunningQuery {
  queryId: string;
  engine: SqlEngineType;
  connectionLabel: string;
  sql: string;
  startedAt: number;
  controller: AbortController;
}

export class DatabaseManager {
  private adapters = new Map<SqlEngineType, DatabaseAdapter>();
  private runningQueries = new Map<string, ActiveRunningQuery>();
  private transactionEngineMap = new Map<string, SqlEngineType>();

  constructor() {
    this.registerAdapter(new SqliteAdapter());
    this.registerAdapter(new PostgresAdapter());
    this.registerAdapter(new MysqlAdapter('mysql'));
    this.registerAdapter(new MysqlAdapter('mariadb'));
    this.registerAdapter(new DuckDbAdapter());
    this.registerAdapter(new MssqlAdapter());
    this.registerAdapter(new LoftyDbAdapter());
  }

  public registerAdapter(adapter: DatabaseAdapter): void {
    this.adapters.set(adapter.engine, adapter);
  }

  public getAdapter(engine: SqlEngineType): DatabaseAdapter {
    const adapter = this.adapters.get(engine);
    if (!adapter) {
      throw new Error(`No database adapter registered for engine "${engine}".`);
    }
    return adapter;
  }

  public getCapabilities(engine: SqlEngineType): DatabaseCapabilities {
    return this.getAdapter(engine).getCapabilities();
  }

  public async connect(config: SqlConnectionConfig): Promise<SqlConnectResult> {
    return this.getAdapter(config.engine).connect(config);
  }

  public async execute(
    config: SqlConnectionConfig,
    query: string,
    options?: ExecuteQueryOptions
  ): Promise<SqlQueryResult> {
    const adapter = this.getAdapter(config.engine);
    const queryId = options?.queryId || `q_${crypto.randomUUID()}`;
    const controller = new AbortController();

    if (options?.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    const label = config.name || config.filePath || `${config.database || config.engine}@${config.host || '127.0.0.1'}`;
    this.runningQueries.set(queryId, {
      queryId,
      engine: config.engine,
      connectionLabel: label,
      sql: query.slice(0, 500),
      startedAt: Date.now(),
      controller,
    });

    try {
      return await adapter.execute(config, query, {
        ...options,
        queryId,
        signal: controller.signal,
      });
    } finally {
      this.runningQueries.delete(queryId);
    }
  }

  public async cancelQuery(queryId: string): Promise<boolean> {
    const entry = this.runningQueries.get(queryId);
    if (!entry) return false;
    entry.controller.abort();
    const adapter = this.adapters.get(entry.engine);
    if (adapter?.cancelQuery) {
      await adapter.cancelQuery(queryId).catch(() => false);
    }
    return true;
  }

  public getRunningQueries(): Array<{ queryId: string; connectionLabel: string; sql: string; startedAt: number }> {
    return Array.from(this.runningQueries.values()).map((q) => ({
      queryId: q.queryId,
      connectionLabel: q.connectionLabel,
      sql: q.sql,
      startedAt: q.startedAt,
    }));
  }

  public async explain(config: SqlConnectionConfig, query: string): Promise<ExplainPlanResult> {
    return this.getAdapter(config.engine).explain(config, query);
  }

  public async beginTransaction(config: SqlConnectionConfig): Promise<string> {
    const adapter = this.getAdapter(config.engine);
    if (!adapter.beginTransaction) {
      throw new Error(`${config.engine.toUpperCase()} adapter does not support stateful multi-step transactions.`);
    }
    const txId = await adapter.beginTransaction(config);
    this.transactionEngineMap.set(txId, config.engine);
    return txId;
  }

  public async commitTransaction(txId: string): Promise<boolean> {
    const engine = this.transactionEngineMap.get(txId);
    if (!engine) return false;
    const adapter = this.getAdapter(engine);
    this.transactionEngineMap.delete(txId);
    return adapter.commitTransaction ? adapter.commitTransaction(txId) : false;
  }

  public async rollbackTransaction(txId: string): Promise<boolean> {
    const engine = this.transactionEngineMap.get(txId);
    if (!engine) return false;
    const adapter = this.getAdapter(engine);
    this.transactionEngineMap.delete(txId);
    return adapter.rollbackTransaction ? adapter.rollbackTransaction(txId) : false;
  }

  public async executeInTransaction(txId: string, query: string, params?: unknown[]): Promise<SqlQueryResult> {
    const engine = this.transactionEngineMap.get(txId);
    if (!engine) {
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: 0,
        error: 'Transaction not found or already closed.',
      };
    }
    const adapter = this.getAdapter(engine);
    if (!adapter.executeInTransaction) {
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: 0,
        error: `${engine} does not support executeInTransaction.`,
      };
    }
    return adapter.executeInTransaction(txId, query, params);
  }
}

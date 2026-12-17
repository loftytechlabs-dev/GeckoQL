import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type {
  DatabaseCapabilities,
  ExplainPlanResult,
  SqlConnectResult,
  SqlConnectionConfig,
  SqlQueryResult,
  SqlTableSchema,
} from '@geckoql/shared';
import { classifySqlStatement } from '@geckoql/security';
import { classifyConnectError, classifyDbError, type DatabaseAdapter, type ExecuteQueryOptions } from './adapter.js';
import { commandExists, execFilePromise } from './processExec.js';

export class DuckDbAdapter implements DatabaseAdapter {
  public readonly engine = 'duckdb' as const;

  public getCapabilities(): DatabaseCapabilities {
    return {
      transactions: false,
      explain: true,
      cancellation: true,
      parameterized: false,
      ssl: false,
      ddl: true,
      storedProcedures: false,
      triggers: false,
      schemaSwitch: true,
      unsupportedNotes: ['DuckDB adapter uses the `duckdb` CLI; interactive multi-call transactions and parameterized binding require the native Node driver.'],
    };
  }

  public async connect(config: SqlConnectionConfig): Promise<SqlConnectResult> {
    try {
      const hasDuckDb = await commandExists('duckdb');
      if (!hasDuckDb) {
        return {
          connected: false,
          engine: 'duckdb',
          targetLabel: config.filePath || 'DuckDB',
          tables: [],
          capabilities: this.getCapabilities(),
          error: 'DuckDB CLI (`duckdb`) is not installed on this system. Install via `brew install duckdb` or duckdb.org.',
          errorClassification: 'driver_missing',
        };
      }

      const filePath = (config.filePath || '').trim() || ':memory:';
      if (filePath !== ':memory:') {
        await fs.access(filePath);
      }

      const verRes = await execFilePromise('duckdb', [filePath, '-noheader', '-csv', '-c', 'SELECT version();']);
      if (verRes.exitCode !== 0) {
        throw new Error(verRes.stderr || 'Failed to open DuckDB database.');
      }

      const schemaSql = `
        SELECT table_schema, table_name, table_type
        FROM information_schema.tables
        WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
        ORDER BY table_schema, table_name;
      `;
      const tblRes = await execFilePromise('duckdb', [filePath, '-json', '-c', schemaSql]);
      const items: any[] = tblRes.stdout.trim() ? JSON.parse(tblRes.stdout) : [];

      const colRes = await execFilePromise('duckdb', [
        filePath,
        '-json',
        '-c',
        `SELECT table_schema, table_name, column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
         ORDER BY table_schema, table_name, ordinal_position;`,
      ]);
      const cols: any[] = colRes.stdout.trim() ? JSON.parse(colRes.stdout) : [];

      const tableMap = new Map<string, SqlTableSchema>();
      for (const t of items) {
        const key = `${t.table_schema}.${t.table_name}`;
        tableMap.set(key, {
          name: String(t.table_name),
          schema: String(t.table_schema),
          type: String(t.table_type).toLowerCase().includes('view') ? 'view' : 'table',
          columns: [],
          foreignKeys: [],
          indexes: [],
        });
      }

      for (const c of cols) {
        const tbl = tableMap.get(`${c.table_schema}.${c.table_name}`);
        if (!tbl) continue;
        tbl.columns.push({
          name: String(c.column_name),
          type: String(c.data_type),
          nullable: c.is_nullable === 'YES',
          defaultValue: c.column_default ?? null,
        });
      }

      return {
        connected: true,
        connectionId: config.id || `duckdb:${filePath}`,
        engine: 'duckdb',
        targetLabel: filePath === ':memory:' ? 'DuckDB (:memory:)' : path.basename(filePath),
        tables: Array.from(tableMap.values()),
        procedures: [],
        capabilities: this.getCapabilities(),
        version: `DuckDB ${verRes.stdout.trim()}`,
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      return {
        connected: false,
        engine: 'duckdb',
        targetLabel: config.filePath || 'DuckDB',
        tables: [],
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
    const category = classifySqlStatement(query);
    const hasDuckDb = await commandExists('duckdb');
    if (!hasDuckDb) {
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: Date.now() - start,
        statementCategory: category,
        error: 'DuckDB CLI (`duckdb`) is not installed on this system.',
        errorClassification: 'connection',
      };
    }

    const filePath = (config.filePath || '').trim() || ':memory:';
    const maxRows = options?.maxRows ?? config.maxRows ?? 5000;
    const res = await execFilePromise(
      'duckdb',
      [filePath, '-json'],
      undefined,
      query,
      options?.timeoutMs ?? 20000,
      options?.signal
    );

    if (res.exitCode !== 0) {
      const msg = res.stderr.trim() || 'DuckDB query failed.';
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

    const out = res.stdout.trim();
    if (!out) {
      return {
        success: true,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: Date.now() - start,
        statementCategory: category,
        message: `${category} executed successfully.`,
      };
    }

    try {
      const parsed = JSON.parse(out);
      if (Array.isArray(parsed)) {
        const truncated = parsed.length > maxRows;
        const rows = truncated ? parsed.slice(0, maxRows) : parsed;
        const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
        return {
          success: true,
          columns,
          rows,
          rowCount: rows.length,
          truncated,
          durationMs: Date.now() - start,
          statementCategory: category,
        };
      }
    } catch {}

    return {
      success: true,
      columns: ['output'],
      rows: [{ output: out }],
      rowCount: 1,
      durationMs: Date.now() - start,
      statementCategory: category,
    };
  }

  public async explain(config: SqlConnectionConfig, query: string): Promise<ExplainPlanResult> {
    const start = Date.now();
    const clean = query.trim().replace(/^EXPLAIN\s+/i, '');
    const res = await this.execute(config, `EXPLAIN ${clean}`);
    if (!res.success) {
      return {
        supported: true,
        engine: 'duckdb',
        rawPlan: res.error || '',
        nodes: [],
        warnings: [],
        durationMs: Date.now() - start,
        error: res.error,
      };
    }
    const rawPlan = res.rows.map((r) => Object.values(r).join('\n')).join('\n');
    const isSeqScan = /SEQ_SCAN/i.test(rawPlan);
    return {
      supported: true,
      engine: 'duckdb',
      rawPlan,
      nodes: [{ id: '0', operation: 'DuckDB Physical Plan', detail: rawPlan, warning: isSeqScan ? 'full_scan' : undefined }],
      warnings: isSeqScan ? ['Sequential scan (SEQ_SCAN) detected in DuckDB plan.'] : [],
      durationMs: Date.now() - start,
    };
  }
}

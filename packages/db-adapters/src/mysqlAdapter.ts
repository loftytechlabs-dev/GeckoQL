import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import mysql, { type Connection, type ConnectionOptions } from 'mysql2/promise';
import type {
  DatabaseCapabilities,
  ExplainPlanResult,
  SqlConnectResult,
  SqlConnectionConfig,
  SqlProcedureInfo,
  SqlQueryResult,
  SqlTableSchema,
} from '@geckoql/shared';
import { classifySqlStatement } from '@geckoql/security';
import { classifyConnectError, classifyDbError, type DatabaseAdapter, type ExecuteQueryOptions } from './adapter.js';

export class MysqlAdapter implements DatabaseAdapter {
  public readonly engine: 'mysql' | 'mariadb';
  private activeQueries = new Map<string, { config: SqlConnectionConfig; threadId?: number }>();
  private transactions = new Map<string, Connection>();

  constructor(engine: 'mysql' | 'mariadb' = 'mysql') {
    this.engine = engine;
  }

  public getCapabilities(): DatabaseCapabilities {
    return {
      transactions: true,
      explain: true,
      cancellation: true,
      parameterized: true,
      ssl: true,
      ddl: true,
      storedProcedures: true,
      triggers: true,
      schemaSwitch: true,
    };
  }

  private buildOptions(config: SqlConnectionConfig): ConnectionOptions {
    const host = config.host || '127.0.0.1';
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    const opts: ConnectionOptions = {
      host,
      port: config.port || 3306,
      database: config.database || undefined,
      user: config.username || 'root',
      password: config.password || '',
      connectTimeout: 6000,
      multipleStatements: false,
      allowPublicKeyRetrieval: config.allowPublicKeyRetrieval ?? (!config.ssl?.enabled && isLoopback),
    };

    if (config.ssl?.enabled) {
      opts.ssl = {
        rejectUnauthorized: config.ssl.rejectUnauthorized ?? true,
        ca: config.ssl.caPath ? fs.readFileSync(config.ssl.caPath, 'utf8') : undefined,
      };
    }
    return opts;
  }

  public async connect(config: SqlConnectionConfig): Promise<SqlConnectResult> {
    let conn: Connection | undefined;
    try {
      conn = await mysql.createConnection(this.buildOptions(config));
      const [verRows] = (await conn.query('SELECT VERSION() AS ver')) as any[];
      const versionStr = String(verRows?.[0]?.ver || '');
      const detectedEngine =
        this.engine === 'mariadb' || versionStr.toLowerCase().includes('mariadb') ? 'mariadb' : 'mysql';

      const [dbRows] = (await conn.query('SHOW DATABASES')) as any[];
      const availableDatabases = (dbRows || []).map((r: any) => String(Object.values(r)[0]));

      const targetDb = config.database;
      const whereSchema = targetDb
        ? 't.table_schema = ?'
        : "t.table_schema NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')";
      const params = targetDb ? [targetDb] : [];

      const [colRows] = (await conn.query(
        `SELECT t.table_schema, t.table_name, t.table_type, c.column_name, c.column_type, c.is_nullable, c.column_default, c.column_key, c.extra
         FROM information_schema.tables t
         JOIN information_schema.columns c
           ON t.table_schema = c.table_schema AND t.table_name = c.table_name
         WHERE ${whereSchema}
         ORDER BY t.table_schema, t.table_name, c.ordinal_position`,
        params
      )) as any[];

      const tableMap = new Map<string, SqlTableSchema>();
      for (const r of colRows || []) {
        const schema = r.table_schema ?? r.TABLE_SCHEMA;
        const tableName = r.table_name ?? r.TABLE_NAME;
        const key = `${schema}.${tableName}`;
        if (!tableMap.has(key)) {
          const tableType = String(r.table_type ?? r.TABLE_TYPE ?? 'BASE TABLE');
          tableMap.set(key, {
            name: String(tableName),
            schema: String(schema),
            type: tableType.toLowerCase().includes('view') ? 'view' : 'table',
            columns: [],
            foreignKeys: [],
            indexes: [],
            constraints: [],
            triggers: [],
          });
        }
        const colKey = String(r.column_key ?? r.COLUMN_KEY ?? '');
        const extra = String(r.extra ?? r.EXTRA ?? '');
        tableMap.get(key)!.columns.push({
          name: String(r.column_name ?? r.COLUMN_NAME),
          type: String(r.column_type ?? r.COLUMN_TYPE),
          nullable: String(r.is_nullable ?? r.IS_NULLABLE) === 'YES',
          primaryKey: colKey === 'PRI',
          isUnique: colKey === 'UNI',
          autoIncrement: extra.toLowerCase().includes('auto_increment'),
          defaultValue: r.column_default ?? r.COLUMN_DEFAULT ?? null,
        });
      }

      const [keyRows] = (await conn.query(
        `SELECT table_schema, table_name, column_name, constraint_name, referenced_table_name, referenced_column_name
         FROM information_schema.key_column_usage
         WHERE ${whereSchema.replace(/t\./g, '')}
           AND (constraint_name = 'PRIMARY' OR referenced_table_name IS NOT NULL)`,
        params
      )) as any[];
      for (const r of keyRows || []) {
        const tbl = tableMap.get(`${r.table_schema ?? r.TABLE_SCHEMA}.${r.table_name ?? r.TABLE_NAME}`);
        if (!tbl) continue;
        const refTable = r.referenced_table_name ?? r.REFERENCED_TABLE_NAME;
        const refCol = r.referenced_column_name ?? r.REFERENCED_COLUMN_NAME;
        const colName = r.column_name ?? r.COLUMN_NAME;
        const constraintName = r.constraint_name ?? r.CONSTRAINT_NAME;
        if (refTable) {
          tbl.foreignKeys!.push({
            name: String(constraintName),
            column: String(colName),
            referencesTable: String(refTable),
            referencesColumn: String(refCol),
          });
          tbl.constraints!.push({
            name: String(constraintName),
            type: 'FOREIGN KEY',
            columns: [String(colName)],
            definition: `REFERENCES ${refTable}(${refCol})`,
          });
        } else if (constraintName === 'PRIMARY') {
          tbl.constraints!.push({
            name: 'PRIMARY',
            type: 'PRIMARY KEY',
            columns: [String(colName)],
          });
        }
      }

      const [idxRows] = (await conn.query(
        `SELECT table_schema, table_name, index_name, non_unique, column_name
         FROM information_schema.statistics
         WHERE ${whereSchema.replace(/t\./g, '')}
         ORDER BY seq_in_index`,
        params
      )) as any[];
      for (const r of idxRows || []) {
        const tbl = tableMap.get(`${r.table_schema ?? r.TABLE_SCHEMA}.${r.table_name ?? r.TABLE_NAME}`);
        if (!tbl) continue;
        const idxName = String(r.index_name ?? r.INDEX_NAME);
        const colName = String(r.column_name ?? r.COLUMN_NAME);
        const existing = tbl.indexes!.find((i) => i.name === idxName);
        if (existing) {
          existing.columns = [...(existing.columns || []), colName];
        } else {
          tbl.indexes!.push({
            name: idxName,
            unique: Number(r.non_unique ?? r.NON_UNIQUE) === 0,
            columns: [colName],
          });
        }
      }

      const [trigRows] = (await conn.query(
        `SELECT event_object_schema, event_object_table, trigger_name, action_timing, event_manipulation
         FROM information_schema.triggers
         WHERE ${whereSchema.replace(/t\.table_schema/g, 'event_object_schema')}`,
        params
      )) as any[];
      for (const r of trigRows || []) {
        const tbl = tableMap.get(`${r.event_object_schema ?? r.EVENT_OBJECT_SCHEMA}.${r.event_object_table ?? r.EVENT_OBJECT_TABLE}`);
        if (!tbl) continue;
        tbl.triggers!.push({
          name: String(r.trigger_name ?? r.TRIGGER_NAME),
          tableName: String(r.event_object_table ?? r.EVENT_OBJECT_TABLE),
          timing: String(r.action_timing ?? r.ACTION_TIMING),
          event: String(r.event_manipulation ?? r.EVENT_MANIPULATION),
        });
      }

      const [procRows] = (await conn.query(
        `SELECT routine_schema, routine_name, routine_type, data_type
         FROM information_schema.routines
         WHERE ${whereSchema.replace(/t\.table_schema/g, 'routine_schema')}
         LIMIT 200`,
        params
      )) as any[];
      const procedures: SqlProcedureInfo[] = (procRows || []).map((r: any) => ({
        name: String(r.routine_name ?? r.ROUTINE_NAME),
        schema: String(r.routine_schema ?? r.ROUTINE_SCHEMA),
        type: String(r.routine_type ?? r.ROUTINE_TYPE).toLowerCase() === 'procedure' ? 'procedure' : 'function',
        returnType: r.data_type ?? r.DATA_TYPE ?? undefined,
      }));

      return {
        connected: true,
        connectionId: config.id || `${detectedEngine}:${config.host || '127.0.0.1'}:${config.port || 3306}/${config.database || ''}`,
        engine: detectedEngine,
        targetLabel: `${config.database || detectedEngine} @ ${config.host || '127.0.0.1'}`,
        availableDatabases,
        tables: Array.from(tableMap.values()),
        procedures,
        capabilities: this.getCapabilities(),
        version: `${detectedEngine === 'mariadb' ? 'MariaDB' : 'MySQL'} ${versionStr}`,
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      return {
        connected: false,
        engine: this.engine,
        targetLabel: `${config.database || this.engine} @ ${config.host || '127.0.0.1'}`,
        tables: [],
        error: msg,
        errorClassification: classifyConnectError(msg),
      };
    } finally {
      await conn?.end().catch(() => {});
    }
  }

  public async execute(
    config: SqlConnectionConfig,
    query: string,
    options?: ExecuteQueryOptions
  ): Promise<SqlQueryResult> {
    const start = Date.now();
    const category = classifySqlStatement(query);
    const maxRows = options?.maxRows ?? config.maxRows ?? 5000;
    let conn: Connection | undefined;
    const queryId = options?.queryId;

    const onAbort = () => {
      if (queryId) void this.cancelQuery(queryId);
      void conn?.destroy();
    };

    try {
      conn = await mysql.createConnection(this.buildOptions(config));
      if (queryId) {
        this.activeQueries.set(queryId, { config, threadId: conn.threadId ?? undefined });
      }
      options?.signal?.addEventListener('abort', onAbort, { once: true });

      const objectDdl = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:PROCEDURE|TRIGGER)\b/i.test(query);
      const [res, fields] = (objectDdl
        ? await conn.query({ sql: query, timeout: options?.timeoutMs ?? config.timeoutMs ?? 20000 })
        : await conn.execute({ sql: query, values: options?.params, timeout: options?.timeoutMs ?? config.timeoutMs ?? 20000 })) as [any, any];

      if (Array.isArray(res)) {
        const truncated = res.length > maxRows;
        const rows = truncated ? res.slice(0, maxRows) : res;
        const columns = Array.isArray(fields) && fields.length > 0
          ? fields.map((f: any) => f.name)
          : rows[0]
          ? Object.keys(rows[0])
          : [];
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

      const affected = Number(res?.affectedRows ?? 0);
      return {
        success: true,
        columns: [],
        rows: [],
        rowCount: affected,
        durationMs: Date.now() - start,
        statementCategory: category,
        message: `${category} executed successfully (${affected} row${affected === 1 ? '' : 's'} affected).`,
      };
    } catch (err: any) {
      const msg = options?.signal?.aborted ? 'Query cancelled.' : err?.message || String(err);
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
    } finally {
      options?.signal?.removeEventListener('abort', onAbort);
      if (queryId) this.activeQueries.delete(queryId);
      await conn?.end().catch(() => {});
    }
  }

  public async cancelQuery(queryId: string): Promise<boolean> {
    const entry = this.activeQueries.get(queryId);
    if (!entry?.threadId) return false;
    let killConn: Connection | undefined;
    try {
      killConn = await mysql.createConnection(this.buildOptions(entry.config));
      await killConn.query(`KILL QUERY ${Number(entry.threadId)}`);
      return true;
    } catch {
      return false;
    } finally {
      await killConn?.end().catch(() => {});
    }
  }

  public async explain(config: SqlConnectionConfig, query: string): Promise<ExplainPlanResult> {
    const start = Date.now();
    const clean = query.trim().replace(/^EXPLAIN\s+(?:FORMAT\s*=\s*\w+\s+)?/i, '');
    const res = await this.execute(config, `EXPLAIN FORMAT=JSON ${clean}`);
    if (!res.success) {
      return {
        supported: true,
        engine: this.engine,
        rawPlan: res.error || '',
        nodes: [],
        warnings: [],
        durationMs: Date.now() - start,
        error: res.error,
      };
    }

    const rawText = String(res.rows[0]?.EXPLAIN ?? JSON.stringify(res.rows, null, 2));
    const warnings: string[] = [];
    const nodes: ExplainPlanResult['nodes'] = [];

    try {
      const parsed = JSON.parse(rawText);
      const qb = parsed?.query_block;
      const scanBlock = (obj: any, label = 'query_block') => {
        if (!obj || typeof obj !== 'object') return;
        if (obj.table) {
          const t = obj.table;
          const access = String(t.access_type || '');
          const isFull = access === 'ALL';
          if (isFull) {
            warnings.push(`Full table scan (access_type=ALL) on ${t.table_name}`);
          }
          nodes.push({
            id: `${nodes.length}`,
            operation: `${label}: ${access || 'scan'}`,
            relation: t.table_name,
            rows: typeof t.rows_examined_per_scan === 'number' ? t.rows_examined_per_scan : undefined,
            detail: t.key ? `Key: ${t.key}` : t.attached_condition ? `Filter: ${t.attached_condition}` : undefined,
            warning: isFull ? 'full_scan' : undefined,
          });
        }
        if (obj.ordering_operation?.using_filesort) {
          warnings.push('Using filesort for ORDER BY');
          nodes.push({
            id: `${nodes.length}`,
            operation: 'Filesort',
            warning: 'expensive_sort',
          });
        }
        for (const key of Object.keys(obj)) {
          const val = obj[key];
          if (Array.isArray(val)) val.forEach((item) => scanBlock(item, key));
          else if (val && typeof val === 'object' && key !== 'table') scanBlock(val, key);
        }
      };
      if (qb) scanBlock(qb);
    } catch {
      nodes.push({ id: '0', operation: 'EXPLAIN', detail: rawText });
    }

    return {
      supported: true,
      engine: this.engine,
      rawPlan: rawText,
      nodes,
      warnings,
      durationMs: Date.now() - start,
    };
  }

  public async beginTransaction(config: SqlConnectionConfig): Promise<string> {
    const conn = await mysql.createConnection(this.buildOptions(config));
    await conn.beginTransaction();
    const txId = `tx_mysql_${crypto.randomUUID()}`;
    this.transactions.set(txId, conn);
    return txId;
  }

  public async commitTransaction(txId: string): Promise<boolean> {
    const conn = this.transactions.get(txId);
    if (!conn) return false;
    try {
      await conn.commit();
      return true;
    } finally {
      await conn.end().catch(() => {});
      this.transactions.delete(txId);
    }
  }

  public async rollbackTransaction(txId: string): Promise<boolean> {
    const conn = this.transactions.get(txId);
    if (!conn) return false;
    try {
      await conn.rollback();
      return true;
    } finally {
      await conn.end().catch(() => {});
      this.transactions.delete(txId);
    }
  }

  public async executeInTransaction(txId: string, query: string, params?: unknown[]): Promise<SqlQueryResult> {
    const conn = this.transactions.get(txId);
    if (!conn) {
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: 0,
        error: 'Transaction not found or already closed.',
      };
    }
    const start = Date.now();
    const category = classifySqlStatement(query);
    try {
      const [res, fields] = (await conn.execute(query, params as any)) as [any, any];
      if (Array.isArray(res)) {
        const columns = Array.isArray(fields) ? fields.map((f: any) => f.name) : [];
        return {
          success: true,
          columns,
          rows: res,
          rowCount: res.length,
          durationMs: Date.now() - start,
          statementCategory: category,
        };
      }
      return {
        success: true,
        columns: [],
        rows: [],
        rowCount: Number(res?.affectedRows ?? 0),
        durationMs: Date.now() - start,
        statementCategory: category,
      };
    } catch (err: any) {
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: Date.now() - start,
        error: err?.message || String(err),
        errorClassification: classifyDbError(err?.message || ''),
      };
    }
  }
}

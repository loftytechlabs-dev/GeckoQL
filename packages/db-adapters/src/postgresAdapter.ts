import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { Client, type ClientConfig } from 'pg';
import type {
  DatabaseCapabilities,
  ExplainPlanResult,
  SqlConnectResult,
  SqlConnectionConfig,
  SqlConstraintInfo,
  SqlProcedureInfo,
  SqlQueryResult,
  SqlTableSchema,
} from '@geckoql/shared';
import { classifySqlStatement } from '@geckoql/security';
import { classifyConnectError, classifyDbError, type DatabaseAdapter, type ExecuteQueryOptions } from './adapter.js';

export class PostgresAdapter implements DatabaseAdapter {
  public readonly engine = 'postgres' as const;
  private activeQueries = new Map<string, { config: SqlConnectionConfig; backendPid?: number }>();
  private transactions = new Map<string, Client>();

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

  private buildClientConfig(config: SqlConnectionConfig): ClientConfig {
    let ssl: ClientConfig['ssl'] = false;
    if (config.ssl?.enabled) {
      ssl = {
        rejectUnauthorized: config.ssl.rejectUnauthorized ?? true,
        ca: config.ssl.caPath ? fs.readFileSync(config.ssl.caPath, 'utf8') : undefined,
      };
    }

    return {
      host: config.host || '127.0.0.1',
      port: config.port || 5432,
      database: config.database || 'postgres',
      user: config.username || undefined,
      password: config.password || undefined,
      connectionTimeoutMillis: 6000,
      query_timeout: config.timeoutMs ?? 20000,
      ssl,
    };
  }

  public async connect(config: SqlConnectionConfig): Promise<SqlConnectResult> {
    const client = new Client(this.buildClientConfig(config));
    try {
      await client.connect();
      const verRes = await client.query('SELECT version() AS version');
      const dbRes = await client.query(
        'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname'
      );
      const schemaListRes = await client.query(
        "SELECT schema_name FROM information_schema.schemata WHERE schema_name NOT LIKE 'pg_%' AND schema_name != 'information_schema' ORDER BY schema_name"
      );

      const targetSchema = config.schema?.trim();
      const schemaFilter = targetSchema
        ? `t.table_schema = $1`
        : `t.table_schema NOT IN ('pg_catalog', 'information_schema')`;
      const schemaParams = targetSchema ? [targetSchema] : [];

      const colRes = await client.query(
        `SELECT t.table_schema, t.table_name, t.table_type, c.column_name, c.data_type, c.is_nullable, c.column_default
         FROM information_schema.tables t
         JOIN information_schema.columns c
           ON t.table_schema = c.table_schema AND t.table_name = c.table_name
         WHERE ${schemaFilter}
         ORDER BY t.table_schema, t.table_name, c.ordinal_position`,
        schemaParams
      );

      const tableMap = new Map<string, SqlTableSchema>();
      for (const r of colRes.rows) {
        const tableKey = `${r.table_schema}.${r.table_name}`;
        if (!tableMap.has(tableKey)) {
          tableMap.set(tableKey, {
            name: r.table_name,
            schema: r.table_schema,
            type: String(r.table_type).toLowerCase().includes('view') ? 'view' : 'table',
            columns: [],
            foreignKeys: [],
            indexes: [],
            constraints: [],
            triggers: [],
          });
        }
        tableMap.get(tableKey)!.columns.push({
          name: r.column_name,
          type: r.data_type,
          nullable: r.is_nullable === 'YES',
          defaultValue: r.column_default ?? null,
        });
      }

      // Primary keys, unique, check, foreign keys, indexes, triggers
      const constraintRes = await client.query(
        `SELECT tc.table_schema, tc.table_name, tc.constraint_name, tc.constraint_type, kcu.column_name
         FROM information_schema.table_constraints tc
         LEFT JOIN information_schema.key_column_usage kcu
           ON tc.constraint_catalog = kcu.constraint_catalog
           AND tc.constraint_schema = kcu.constraint_schema
           AND tc.constraint_name = kcu.constraint_name
         WHERE tc.table_schema NOT IN ('pg_catalog', 'information_schema')`
      );
      for (const r of constraintRes.rows) {
        const tbl = tableMap.get(`${r.table_schema}.${r.table_name}`);
        if (!tbl) continue;
        if (r.constraint_type === 'PRIMARY KEY' && r.column_name) {
          const col = tbl.columns.find((c) => c.name === r.column_name);
          if (col) col.primaryKey = true;
        }
        if (r.constraint_type === 'UNIQUE' && r.column_name) {
          const col = tbl.columns.find((c) => c.name === r.column_name);
          if (col) col.isUnique = true;
        }
        const existing = tbl.constraints!.find((c) => c.name === r.constraint_name);
        if (existing) {
          if (r.column_name && !existing.columns?.includes(r.column_name)) {
            existing.columns = [...(existing.columns || []), r.column_name];
          }
        } else {
          tbl.constraints!.push({
            name: r.constraint_name,
            type: r.constraint_type as SqlConstraintInfo['type'],
            columns: r.column_name ? [r.column_name] : [],
          });
        }
      }

      const fkRes = await client.query(
        `SELECT ns.nspname AS table_schema, src.relname AS table_name, c.conname AS fk_name,
                src_col.attname AS column_name, dst.relname AS references_table, dst_col.attname AS references_column
         FROM pg_constraint c
         JOIN pg_class src ON src.oid = c.conrelid
         JOIN pg_class dst ON dst.oid = c.confrelid
         JOIN pg_namespace ns ON ns.oid = src.relnamespace
         JOIN LATERAL unnest(c.conkey) WITH ORDINALITY sk(attnum, ord) ON true
         JOIN LATERAL unnest(c.confkey) WITH ORDINALITY dk(attnum, ord) ON dk.ord = sk.ord
         JOIN pg_attribute src_col ON src_col.attrelid = src.oid AND src_col.attnum = sk.attnum
         JOIN pg_attribute dst_col ON dst_col.attrelid = dst.oid AND dst_col.attnum = dk.attnum
         WHERE c.contype = 'f' AND ns.nspname NOT IN ('pg_catalog', 'information_schema')`
      );
      for (const r of fkRes.rows) {
        const tbl = tableMap.get(`${r.table_schema}.${r.table_name}`);
        if (!tbl) continue;
        tbl.foreignKeys!.push({
          name: r.fk_name,
          column: r.column_name,
          referencesTable: r.references_table,
          referencesColumn: r.references_column,
        });
      }

      const idxRes = await client.query(
        `SELECT schemaname, tablename, indexname, indexdef
         FROM pg_indexes
         WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`
      );
      for (const r of idxRes.rows) {
        const tbl = tableMap.get(`${r.schemaname}.${r.tablename}`);
        if (!tbl) continue;
        tbl.indexes!.push({
          name: r.indexname,
          unique: /CREATE\s+UNIQUE\s+INDEX/i.test(String(r.indexdef || '')),
        });
      }

      const trigRes = await client.query(
        `SELECT event_object_schema, event_object_table, trigger_name, action_timing, event_manipulation
         FROM information_schema.triggers
         WHERE event_object_schema NOT IN ('pg_catalog', 'information_schema')`
      );
      for (const r of trigRes.rows) {
        const tbl = tableMap.get(`${r.event_object_schema}.${r.event_object_table}`);
        if (!tbl) continue;
        tbl.triggers!.push({
          name: r.trigger_name,
          tableName: r.event_object_table,
          timing: r.action_timing,
          event: r.event_manipulation,
        });
      }

      const procRes = await client.query(
        `SELECT routine_schema, routine_name, routine_type, data_type
         FROM information_schema.routines
         WHERE routine_schema NOT IN ('pg_catalog', 'information_schema')
         ORDER BY routine_name LIMIT 200`
      );
      const procedures: SqlProcedureInfo[] = procRes.rows.map((r) => ({
        name: r.routine_name,
        schema: r.routine_schema,
        type: String(r.routine_type).toLowerCase() === 'procedure' ? 'procedure' : 'function',
        returnType: r.data_type,
      }));

      return {
        connected: true,
        connectionId: config.id || `postgres:${config.host || '127.0.0.1'}:${config.port || 5432}/${config.database || 'postgres'}`,
        engine: 'postgres',
        targetLabel: `${config.database || 'postgres'} @ ${config.host || '127.0.0.1'}`,
        availableDatabases: dbRes.rows.map((r) => r.datname),
        availableSchemas: schemaListRes.rows.map((r) => r.schema_name),
        tables: Array.from(tableMap.values()),
        procedures,
        capabilities: this.getCapabilities(),
        version: String(verRes.rows[0]?.version || 'PostgreSQL').split(',')[0],
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      return {
        connected: false,
        engine: 'postgres',
        targetLabel: `${config.database || 'postgres'} @ ${config.host || '127.0.0.1'}`,
        tables: [],
        error: msg,
        errorClassification: classifyConnectError(msg),
      };
    } finally {
      await client.end().catch(() => {});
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
    const client = new Client(this.buildClientConfig(config));
    const queryId = options?.queryId;

    const onAbort = () => {
      if (queryId) {
        void this.cancelQuery(queryId);
      }
      void client.end().catch(() => {});
    };

    try {
      await client.connect();
      const pidRes = await client.query('SELECT pg_backend_pid() AS pid');
      const backendPid = pidRes.rows[0]?.pid as number | undefined;
      if (queryId) {
        this.activeQueries.set(queryId, { config, backendPid });
      }
      options?.signal?.addEventListener('abort', onAbort, { once: true });

      const result = options?.params?.length
        ? await client.query(query, options.params)
        : await client.query(query);

      const lastResult = Array.isArray(result) ? result[result.length - 1] : result;
      const rawRows = lastResult?.rows || [];
      const fields = lastResult?.fields || [];
      const columns = fields.length > 0 ? fields.map((f: any) => f.name) : rawRows[0] ? Object.keys(rawRows[0]) : [];
      const truncated = rawRows.length > maxRows;
      const rows = truncated ? rawRows.slice(0, maxRows) : rawRows;

      if (columns.length === 0) {
        const affected = Number(lastResult?.rowCount ?? 0);
        return {
          success: true,
          columns: [],
          rows: [],
          rowCount: affected,
          durationMs: Date.now() - start,
          statementCategory: category,
          message:
            lastResult?.command && affected > 0
              ? `${lastResult.command} executed successfully (${affected} row${affected === 1 ? '' : 's'} affected).`
              : `${lastResult?.command || category} executed successfully.`,
        };
      }

      return {
        success: true,
        columns,
        rows,
        rowCount: rows.length,
        truncated,
        durationMs: Date.now() - start,
        statementCategory: category,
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
      await client.end().catch(() => {});
    }
  }

  public async cancelQuery(queryId: string): Promise<boolean> {
    const entry = this.activeQueries.get(queryId);
    if (!entry?.backendPid) return false;
    const cancelClient = new Client(this.buildClientConfig(entry.config));
    try {
      await cancelClient.connect();
      await cancelClient.query('SELECT pg_cancel_backend($1)', [entry.backendPid]);
      return true;
    } catch {
      return false;
    } finally {
      await cancelClient.end().catch(() => {});
    }
  }

  public async explain(config: SqlConnectionConfig, query: string): Promise<ExplainPlanResult> {
    const start = Date.now();
    const clean = query.trim().replace(/^EXPLAIN\s+(?:\([^)]+\)\s+)?(?:ANALYZE\s+)?/i, '');
    const res = await this.execute(config, `EXPLAIN (FORMAT JSON) ${clean}`);
    if (!res.success) {
      return {
        supported: true,
        engine: 'postgres',
        rawPlan: res.error || '',
        nodes: [],
        warnings: [],
        durationMs: Date.now() - start,
        error: res.error,
      };
    }

    const planJson = res.rows[0]?.['QUERY PLAN'] as any;
    const rawPlan = typeof planJson === 'string' ? planJson : JSON.stringify(planJson, null, 2);
    const nodes: ExplainPlanResult['nodes'] = [];
    const warnings: string[] = [];

    const walk = (node: any, idxPrefix = '0') => {
      if (!node || typeof node !== 'object') return;
      const nodeType = String(node['Node Type'] || 'Plan Node');
      const relation = node['Relation Name'] ? String(node['Relation Name']) : undefined;
      const rows = typeof node['Plan Rows'] === 'number' ? node['Plan Rows'] : undefined;
      const cost =
        typeof node['Total Cost'] === 'number'
          ? `${node['Startup Cost'] ?? 0}..${node['Total Cost']}`
          : undefined;
      let warning: ExplainPlanResult['nodes'][number]['warning'];
      if (nodeType === 'Seq Scan') {
        warning = 'full_scan';
        warnings.push(`Sequential scan on ${relation || 'table'}${rows ? ` (est. ${rows} rows)` : ''}`);
      } else if (nodeType === 'Sort') {
        warning = 'expensive_sort';
        warnings.push(`Explicit sort operation${node['Sort Key'] ? ` on ${JSON.stringify(node['Sort Key'])}` : ''}`);
      } else if (nodeType === 'Nested Loop') {
        warning = 'nested_loop';
      }

      nodes.push({
        id: idxPrefix,
        operation: nodeType,
        relation,
        cost,
        rows,
        detail: node['Filter'] ? `Filter: ${node['Filter']}` : node['Index Name'] ? `Index: ${node['Index Name']}` : undefined,
        warning,
      });

      if (Array.isArray(node['Plans'])) {
        node['Plans'].forEach((child: any, i: number) => walk(child, `${idxPrefix}.${i}`));
      }
    };

    const root = Array.isArray(planJson) ? planJson[0]?.Plan : planJson?.Plan;
    if (root) walk(root);

    return {
      supported: true,
      engine: 'postgres',
      rawPlan,
      nodes,
      warnings,
      durationMs: Date.now() - start,
    };
  }

  public async beginTransaction(config: SqlConnectionConfig): Promise<string> {
    const client = new Client(this.buildClientConfig(config));
    await client.connect();
    await client.query('BEGIN');
    const txId = `tx_pg_${crypto.randomUUID()}`;
    this.transactions.set(txId, client);
    return txId;
  }

  public async commitTransaction(txId: string): Promise<boolean> {
    const client = this.transactions.get(txId);
    if (!client) return false;
    try {
      await client.query('COMMIT');
      return true;
    } finally {
      await client.end().catch(() => {});
      this.transactions.delete(txId);
    }
  }

  public async rollbackTransaction(txId: string): Promise<boolean> {
    const client = this.transactions.get(txId);
    if (!client) return false;
    try {
      await client.query('ROLLBACK');
      return true;
    } finally {
      await client.end().catch(() => {});
      this.transactions.delete(txId);
    }
  }

  public async executeInTransaction(txId: string, query: string, params?: unknown[]): Promise<SqlQueryResult> {
    const client = this.transactions.get(txId);
    if (!client) {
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
      const result = params?.length ? await client.query(query, params) : await client.query(query);
      const columns = result.fields?.map((f) => f.name) || [];
      return {
        success: true,
        columns,
        rows: result.rows || [],
        rowCount: columns.length > 0 ? result.rows.length : Number(result.rowCount ?? 0),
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

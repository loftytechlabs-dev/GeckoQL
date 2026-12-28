import * as crypto from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import * as os from 'node:os';
import initSqlJs, { type Database as SqlJsDatabase, type SqlValue } from 'sql.js';
import {
  getDefaultPlaygroundDbPath,
  type DatabaseCapabilities,
  type ExplainPlanResult,
  type SqlConnectResult,
  type SqlConnectionConfig,
  type SqlConstraintInfo,
  type SqlQueryResult,
  type SqlTableSchema,
  type SqlTriggerInfo,
} from '@geckoql/shared';
import { classifySqlStatement } from '@geckoql/security';
import { classifyConnectError, classifyDbError, type DatabaseAdapter, type ExecuteQueryOptions } from './adapter.js';
import { execFilePromise } from './processExec.js';

const require = createRequire(import.meta.url);

function expandHome(p: string): string {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

function getNodeSqlite(): any | null {
  try {
    return (globalThis as any).process?.getBuiltinModule?.('node:sqlite') ?? null;
  } catch {
    return null;
  }
}

let sqlJsModulePromise: Promise<any> | null = null;
async function getSqlJs(): Promise<any | null> {
  if (!sqlJsModulePromise) {
    sqlJsModulePromise = (async () => {
      const initFn = typeof initSqlJs === 'function' ? initSqlJs : (initSqlJs as any).default;
      if (typeof initFn !== 'function') return null;
      try {
        const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
        return await initFn({ wasmBinary: readFileSync(wasmPath) });
      } catch {
        return await initFn();
      }
    })().catch(() => null);
  }
  return sqlJsModulePromise;
}

function sqlJsQueryAll(db: SqlJsDatabase, sql: string, params?: unknown[]): Array<Record<string, unknown>> {
  const stmt = db.prepare(sql);
  try {
    if (params?.length) {
      stmt.bind(params as SqlValue[]);
    }
    const rows: Array<Record<string, unknown>> = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as Record<string, unknown>);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function sqlJsQueryOne(db: SqlJsDatabase, sql: string, params?: unknown[]): Record<string, unknown> | null {
  const rows = sqlJsQueryAll(db, sql, params);
  return rows[0] ?? null;
}

export interface SqliteAdapterOptions {
  /** Force a specific backend (used primarily for testing the sql.js fallback on Node 22+). */
  preferBackend?: 'auto' | 'sqljs';
}

type SqliteTransaction =
  | { kind: 'node'; db: any; filePath: string }
  | { kind: 'sqljs'; db: SqlJsDatabase; filePath: string };

export class SqliteAdapter implements DatabaseAdapter {
  public readonly engine = 'sqlite' as const;
  private transactions = new Map<string, SqliteTransaction>();
  private readonly preferBackend: 'auto' | 'sqljs';

  constructor(options?: SqliteAdapterOptions) {
    this.preferBackend = options?.preferBackend ?? 'auto';
  }

  private resolveNodeSqlite(): any | null {
    if (this.preferBackend === 'sqljs') return null;
    return getNodeSqlite();
  }

  public getCapabilities(): DatabaseCapabilities {
    return {
      transactions: true,
      explain: true,
      cancellation: true,
      parameterized: true,
      ssl: false,
      ddl: true,
      storedProcedures: false,
      triggers: true,
      schemaSwitch: false,
      unsupportedNotes: ['SQLite does not support stored procedures or TLS network connections.'],
    };
  }

  public resolvePath(rawPath?: string): string {
    const trimmed = (rawPath || '').trim();
    if (!trimmed || trimmed === ':memory:' || trimmed === 'playground') {
      return getDefaultPlaygroundDbPath();
    }
    return expandHome(trimmed);
  }

  public async connect(config: SqlConnectionConfig): Promise<SqlConnectResult> {
    try {
      const isDefaultLocal =
        !config.filePath || config.filePath.trim() === ':memory:' || config.filePath.trim() === 'playground';
      const filePath = this.resolvePath(config.filePath);

      if (isDefaultLocal) {
        await fs.mkdir(path.dirname(filePath), { recursive: true });
      } else {
        await fs.access(filePath);
      }

      const nodeSqlite = this.resolveNodeSqlite();
      if (nodeSqlite?.DatabaseSync) {
        const db = new nodeSqlite.DatabaseSync(filePath);
        try {
          const verRow = db.prepare('SELECT sqlite_version() AS ver').get() as { ver: string };
          const items = db
            .prepare(
              "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name"
            )
            .all() as Array<{ name: string; type: 'table' | 'view' }>;

          const triggersRaw = db
            .prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
            .all() as Array<{ name: string; tbl_name: string; sql: string }>;

          const tables: SqlTableSchema[] = [];
          for (const item of items) {
            const safeName = item.name.replace(/"/g, '""');
            const colsRaw = db.prepare(`PRAGMA table_info("${safeName}")`).all() as any[];
            const fkRaw = db.prepare(`PRAGMA foreign_key_list("${safeName}")`).all() as any[];
            const idxRaw = db.prepare(`PRAGMA index_list("${safeName}")`).all() as any[];
            const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM "${safeName}"`).get() as { cnt: number };

            const indexes = idxRaw.map((index) => {
              const safeIdx = String(index.name).replace(/"/g, '""');
              const idxCols = (db.prepare(`PRAGMA index_info("${safeIdx}")`).all() as any[]).map((c) =>
                String(c.name)
              );
              return {
                name: String(index.name),
                unique: Boolean(index.unique),
                columns: idxCols,
              };
            });

            const constraints: SqlConstraintInfo[] = [];
            const pkCols = colsRaw.filter((c) => c.pk > 0).map((c) => String(c.name));
            if (pkCols.length > 0) {
              constraints.push({ name: `pk_${item.name}`, type: 'PRIMARY KEY', columns: pkCols });
            }
            for (const fk of fkRaw) {
              constraints.push({
                name: `fk_${item.name}_${fk.from}`,
                type: 'FOREIGN KEY',
                columns: [String(fk.from)],
                definition: `REFERENCES ${fk.table}(${fk.to})`,
              });
            }

            const triggers: SqlTriggerInfo[] = triggersRaw
              .filter((t) => t.tbl_name === item.name)
              .map((t) => ({ name: t.name, tableName: t.tbl_name, statement: t.sql }));

            tables.push({
              name: item.name,
              type: item.type,
              rowCount: Number(countRow?.cnt) || 0,
              columns: colsRaw.map((c) => ({
                name: String(c.name),
                type: String(c.type || 'TEXT'),
                nullable: c.notnull === 0,
                primaryKey: c.pk > 0,
                defaultValue: c.dflt_value === null || c.dflt_value === undefined ? null : String(c.dflt_value),
              })),
              foreignKeys: fkRaw.map((fk) => ({
                column: String(fk.from),
                referencesTable: String(fk.table),
                referencesColumn: String(fk.to),
                onUpdate: fk.on_update,
                onDelete: fk.on_delete,
              })),
              indexes,
              constraints,
              triggers,
            });
          }

          return {
            connected: true,
            connectionId: config.id || `sqlite:${filePath}`,
            engine: 'sqlite',
            targetLabel: path.basename(filePath),
            tables,
            procedures: [],
            capabilities: this.getCapabilities(),
            version: `SQLite ${verRow.ver}`,
          };
        } finally {
          db.close();
        }
      }

      // Fallback via sql.js WASM (works in Electron 34 / Node 20 without sqlite3 CLI)
      const sqlJs = await getSqlJs();
      if (sqlJs) {
        const db: SqlJsDatabase = existsSync(filePath)
          ? new sqlJs.Database(readFileSync(filePath))
          : new sqlJs.Database();
        try {
          const verRow = sqlJsQueryOne(db, 'SELECT sqlite_version() AS ver') as { ver: string } | null;
          const items = sqlJsQueryAll(
            db,
            "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name"
          ) as Array<{ name: string; type: 'table' | 'view' }>;

          const triggersRaw = sqlJsQueryAll(
            db,
            "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name"
          ) as Array<{ name: string; tbl_name: string; sql: string }>;

          const tables: SqlTableSchema[] = [];
          for (const item of items) {
            const safeName = item.name.replace(/"/g, '""');
            const colsRaw = sqlJsQueryAll(db, `PRAGMA table_info("${safeName}")`);
            const fkRaw = sqlJsQueryAll(db, `PRAGMA foreign_key_list("${safeName}")`);
            const idxRaw = sqlJsQueryAll(db, `PRAGMA index_list("${safeName}")`);
            const countRow = sqlJsQueryOne(db, `SELECT COUNT(*) AS cnt FROM "${safeName}"`) as { cnt: number } | null;

            const indexes = idxRaw.map((index) => {
              const safeIdx = String(index.name).replace(/"/g, '""');
              const idxCols = sqlJsQueryAll(db, `PRAGMA index_info("${safeIdx}")`).map((c) => String(c.name));
              return {
                name: String(index.name),
                unique: Boolean(index.unique),
                columns: idxCols,
              };
            });

            const constraints: SqlConstraintInfo[] = [];
            const pkCols = colsRaw.filter((c) => Number(c.pk) > 0).map((c) => String(c.name));
            if (pkCols.length > 0) {
              constraints.push({ name: `pk_${item.name}`, type: 'PRIMARY KEY', columns: pkCols });
            }
            for (const fk of fkRaw) {
              constraints.push({
                name: `fk_${item.name}_${String(fk.from)}`,
                type: 'FOREIGN KEY',
                columns: [String(fk.from)],
                definition: `REFERENCES ${String(fk.table)}(${String(fk.to)})`,
              });
            }

            const triggers: SqlTriggerInfo[] = triggersRaw
              .filter((t) => t.tbl_name === item.name)
              .map((t) => ({ name: t.name, tableName: t.tbl_name, statement: t.sql }));

            tables.push({
              name: item.name,
              type: item.type,
              rowCount: Number(countRow?.cnt) || 0,
              columns: colsRaw.map((c) => ({
                name: String(c.name),
                type: String(c.type || 'TEXT'),
                nullable: Number(c.notnull) === 0,
                primaryKey: Number(c.pk) > 0,
                defaultValue: c.dflt_value === null || c.dflt_value === undefined ? null : String(c.dflt_value),
              })),
              foreignKeys: fkRaw.map((fk) => ({
                column: String(fk.from),
                referencesTable: String(fk.table),
                referencesColumn: String(fk.to),
                onUpdate: fk.on_update ? String(fk.on_update) : undefined,
                onDelete: fk.on_delete ? String(fk.on_delete) : undefined,
              })),
              indexes,
              constraints,
              triggers,
            });
          }

          if (isDefaultLocal && !existsSync(filePath)) {
            await fs.writeFile(filePath, Buffer.from(db.export()));
          }

          return {
            connected: true,
            connectionId: config.id || `sqlite:${filePath}`,
            engine: 'sqlite',
            targetLabel: path.basename(filePath),
            tables,
            procedures: [],
            capabilities: this.getCapabilities(),
            version: `SQLite ${verRow?.ver || 'wasm'}`,
          };
        } finally {
          db.close();
        }
      }

      // Fallback via sqlite3 CLI
      if (isDefaultLocal) {
        try {
          await fs.access(filePath);
        } catch {
          await execFilePromise('sqlite3', [filePath, 'VACUUM;']);
        }
      }

      const verRes = await execFilePromise('sqlite3', [filePath, 'SELECT sqlite_version();']);
      if (verRes.exitCode !== 0) {
        throw new Error(verRes.stderr || 'Failed to open SQLite database.');
      }

      const listRes = await execFilePromise('sqlite3', [
        '-json',
        filePath,
        "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name;",
      ]);
      const items: Array<{ name: string; type: 'table' | 'view' }> = listRes.stdout.trim()
        ? JSON.parse(listRes.stdout)
        : [];

      const tables: SqlTableSchema[] = [];
      for (const item of items) {
        const safeName = item.name.replace(/"/g, '""');
        const colsRes = await execFilePromise('sqlite3', ['-json', filePath, `PRAGMA table_info("${safeName}");`]);
        const colsRaw: any[] = colsRes.stdout.trim() ? JSON.parse(colsRes.stdout) : [];
        const fkRes = await execFilePromise('sqlite3', ['-json', filePath, `PRAGMA foreign_key_list("${safeName}");`]);
        const idxRes = await execFilePromise('sqlite3', ['-json', filePath, `PRAGMA index_list("${safeName}");`]);
        const countRes = await execFilePromise('sqlite3', [filePath, `SELECT COUNT(*) FROM "${safeName}";`]);
        tables.push({
          name: item.name,
          type: item.type,
          rowCount: Number(countRes.stdout.trim()) || 0,
          foreignKeys: (fkRes.stdout.trim() ? JSON.parse(fkRes.stdout) : []).map((fk: any) => ({
            column: String(fk.from),
            referencesTable: String(fk.table),
            referencesColumn: String(fk.to),
          })),
          indexes: (idxRes.stdout.trim() ? JSON.parse(idxRes.stdout) : []).map((idx: any) => ({
            name: String(idx.name),
            unique: Boolean(idx.unique),
          })),
          columns: colsRaw.map((c) => ({
            name: String(c.name),
            type: String(c.type || 'TEXT'),
            nullable: c.notnull === 0,
            primaryKey: c.pk > 0,
          })),
        });
      }

      return {
        connected: true,
        connectionId: config.id || `sqlite:${filePath}`,
        engine: 'sqlite',
        targetLabel: path.basename(filePath),
        tables,
        procedures: [],
        capabilities: this.getCapabilities(),
        version: `SQLite ${verRes.stdout.trim()}`,
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      return {
        connected: false,
        engine: 'sqlite',
        targetLabel: config.filePath || 'SQLite',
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
    const filePath = this.resolvePath(config.filePath);
    const category = classifySqlStatement(query);
    const maxRows = options?.maxRows ?? config.maxRows ?? 5000;

    const nodeSqlite = this.resolveNodeSqlite();
    if (nodeSqlite?.DatabaseSync) {
      const db = new nodeSqlite.DatabaseSync(filePath);
      try {
        return this.executeOnDatabaseSync(db, query, options?.params, maxRows, start, category);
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
      } finally {
        db.close();
      }
    }

    // Fallback via sql.js WASM
    const sqlJs = await getSqlJs();
    if (sqlJs) {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const db: SqlJsDatabase = existsSync(filePath)
        ? new sqlJs.Database(readFileSync(filePath))
        : new sqlJs.Database();
      try {
        const result = this.executeOnSqlJs(db, query, options?.params, maxRows, start, category);
        if (result.success && !['SELECT', 'CTE', 'EXPLAIN', 'SHOW'].includes(category)) {
          await fs.writeFile(filePath, Buffer.from(db.export()));
        }
        return result;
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
      } finally {
        db.close();
      }
    }

    // CLI fallback
    const cleanQuery = query.trim();
    const isDml = ['INSERT', 'UPDATE', 'DELETE'].includes(category) && !/\bRETURNING\b/i.test(cleanQuery);
    const execSql = isDml ? `${cleanQuery.replace(/;\s*$/, '')};\nSELECT changes() AS affected_rows;` : cleanQuery;
    const res = await execFilePromise(
      'sqlite3',
      ['-json', filePath],
      undefined,
      execSql,
      options?.timeoutMs ?? 15000,
      options?.signal
    );

    if (res.exitCode !== 0) {
      const errMsg = res.stderr.trim() || 'SQLite query failed.';
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: Date.now() - start,
        statementCategory: category,
        error: errMsg,
        errorClassification: classifyDbError(errMsg),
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

    const parsed = JSON.parse(out);
    if (isDml && Array.isArray(parsed) && parsed.length === 1 && 'affected_rows' in parsed[0]) {
      const affected = Number(parsed[0].affected_rows) || 0;
      return {
        success: true,
        columns: [],
        rows: [],
        rowCount: affected,
        durationMs: Date.now() - start,
        statementCategory: category,
        message: `${category} executed successfully (${affected} row${affected === 1 ? '' : 's'} affected).`,
      };
    }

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

    return {
      success: true,
      columns: ['result'],
      rows: [{ result: JSON.stringify(parsed) }],
      rowCount: 1,
      durationMs: Date.now() - start,
      statementCategory: category,
    };
  }

  private executeOnDatabaseSync(
    db: any,
    query: string,
    params: unknown[] | undefined,
    maxRows: number,
    start: number,
    category: SqlQueryResult['statementCategory']
  ): SqlQueryResult {
    const clean = query.trim();
    const isSelectLike =
      category === 'SELECT' ||
      category === 'CTE' ||
      category === 'EXPLAIN' ||
      category === 'SHOW' ||
      /\bRETURNING\b/i.test(clean);

    if (isSelectLike) {
      const stmt = db.prepare(clean);
      const rawRows: Array<Record<string, unknown>> = params?.length ? stmt.all(...params) : stmt.all();
      const truncated = rawRows.length > maxRows;
      const rows = truncated ? rawRows.slice(0, maxRows) : rawRows;
      const columns = rows.length > 0 ? Object.keys(rows[0]) : stmt.columns?.()?.map((c: any) => c.name) || [];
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

    if (params?.length) {
      const stmt = db.prepare(clean);
      const info = stmt.run(...params);
      const affected = Number(info?.changes ?? 0);
      return {
        success: true,
        columns: [],
        rows: [],
        rowCount: affected,
        durationMs: Date.now() - start,
        statementCategory: category,
        message: `${category} executed successfully (${affected} row${affected === 1 ? '' : 's'} affected).`,
      };
    }

    const beforeChanges = (db.prepare('SELECT total_changes() AS c').get() as { c: number }).c;
    db.exec(clean);
    const afterChanges = (db.prepare('SELECT total_changes() AS c').get() as { c: number }).c;
    const affected = Math.max(0, afterChanges - beforeChanges);

    return {
      success: true,
      columns: [],
      rows: [],
      rowCount: affected,
      durationMs: Date.now() - start,
      statementCategory: category,
      message:
        category === 'DDL' || category === 'TRANSACTION'
          ? `${category} executed successfully.`
          : `${category} executed successfully (${affected} row${affected === 1 ? '' : 's'} affected).`,
    };
  }

  private executeOnSqlJs(
    db: SqlJsDatabase,
    query: string,
    params: unknown[] | undefined,
    maxRows: number,
    start: number,
    category: SqlQueryResult['statementCategory']
  ): SqlQueryResult {
    const clean = query.trim();
    const isSelectLike =
      category === 'SELECT' ||
      category === 'CTE' ||
      category === 'EXPLAIN' ||
      category === 'SHOW' ||
      /\bRETURNING\b/i.test(clean);

    if (isSelectLike) {
      const stmt = db.prepare(clean);
      try {
        if (params?.length) {
          stmt.bind(params as SqlValue[]);
        }
        const rawRows: Array<Record<string, unknown>> = [];
        while (stmt.step()) {
          rawRows.push(stmt.getAsObject() as Record<string, unknown>);
        }
        const truncated = rawRows.length > maxRows;
        const rows = truncated ? rawRows.slice(0, maxRows) : rawRows;
        const columns = rows.length > 0 ? Object.keys(rows[0]) : stmt.getColumnNames();
        return {
          success: true,
          columns,
          rows,
          rowCount: rows.length,
          truncated,
          durationMs: Date.now() - start,
          statementCategory: category,
        };
      } finally {
        stmt.free();
      }
    }

    if (params?.length) {
      const stmt = db.prepare(clean);
      try {
        stmt.bind(params as SqlValue[]);
        stmt.step();
        const affected = db.getRowsModified();
        return {
          success: true,
          columns: [],
          rows: [],
          rowCount: affected,
          durationMs: Date.now() - start,
          statementCategory: category,
          message: `${category} executed successfully (${affected} row${affected === 1 ? '' : 's'} affected).`,
        };
      } finally {
        stmt.free();
      }
    }

    const beforeRow = sqlJsQueryOne(db, 'SELECT total_changes() AS c');
    const beforeChanges = Number(beforeRow?.c ?? 0);
    db.exec(clean);
    const afterRow = sqlJsQueryOne(db, 'SELECT total_changes() AS c');
    const afterChanges = Number(afterRow?.c ?? 0);
    const affected = Math.max(0, afterChanges - beforeChanges);

    return {
      success: true,
      columns: [],
      rows: [],
      rowCount: affected,
      durationMs: Date.now() - start,
      statementCategory: category,
      message:
        category === 'DDL' || category === 'TRANSACTION'
          ? `${category} executed successfully.`
          : `${category} executed successfully (${affected} row${affected === 1 ? '' : 's'} affected).`,
    };
  }

  public async explain(config: SqlConnectionConfig, query: string): Promise<ExplainPlanResult> {
    const start = Date.now();
    const clean = query.trim().replace(/^EXPLAIN\s+(?:QUERY\s+PLAN\s+)?/i, '');
    const res = await this.execute(config, `EXPLAIN QUERY PLAN ${clean}`);
    if (!res.success) {
      return {
        supported: true,
        engine: 'sqlite',
        rawPlan: res.error || '',
        nodes: [],
        warnings: [],
        durationMs: Date.now() - start,
        error: res.error,
      };
    }

    const nodes = res.rows.map((r, idx) => {
      const detail = String(r.detail ?? r.Detail ?? JSON.stringify(r));
      const isScan = /\bSCAN\b/i.test(detail) && !/\bUSING (?:COVERING )?INDEX\b/i.test(detail);
      const isTempSort = /\bUSE TEMP B-TREE\b/i.test(detail);
      const relMatch = /\b(?:SCAN|SEARCH)\s+(?:TABLE\s+)?([A-Za-z0-9_]+)/i.exec(detail);
      return {
        id: String(r.id ?? idx),
        operation: isScan ? 'Table Scan' : /\bSEARCH\b/i.test(detail) ? 'Index Search' : 'Plan Step',
        relation: relMatch?.[1],
        detail,
        warning: isScan ? ('full_scan' as const) : isTempSort ? ('expensive_sort' as const) : undefined,
      };
    });

    const warnings = nodes
      .filter((n) => n.warning)
      .map((n) =>
        n.warning === 'full_scan'
          ? `Full table scan detected on ${n.relation || 'table'}: ${n.detail}`
          : `Temporary B-Tree sort/grouping required: ${n.detail}`
      );

    return {
      supported: true,
      engine: 'sqlite',
      rawPlan: res.rows.map((r) => String(r.detail ?? JSON.stringify(r))).join('\n'),
      nodes,
      warnings,
      durationMs: Date.now() - start,
    };
  }

  public async beginTransaction(config: SqlConnectionConfig): Promise<string> {
    const filePath = this.resolvePath(config.filePath);
    const nodeSqlite = this.resolveNodeSqlite();
    if (nodeSqlite?.DatabaseSync) {
      const db = new nodeSqlite.DatabaseSync(filePath);
      db.exec('BEGIN TRANSACTION;');
      const txId = `tx_sqlite_${crypto.randomUUID()}`;
      this.transactions.set(txId, { kind: 'node', db, filePath });
      return txId;
    }

    const sqlJs = await getSqlJs();
    if (sqlJs) {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const db: SqlJsDatabase = existsSync(filePath)
        ? new sqlJs.Database(readFileSync(filePath))
        : new sqlJs.Database();
      db.exec('BEGIN TRANSACTION;');
      const txId = `tx_sqlite_${crypto.randomUUID()}`;
      this.transactions.set(txId, { kind: 'sqljs', db, filePath });
      return txId;
    }

    throw new Error('Persistent SQLite transactions require node:sqlite or sql.js support.');
  }

  public async commitTransaction(txId: string): Promise<boolean> {
    const tx = this.transactions.get(txId);
    if (!tx) return false;
    try {
      tx.db.exec('COMMIT;');
      if (tx.kind === 'sqljs') {
        await fs.writeFile(tx.filePath, Buffer.from(tx.db.export()));
      }
      return true;
    } finally {
      tx.db.close();
      this.transactions.delete(txId);
    }
  }

  public async rollbackTransaction(txId: string): Promise<boolean> {
    const tx = this.transactions.get(txId);
    if (!tx) return false;
    try {
      tx.db.exec('ROLLBACK;');
      return true;
    } finally {
      tx.db.close();
      this.transactions.delete(txId);
    }
  }

  public async executeInTransaction(txId: string, query: string, params?: unknown[]): Promise<SqlQueryResult> {
    const tx = this.transactions.get(txId);
    if (!tx) {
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
      if (tx.kind === 'sqljs') {
        return this.executeOnSqlJs(tx.db, query, params, 5000, start, category);
      }
      return this.executeOnDatabaseSync(tx.db, query, params, 5000, start, category);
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

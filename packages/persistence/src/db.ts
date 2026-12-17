import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import { getGeckoqlDatabasePath } from '@geckoql/shared';

const require = createRequire(import.meta.url);

export interface PreparedStmt {
  all(...params: any[]): any[];
  get(...params: any[]): any;
  run(...params: any[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface IGeckoqlDb {
  prepare(sql: string): PreparedStmt;
  exec(sql: string): void;
  close(): void;
}

class SqlJsAdapter implements IGeckoqlDb {
  private saveTimer?: NodeJS.Timeout;

  constructor(private db: SqlJsDatabase, private dbPath: string) {}

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.flush();
      this.saveTimer = undefined;
    }, 80);
  }

  public flush() {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.dbPath, Buffer.from(this.db.export()));
  }

  public exec(sql: string): void {
    this.db.exec(sql);
    this.scheduleSave();
  }

  public prepare(sql: string): PreparedStmt {
    const isWrite = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)/i.test(sql);
    return {
      all: (...params: any[]) => {
        const stmt = this.db.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(params);
          const rows: any[] = [];
          while (stmt.step()) rows.push(stmt.getAsObject());
          return rows;
        } finally {
          stmt.free();
        }
      },
      get: (...params: any[]) => {
        const stmt = this.db.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(params);
          return stmt.step() ? stmt.getAsObject() : null;
        } finally {
          stmt.free();
        }
      },
      run: (...params: any[]) => {
        const stmt = this.db.prepare(sql);
        try {
          if (params.length > 0) stmt.bind(params);
          stmt.step();
          if (isWrite) this.scheduleSave();
          return { changes: this.db.getRowsModified(), lastInsertRowid: 0 };
        } finally {
          stmt.free();
        }
      },
    };
  }

  public close(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    this.flush();
    this.db.close();
  }
}

let sqlJsEngine: any = null;
async function getSqlJs() {
  if (sqlJsEngine) return sqlJsEngine;
  const initFn = typeof initSqlJs === 'function' ? initSqlJs : (initSqlJs as any).default;
  try {
    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
    sqlJsEngine = await initFn({ wasmBinary: fs.readFileSync(wasmPath) });
  } catch {
    sqlJsEngine = await initFn();
  }
  return sqlJsEngine;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS connection_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  engine TEXT NOT NULL,
  host TEXT,
  port INTEGER,
  database_name TEXT,
  schema_name TEXT,
  username TEXT,
  credential_ref TEXT,
  file_path TEXT,
  ssl_json TEXT,
  read_only_default INTEGER NOT NULL DEFAULT 1,
  timeout_ms INTEGER NOT NULL DEFAULT 20000,
  max_rows INTEGER NOT NULL DEFAULT 5000,
  last_connected_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS model_installations (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  publisher TEXT,
  parameter_count TEXT,
  architecture TEXT,
  license TEXT,
  local_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  installed_at INTEGER NOT NULL,
  is_loaded INTEGER NOT NULL DEFAULT 0,
  format TEXT NOT NULL DEFAULT 'gguf',
  quantization TEXT NOT NULL,
  context_length INTEGER NOT NULL DEFAULT 8192,
  verified_capabilities_json TEXT
);

CREATE TABLE IF NOT EXISTS inference_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  base_url TEXT,
  model_name TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  allow_schema_transmission INTEGER NOT NULL DEFAULT 0,
  credential_ref TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS query_history (
  id TEXT PRIMARY KEY,
  connection_id TEXT,
  connection_label TEXT NOT NULL,
  engine TEXT NOT NULL,
  natural_language TEXT,
  sql_text TEXT NOT NULL,
  validation_status TEXT NOT NULL,
  execution_status TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  model_used TEXT,
  error_message TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  collection_name TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_scripts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  sql_text TEXT NOT NULL,
  connection_id TEXT,
  engine TEXT,
  collection_name TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS compiler_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  connection_id TEXT,
  connection_label TEXT,
  engine TEXT,
  turns_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  connection_id TEXT,
  active_view TEXT NOT NULL,
  open_sql_tabs_json TEXT NOT NULL,
  compiler_session_id TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_charts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  connection_id TEXT,
  sql_text TEXT NOT NULL,
  chart_type TEXT NOT NULL,
  x_column TEXT,
  y_columns_json TEXT NOT NULL,
  aggregation TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pipelines (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  nodes_json TEXT NOT NULL,
  edges_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  timestamp INTEGER NOT NULL,
  connection_id TEXT,
  engine TEXT NOT NULL,
  sql_text TEXT NOT NULL,
  statement_category TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT,
  affected_rows INTEGER
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS studio_dashboards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  project_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS studio_versions (
  id TEXT PRIMARY KEY,
  dashboard_id TEXT NOT NULL,
  label TEXT NOT NULL,
  project_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS studio_semantic_models (
  id TEXT PRIMARY KEY,
  connection_id TEXT,
  name TEXT NOT NULL,
  model_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS studio_datasets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  columns_json TEXT NOT NULL,
  rows_json TEXT NOT NULL,
  prep_steps_json TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS studio_assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

export async function openGeckoqlDatabase(dbPath: string = getGeckoqlDatabasePath()): Promise<IGeckoqlDb> {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  try {
    const nodeSqlite = (globalThis as any).process?.getBuiltinModule?.('node:sqlite');
    if (nodeSqlite?.DatabaseSync) {
      const raw = new nodeSqlite.DatabaseSync(dbPath);
      raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
      raw.exec(SCHEMA_SQL);
      return raw as IGeckoqlDb;
    }
  } catch {}

  const SQL = await getSqlJs();
  const db = fs.existsSync(dbPath) ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
  db.exec(SCHEMA_SQL);
  const adapter = new SqlJsAdapter(db, dbPath);
  adapter.flush();
  return adapter;
}

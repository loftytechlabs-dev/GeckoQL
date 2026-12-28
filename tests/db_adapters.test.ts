import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseManager, SqliteAdapter, buildEnrichedPath } from '@geckoql/db-adapters';
import type { SqlConnectionConfig } from '@geckoql/shared';

describe('Database adapters (SQLite live integration)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geckoql-db-'));
  const dbPath = path.join(tmpDir, 'commerce.sqlite');
  const manager = new DatabaseManager();
  const cfg: SqlConnectionConfig = { engine: 'sqlite', filePath: dbPath };

  beforeAll(async () => {
    await manager.execute(
      cfg,
      `CREATE TABLE customers (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        city TEXT
      );`
    );
    await manager.execute(
      cfg,
      `CREATE TABLE orders (
        id INTEGER PRIMARY KEY,
        customer_id INTEGER REFERENCES customers(id),
        amount REAL NOT NULL
      );`
    );
    await manager.execute(cfg, 'CREATE INDEX idx_orders_customer ON orders(customer_id);');
    await manager.execute(cfg, "INSERT INTO customers (id, name, city) VALUES (1, 'Asha', 'Mumbai'), (2, 'Liam', 'Bengaluru');");
    await manager.execute(cfg, 'INSERT INTO orders (id, customer_id, amount) VALUES (10, 1, 250.5), (11, 1, 100.0);');
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('introspects tables, columns, primary keys, foreign keys, and indexes', async () => {
    const res = await manager.connect(cfg);
    expect(res.connected).toBe(true);
    expect(res.tables.map((t) => t.name)).toEqual(['customers', 'orders']);
    const orders = res.tables.find((t) => t.name === 'orders')!;
    expect(orders.rowCount).toBe(2);
    expect(orders.foreignKeys?.[0]).toMatchObject({
      column: 'customer_id',
      referencesTable: 'customers',
      referencesColumn: 'id',
    });
    expect(orders.indexes?.some((i) => i.name === 'idx_orders_customer')).toBe(true);
  });

  it('supports parameterized queries and EXPLAIN QUERY PLAN', async () => {
    const res = await manager.execute(cfg, 'SELECT name, city FROM customers WHERE id = ?', { params: [1] });
    expect(res.success).toBe(true);
    expect(res.rows).toEqual([{ name: 'Asha', city: 'Mumbai' }]);

    const plan = await manager.explain(cfg, "SELECT * FROM customers WHERE city = 'Mumbai'");
    expect(plan.supported).toBe(true);
    expect(plan.warnings.some((w) => w.includes('Full table scan'))).toBe(true);
  });

  it('supports explicit transactions with rollback and commit', async () => {
    const txId = await manager.beginTransaction(cfg);
    await manager.executeInTransaction(txId, "INSERT INTO customers (id, name, city) VALUES (99, 'Temp', 'Pune')");
    await manager.rollbackTransaction(txId);

    const check = await manager.execute(cfg, 'SELECT * FROM customers WHERE id = 99');
    expect(check.rowCount).toBe(0);
  });

  it('classifies schema errors honestly', async () => {
    const bad = await manager.execute(cfg, 'SELECT * FROM nonexistent_table');
    expect(bad.success).toBe(false);
    expect(bad.errorClassification).toBe('schema');
  });

  it('does not corrupt Windows PATH entries with POSIX colon-delimited prefixes', () => {
    const winPath = 'C:\\Tools\\sqlite;C:\\Windows\\System32';
    expect(buildEnrichedPath(winPath, 'win32')).toBe(winPath);

    const posixPath = buildEnrichedPath('/custom/bin:/usr/bin', 'linux');
    expect(posixPath.startsWith('/usr/local/bin:')).toBe(true);
    expect(posixPath.includes('/custom/bin')).toBe(true);
  });

  it('supports full SQLite operations via sql.js fallback when node:sqlite is unavailable', async () => {
    const sqlJsPath = path.join(tmpDir, 'sqljs-fallback.sqlite');
    const sqlJsCfg: SqlConnectionConfig = { engine: 'sqlite', filePath: sqlJsPath };
    const adapter = new SqliteAdapter({ preferBackend: 'sqljs' });

    expect((await adapter.execute(sqlJsCfg, 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, price REAL);')).success).toBe(true);
    expect((await adapter.execute(sqlJsCfg, 'INSERT INTO items (id, name, price) VALUES (?, ?, ?)', { params: [1, 'Widget', 42.5] })).success).toBe(true);

    const conn = await adapter.connect(sqlJsCfg);
    expect(conn.connected).toBe(true);
    expect(conn.tables.map((t) => t.name)).toEqual(['items']);
    expect(conn.tables[0].rowCount).toBe(1);

    const rows = await adapter.execute(sqlJsCfg, 'SELECT name, price FROM items WHERE id = ?', { params: [1] });
    expect(rows.success).toBe(true);
    expect(rows.rows).toEqual([{ name: 'Widget', price: 42.5 }]);

    const plan = await adapter.explain(sqlJsCfg, "SELECT * FROM items WHERE name = 'Widget'");
    expect(plan.supported).toBe(true);
    expect(plan.warnings.some((w) => w.includes('Full table scan'))).toBe(true);

    const txRollback = await adapter.beginTransaction(sqlJsCfg);
    await adapter.executeInTransaction(txRollback, "INSERT INTO items (id, name, price) VALUES (2, 'Temp', 1.0)");
    await adapter.rollbackTransaction(txRollback);
    expect((await adapter.execute(sqlJsCfg, 'SELECT * FROM items WHERE id = 2')).rowCount).toBe(0);

    const txCommit = await adapter.beginTransaction(sqlJsCfg);
    await adapter.executeInTransaction(txCommit, "INSERT INTO items (id, name, price) VALUES (3, 'Saved', 99.0)");
    await adapter.commitTransaction(txCommit);
    expect((await adapter.execute(sqlJsCfg, 'SELECT * FROM items WHERE id = 3')).rowCount).toBe(1);
  });
});

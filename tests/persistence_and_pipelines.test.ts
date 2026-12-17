import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { GeckoqlPersistenceStore, openGeckoqlDatabase } from '@geckoql/persistence';
import { DatabaseManager } from '@geckoql/db-adapters';
import { PipelineRunner } from '@geckoql/pipelines';

describe('Persistence & Data Pipelines', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geckoql-pipe-'));

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists profiles, history, scripts, sessions, and purges unpinned old history', async () => {
    const db = await openGeckoqlDatabase(path.join(tmpDir, 'geckoql.sqlite'));
    const store = new GeckoqlPersistenceStore(db);

    store.addHistory({
      id: 'h_old',
      connectionLabel: 'local',
      engine: 'sqlite',
      sql: 'SELECT 1;',
      validationStatus: 'valid',
      executionStatus: 'success',
      durationMs: 2,
      rowCount: 1,
      pinned: false,
      createdAt: Date.now() - 40 * 86400_000,
    });
    store.addHistory({
      id: 'h_pin',
      connectionLabel: 'local',
      engine: 'sqlite',
      sql: 'SELECT 2;',
      validationStatus: 'valid',
      executionStatus: 'success',
      durationMs: 2,
      rowCount: 1,
      pinned: true,
      createdAt: Date.now() - 40 * 86400_000,
    });

    const deleted = store.deleteHistory({ olderThanDays: 30 });
    expect(deleted).toBe(1);
    expect(store.listHistory().map((h) => h.id)).toEqual(['h_pin']);
    db.close();
  });

  it('executes a real CSV -> Filter -> SQL Transform -> Aggregate -> File Export pipeline', async () => {
    const csvIn = path.join(tmpDir, 'sales.csv');
    const jsonOut = path.join(tmpDir, 'summary.json');
    fs.writeFileSync(csvIn, 'dept,amount,active\nEng,100,1\nEng,250,1\nSales,90,0\nSales,300,1\n');

    const dbManager = new DatabaseManager();
    const runner = new PipelineRunner(dbManager, () => null);
    const res = await runner.run(
      {
        id: 'p1',
        name: 'Dept Revenue',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        nodes: [
          { id: 'n1', type: 'csv_source', label: 'CSV', position: { x: 0, y: 0 }, config: { filePath: csvIn } },
          { id: 'n2', type: 'filter', label: 'Active Only', position: { x: 100, y: 0 }, config: { column: 'active', operator: 'equals', value: '1' } },
          { id: 'n3', type: 'sql_transform', label: 'SQL', position: { x: 200, y: 0 }, config: { sql: 'SELECT dept, CAST(amount AS REAL) AS amount FROM input' } },
          { id: 'n4', type: 'aggregate', label: 'Sum', position: { x: 300, y: 0 }, config: { groupBy: 'dept', metricColumn: 'amount', aggregation: 'sum' } },
          { id: 'n5', type: 'file_export', label: 'Export', position: { x: 400, y: 0 }, config: { format: 'json', filePath: jsonOut } },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2' },
          { id: 'e2', source: 'n2', target: 'n3' },
          { id: 'e3', source: 'n3', target: 'n4' },
          { id: 'e4', source: 'n4', target: 'n5' },
        ],
      },
      { dryRun: false }
    );

    expect(res.status).toBe('completed');
    const exported = JSON.parse(fs.readFileSync(jsonOut, 'utf8'));
    expect(exported).toEqual([
      { dept: 'Eng', sum_amount: 350 },
      { dept: 'Sales', sum_amount: 300 },
    ]);
  });

  it('runs the built-in example without a file and shows its final rows in dry run', async () => {
    const runner = new PipelineRunner(new DatabaseManager(), () => null);
    const result = await runner.run({
      id: 'example', name: 'Example', createdAt: Date.now(), updatedAt: Date.now(),
      nodes: [
        { id: 'source', type: 'csv_source', label: 'Sales', position: { x: 0, y: 0 }, config: { inlineCsv: 'team,amount,active\nEngineering,100,true\nEngineering,250,true\nSales,90,false\nSales,300,true' } },
        { id: 'filter', type: 'filter', label: 'Active', position: { x: 100, y: 0 }, config: { column: 'active', operator: 'equals', value: 'true' } },
        { id: 'total', type: 'aggregate', label: 'Total', position: { x: 200, y: 0 }, config: { groupBy: 'team', metricColumn: 'amount', aggregation: 'sum' } },
      ],
      edges: [{ id: 'a', source: 'source', target: 'filter' }, { id: 'b', source: 'filter', target: 'total' }],
    }, { dryRun: true });
    expect(result.status).toBe('completed');
    expect(result.nodeLogs.at(-1)?.previewRows).toEqual([
      { team: 'Engineering', sum_amount: 350 },
      { team: 'Sales', sum_amount: 300 },
    ]);
  });
});

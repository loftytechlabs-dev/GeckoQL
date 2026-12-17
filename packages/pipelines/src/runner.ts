import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type {
  DataPipelineDefinition,
  PipelineNodeConfig,
  PipelineNodeExecutionLog,
  PipelineRunResult,
  SqlConnectionConfig,
} from '@geckoql/shared';
import type { DatabaseManager } from '@geckoql/db-adapters';
import { validateReadOnlySql } from '@geckoql/security';

interface Dataset {
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

function getNodeSqlite(): any | null {
  try {
    return (globalThis as any).process?.getBuiltinModule?.('node:sqlite') ?? null;
  } catch {
    return null;
  }
}

export class PipelineRunner {
  private activeRuns = new Map<string, AbortController>();

  constructor(
    private dbManager: DatabaseManager,
    private resolveConnectionConfig: (connectionId: string) => SqlConnectionConfig | null
  ) {}

  public cancelRun(runId: string): boolean {
    const ctrl = this.activeRuns.get(runId);
    if (!ctrl) return false;
    ctrl.abort();
    return true;
  }

  public async run(
    pipeline: DataPipelineDefinition,
    options: { dryRun: boolean; approvedDestructive?: boolean }
  ): Promise<PipelineRunResult> {
    const runId = `run_${crypto.randomUUID()}`;
    const start = Date.now();
    const abortController = new AbortController();
    this.activeRuns.set(runId, abortController);

    const nodeLogs: PipelineNodeExecutionLog[] = [];
    const outputs = new Map<string, Dataset>();

    try {
      const order = this.topologicalSort(pipeline);

      for (const node of order) {
        if (abortController.signal.aborted) {
          nodeLogs.push({
            nodeId: node.id,
            label: node.label,
            type: node.type,
            status: 'skipped',
            inputRows: 0,
            outputRows: 0,
            durationMs: 0,
            message: 'Cancelled',
          });
          return {
            runId,
            pipelineId: pipeline.id,
            dryRun: options.dryRun,
            status: 'cancelled',
            nodeLogs,
            totalDurationMs: Date.now() - start,
          };
        }

        const upstreamEdges = pipeline.edges.filter((e) => e.target === node.id);
        const upstreamDatasets = upstreamEdges
          .map((e) => outputs.get(e.source))
          .filter((d): d is Dataset => Boolean(d));
        const primaryInput = upstreamDatasets[0] || { columns: [], rows: [] };
        const nodeStart = Date.now();

        if (node.type === 'db_destination' && !options.dryRun && !options.approvedDestructive) {
          nodeLogs.push({
            nodeId: node.id,
            label: node.label,
            type: node.type,
            status: 'awaiting_approval',
            inputRows: primaryInput.rows.length,
            outputRows: 0,
            durationMs: 0,
            message: `Database write to "${String(node.config.tableName || 'target')}" requires explicit approval.`,
          });
          return {
            runId,
            pipelineId: pipeline.id,
            dryRun: options.dryRun,
            status: 'awaiting_approval',
            nodeLogs,
            totalDurationMs: Date.now() - start,
            requiresApprovalNodeId: node.id,
            approvalReason: `Confirm writing ${primaryInput.rows.length} rows to database destination "${String(node.config.tableName || 'table')}"${node.config.truncateBeforeLoad ? ' (with TRUNCATE/DELETE before load)' : ''}.`,
          };
        }

        try {
          const resultDataset = await this.executeNode(
            node,
            upstreamDatasets,
            options.dryRun,
            abortController.signal
          );
          outputs.set(node.id, resultDataset);
          nodeLogs.push({
            nodeId: node.id,
            label: node.label,
            type: node.type,
            status: 'completed',
            inputRows: primaryInput.rows.length,
            outputRows: resultDataset.rows.length,
            durationMs: Date.now() - nodeStart,
            columns: resultDataset.columns,
            previewRows: resultDataset.rows.slice(0, 20),
            message:
              options.dryRun && (node.type === 'db_destination' || node.type === 'file_export')
                ? `Dry run validated ${resultDataset.rows.length} rows (write skipped).`
                : `Processed ${resultDataset.rows.length} rows.`,
          });
        } catch (err: any) {
          nodeLogs.push({
            nodeId: node.id,
            label: node.label,
            type: node.type,
            status: 'failed',
            inputRows: primaryInput.rows.length,
            outputRows: 0,
            durationMs: Date.now() - nodeStart,
            error: err?.message || String(err),
          });
          return {
            runId,
            pipelineId: pipeline.id,
            dryRun: options.dryRun,
            status: 'failed',
            nodeLogs,
            totalDurationMs: Date.now() - start,
          };
        }
      }

      return {
        runId,
        pipelineId: pipeline.id,
        dryRun: options.dryRun,
        status: 'completed',
        nodeLogs,
        totalDurationMs: Date.now() - start,
      };
    } finally {
      this.activeRuns.delete(runId);
    }
  }

  private topologicalSort(pipeline: DataPipelineDefinition): PipelineNodeConfig[] {
    const inDegree = new Map<string, number>();
    const adj = new Map<string, string[]>();
    const nodeMap = new Map<string, PipelineNodeConfig>();

    for (const n of pipeline.nodes) {
      nodeMap.set(n.id, n);
      inDegree.set(n.id, 0);
      adj.set(n.id, []);
    }
    for (const e of pipeline.edges) {
      if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) continue;
      adj.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
    }

    const queue: string[] = [];
    for (const [id, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(id);
    }

    const ordered: PipelineNodeConfig[] = [];
    while (queue.length > 0) {
      const id = queue.shift()!;
      ordered.push(nodeMap.get(id)!);
      for (const next of adj.get(id) || []) {
        const nextDeg = (inDegree.get(next) || 1) - 1;
        inDegree.set(next, nextDeg);
        if (nextDeg === 0) queue.push(next);
      }
    }

    if (ordered.length !== pipeline.nodes.length) {
      throw new Error('Pipeline contains a cycle; pipelines must be directed acyclic graphs (DAG).');
    }
    return ordered;
  }

  private async executeNode(
    node: PipelineNodeConfig,
    inputs: Dataset[],
    dryRun: boolean,
    signal: AbortSignal
  ): Promise<Dataset> {
    const primary = inputs[0] || { columns: [], rows: [] };
    const cfg = node.config || {};

    switch (node.type) {
      case 'db_source': {
        const connId = String(cfg.connectionId || '');
        const sql = String(cfg.sql || '').trim();
        if (!connId || !sql) throw new Error('Database source requires connectionId and SQL query.');
        const connCfg = this.resolveConnectionConfig(connId);
        if (!connCfg) throw new Error(`Connection profile "${connId}" not found.`);
        const roErr = validateReadOnlySql(sql);
        if (roErr) throw new Error(`Database source must be read-only: ${roErr}`);
        const res = await this.dbManager.execute(connCfg, sql, { signal, maxRows: 10000 });
        if (!res.success) throw new Error(res.error || 'Database source query failed.');
        return { columns: res.columns, rows: res.rows };
      }

      case 'csv_source': {
        const filePath = String(cfg.filePath || '').trim();
        const inlineCsv = String(cfg.inlineCsv || '').trim();
        if (!filePath && !inlineCsv) throw new Error('CSV source requires a file path or sample CSV data.');
        const content = inlineCsv || await fs.readFile(filePath, 'utf8');
        const parsed = Papa.parse<Record<string, unknown>>(content, {
          header: true,
          skipEmptyLines: true,
          dynamicTyping: true,
        });
        if (parsed.errors.length > 0) {
          throw new Error(`CSV parse error: ${parsed.errors[0].message}`);
        }
        const rows = parsed.data;
        const columns = parsed.meta.fields || (rows[0] ? Object.keys(rows[0]) : []);
        return { columns, rows };
      }

      case 'excel_source': {
        const filePath = String(cfg.filePath || '').trim();
        if (!filePath) throw new Error('Excel source requires filePath.');
        const buf = await fs.readFile(filePath);
        const wb = XLSX.read(buf, { type: 'buffer' });
        const sheetName = String(cfg.sheetName || wb.SheetNames[0] || '');
        const ws = wb.Sheets[sheetName];
        if (!ws) throw new Error(`Worksheet "${sheetName}" not found.`);
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: null });
        const columns = rows[0] ? Object.keys(rows[0]) : [];
        return { columns, rows };
      }

      case 'json_source': {
        const filePath = String(cfg.filePath || '').trim();
        if (!filePath) throw new Error('JSON source requires filePath.');
        const raw = await fs.readFile(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        const rows: Array<Record<string, unknown>> = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.rows)
          ? parsed.rows
          : [parsed];
        const columns = rows[0] ? Object.keys(rows[0]) : [];
        return { columns, rows };
      }

      case 'filter': {
        const column = String(cfg.column || '');
        const operator = String(cfg.operator || 'equals');
        const value = cfg.value;
        if (!column) return primary;

        const filtered = primary.rows.filter((row) => {
          const cell = row[column];
          if (operator === 'is_not_null') return cell !== null && cell !== undefined && cell !== '';
          if (operator === 'is_null') return cell === null || cell === undefined || cell === '';
          if (operator === 'contains') return String(cell ?? '').toLowerCase().includes(String(value ?? '').toLowerCase());
          const numCell = Number(cell);
          const numVal = Number(value);
          if (operator === 'gt') return Number.isFinite(numCell) && numCell > numVal;
          if (operator === 'lt') return Number.isFinite(numCell) && numCell < numVal;
          if (operator === 'gte') return Number.isFinite(numCell) && numCell >= numVal;
          if (operator === 'lte') return Number.isFinite(numCell) && numCell <= numVal;
          if (operator === 'not_equals') return String(cell ?? '') !== String(value ?? '');
          return String(cell ?? '') === String(value ?? '');
        });
        return { columns: primary.columns, rows: filtered };
      }

      case 'join': {
        const right = inputs[1];
        if (!right) throw new Error('Join node requires two upstream input connections.');
        const leftKey = String(cfg.leftKey || '');
        const rightKey = String(cfg.rightKey || '');
        const joinType = String(cfg.joinType || 'inner');
        if (!leftKey || !rightKey) throw new Error('Join node requires leftKey and rightKey.');

        const rightIndex = new Map<string, Array<Record<string, unknown>>>();
        for (const r of right.rows) {
          const k = String(r[rightKey] ?? '');
          if (!rightIndex.has(k)) rightIndex.set(k, []);
          rightIndex.get(k)!.push(r);
        }

        const joinedRows: Array<Record<string, unknown>> = [];
        for (const l of primary.rows) {
          const k = String(l[leftKey] ?? '');
          const matches = rightIndex.get(k);
          if (matches && matches.length > 0) {
            for (const r of matches) {
              const merged: Record<string, unknown> = { ...l };
              for (const [rk, rv] of Object.entries(r)) {
                merged[rk in merged ? `right_${rk}` : rk] = rv;
              }
              joinedRows.push(merged);
            }
          } else if (joinType === 'left') {
            joinedRows.push({ ...l });
          }
        }
        const columns = joinedRows[0] ? Object.keys(joinedRows[0]) : [...primary.columns, ...right.columns];
        return { columns, rows: joinedRows };
      }

      case 'aggregate': {
        const groupBy = String(cfg.groupBy || '');
        const metricCol = String(cfg.metricColumn || '');
        const fn = String(cfg.aggregation || 'count').toLowerCase();
        const groups = new Map<string, Array<Record<string, unknown>>>();

        for (const r of primary.rows) {
          const key = groupBy ? String(r[groupBy] ?? 'NULL') : '__all__';
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key)!.push(r);
        }

        const outCol = `${fn}_${metricCol || 'rows'}`;
        const rows: Array<Record<string, unknown>> = [];
        for (const [k, items] of groups.entries()) {
          const nums = metricCol
            ? items.map((i) => Number(i[metricCol])).filter((n) => Number.isFinite(n))
            : [];
          let val = 0;
          if (fn === 'count') val = items.length;
          else if (fn === 'sum') val = nums.reduce((a, b) => a + b, 0);
          else if (fn === 'avg') val = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
          else if (fn === 'min') val = nums.length ? Math.min(...nums) : 0;
          else if (fn === 'max') val = nums.length ? Math.max(...nums) : 0;

          const row: Record<string, unknown> = {};
          if (groupBy) row[groupBy] = k;
          row[outCol] = val;
          rows.push(row);
        }
        const columns = groupBy ? [groupBy, outCol] : [outCol];
        return { columns, rows };
      }

      case 'validate': {
        const requiredCols = Array.isArray(cfg.requiredColumns)
          ? cfg.requiredColumns.map(String)
          : String(cfg.requiredColumns || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
        const failOnInvalid = Boolean(cfg.failOnInvalid);

        const validRows: Array<Record<string, unknown>> = [];
        let invalidCount = 0;
        for (const r of primary.rows) {
          const missing = requiredCols.some((c) => r[c] === null || r[c] === undefined || r[c] === '');
          if (missing) {
            invalidCount++;
            if (failOnInvalid) {
              throw new Error(`Validation failed: missing required field(s) [${requiredCols.join(', ')}].`);
            }
          } else {
            validRows.push(r);
          }
        }
        if (invalidCount > 0 && validRows.length === 0 && primary.rows.length > 0) {
          throw new Error(`All ${invalidCount} rows failed validation for [${requiredCols.join(', ')}].`);
        }
        return { columns: primary.columns, rows: validRows };
      }

      case 'sql_transform': {
        const sql = String(cfg.sql || 'SELECT * FROM input').trim();
        const roErr = validateReadOnlySql(sql);
        if (roErr) throw new Error(`SQL Transform must be a read-only SELECT/CTE query: ${roErr}`);

        const nodeSqlite = getNodeSqlite();
        if (!nodeSqlite?.DatabaseSync) {
          throw new Error('In-memory SQL transform requires node:sqlite.');
        }

        const memDb = new nodeSqlite.DatabaseSync(':memory:');
        try {
          const cols = primary.columns.length > 0 ? primary.columns : ['value'];
          const colDefs = cols.map((c) => `"${c.replace(/"/g, '""')}" TEXT`).join(', ');
          memDb.exec(`CREATE TABLE input (${colDefs});`);

          if (primary.rows.length > 0) {
            const placeholders = cols.map(() => '?').join(', ');
            const insertStmt = memDb.prepare(
              `INSERT INTO input (${cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ')}) VALUES (${placeholders})`
            );
            for (const row of primary.rows) {
              insertStmt.run(...cols.map((c) => (row[c] === undefined ? null : row[c])));
            }
          }

          const outRows = memDb.prepare(sql).all() as Array<Record<string, unknown>>;
          const outCols = outRows[0] ? Object.keys(outRows[0]) : [];
          return { columns: outCols, rows: outRows };
        } finally {
          memDb.close();
        }
      }

      case 'db_destination': {
        const connId = String(cfg.connectionId || '');
        const tableName = String(cfg.tableName || '').trim();
        if (!connId || !tableName) throw new Error('Database destination requires connectionId and tableName.');
        const connCfg = this.resolveConnectionConfig(connId);
        if (!connCfg) throw new Error(`Connection profile "${connId}" not found.`);
        if (dryRun) return primary;

        if (cfg.truncateBeforeLoad) {
          const delSql = `DELETE FROM "${tableName.replace(/"/g, '')}";`;
          const delRes = await this.dbManager.execute(connCfg, delSql, { signal });
          if (!delRes.success) throw new Error(delRes.error || 'Failed to clear destination table.');
        }

        const cols = primary.columns;
        if (cols.length === 0 || primary.rows.length === 0) return primary;

        const quote = (id: string) =>
          connCfg.engine === 'mysql' || connCfg.engine === 'mariadb'
            ? `\`${id.replace(/`/g, '')}\``
            : `"${id.replace(/"/g, '')}"`;

        const colList = cols.map(quote).join(', ');
        for (let i = 0; i < primary.rows.length; i++) {
          const row = primary.rows[i];
          const placeholders = cols
            .map((_, idx) => (connCfg.engine === 'postgres' ? `$${idx + 1}` : '?'))
            .join(', ');
          const insertSql = `INSERT INTO ${quote(tableName)} (${colList}) VALUES (${placeholders});`;
          const params = cols.map((c) => (row[c] === undefined ? null : row[c]));
          const res = await this.dbManager.execute(connCfg, insertSql, { params, signal });
          if (!res.success) {
            throw new Error(`Failed inserting row ${i + 1} into ${tableName}: ${res.error}`);
          }
        }
        return primary;
      }

      case 'file_export': {
        const filePath = String(cfg.filePath || '').trim();
        const format = String(cfg.format || path.extname(filePath).replace('.', '') || 'csv').toLowerCase();
        if (!filePath) throw new Error('File export requires filePath.');
        if (dryRun) return primary;

        await fs.mkdir(path.dirname(filePath), { recursive: true });
        if (format === 'json') {
          await fs.writeFile(filePath, JSON.stringify(primary.rows, null, 2), 'utf8');
        } else if (format === 'xlsx') {
          const ws = XLSX.utils.json_to_sheet(primary.rows);
          const wb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(wb, ws, 'Export');
          XLSX.writeFile(wb, filePath);
        } else {
          const csv = Papa.unparse(primary.rows);
          await fs.writeFile(filePath, csv, 'utf8');
        }
        return primary;
      }

      default:
        return primary;
    }
  }
}

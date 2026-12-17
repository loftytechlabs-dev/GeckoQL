import type { SchemaSnapshot, SqlEngineType } from '@geckoql/shared';
import type { AggregationType, FieldMapping, VisualFilter, VisualSpec } from '../grammar/visualSpec.js';

export interface SemanticRelationship {
  id: string;
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  cardinality: '1:1' | '1:N' | 'N:1' | 'N:M';
  joinType?: 'INNER' | 'LEFT';
}

export interface BuiltQueryPlan {
  sql: string;
  tablesUsed: string[];
  joinClauses: string[];
  requiresLocalPostProcessing: boolean;
  warnings: string[];
}

export function quoteIdent(name: string, engine: SqlEngineType = 'postgres'): string {
  const clean = name.replace(/["`[\]]/g, '');
  if (engine === 'mysql' || engine === 'mariadb') return `\`${clean}\``;
  if (engine === 'mssql') return `[${clean}]`;
  return `"${clean}"`;
}

export function quoteRef(tableOrAlias: string | undefined, col: string, engine: SqlEngineType = 'postgres'): string {
  if (!tableOrAlias) return quoteIdent(col, engine);
  return `${quoteIdent(tableOrAlias, engine)}.${quoteIdent(col, engine)}`;
}

function escapeLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  const s = String(val).replace(/'/g, "''");
  return `'${s}'`;
}

function formatDateGrainExpr(expr: string, grain: FieldMapping['timeGrain'], engine: SqlEngineType): string {
  if (!grain || grain === 'raw') return expr;
  if (engine === 'postgres' || engine === 'duckdb' || engine === 'loftydb') {
    return `DATE_TRUNC('${grain}', ${expr})`;
  }
  if (engine === 'sqlite') {
    const fmtMap: Record<string, string> = {
      year: '%Y-01-01',
      month: '%Y-%m-01',
      day: '%Y-%m-%d',
      hour: '%Y-%m-%d %H:00:00',
      week: '%Y-W%W',
      quarter: '%Y-%m',
    };
    return `strftime('${fmtMap[grain] || '%Y-%m-%d'}', ${expr})`;
  }
  if (engine === 'mysql' || engine === 'mariadb') {
    const fmtMap: Record<string, string> = {
      year: '%Y-01-01',
      month: '%Y-%m-01',
      day: '%Y-%m-%d',
      hour: '%Y-%m-%d %H:00:00',
      week: '%x-W%v',
      quarter: '%Y-%m',
    };
    return `DATE_FORMAT(${expr}, '${fmtMap[grain] || '%Y-%m-%d'}')`;
  }
  return `CAST(${expr} AS DATE)`;
}

function formatAggSql(
  expr: string,
  agg: AggregationType | undefined,
  engine: SqlEngineType
): { sql: string; needsLocal: boolean } {
  switch (agg || 'none') {
    case 'none':
      return { sql: expr, needsLocal: false };
    case 'sum':
      return { sql: `SUM(${expr})`, needsLocal: false };
    case 'avg':
      return { sql: `AVG(${expr})`, needsLocal: false };
    case 'count':
      return { sql: `COUNT(${expr})`, needsLocal: false };
    case 'count_distinct':
      return { sql: `COUNT(DISTINCT ${expr})`, needsLocal: false };
    case 'min':
      return { sql: `MIN(${expr})`, needsLocal: false };
    case 'max':
      return { sql: `MAX(${expr})`, needsLocal: false };
    case 'median':
      if (engine === 'duckdb') return { sql: `MEDIAN(${expr})`, needsLocal: false };
      if (engine === 'postgres') return { sql: `PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ${expr})`, needsLocal: false };
      return { sql: expr, needsLocal: true };
    case 'percentile_90':
      if (engine === 'postgres' || engine === 'duckdb') {
        return { sql: `PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY ${expr})`, needsLocal: false };
      }
      return { sql: expr, needsLocal: true };
    case 'percentile_95':
      if (engine === 'postgres' || engine === 'duckdb') {
        return { sql: `PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY ${expr})`, needsLocal: false };
      }
      return { sql: expr, needsLocal: true };
    case 'stddev':
      if (engine === 'sqlite') return { sql: expr, needsLocal: true };
      return { sql: `STDDEV(${expr})`, needsLocal: false };
    case 'variance':
      if (engine === 'sqlite') return { sql: expr, needsLocal: true };
      return { sql: `VARIANCE(${expr})`, needsLocal: false };
    case 'running_total':
    case 'moving_avg':
    case 'rank':
    case 'pct_total':
    case 'period_diff':
      return { sql: `SUM(${expr})`, needsLocal: true };
  }
}

export function buildFilterClause(f: VisualFilter, engine: SqlEngineType, tableRef?: string): string | null {
  if (!f.enabled) return null;
  const col = quoteRef(tableRef, f.field, engine);
  switch (f.operator) {
    case 'is_null':
      return `${col} IS NULL`;
    case 'not_null':
      return `${col} IS NOT NULL`;
    case 'eq':
      return `${col} = ${escapeLiteral(f.value)}`;
    case 'neq':
      return `${col} <> ${escapeLiteral(f.value)}`;
    case 'gt':
      return `${col} > ${escapeLiteral(f.value)}`;
    case 'gte':
      return `${col} >= ${escapeLiteral(f.value)}`;
    case 'lt':
      return `${col} < ${escapeLiteral(f.value)}`;
    case 'lte':
      return `${col} <= ${escapeLiteral(f.value)}`;
    case 'contains':
      return `LOWER(CAST(${col} AS VARCHAR(255))) LIKE LOWER(${escapeLiteral(`%${String(f.value ?? '')}%`)})`;
    case 'between':
      return `${col} BETWEEN ${escapeLiteral(f.value)} AND ${escapeLiteral(f.valueTo)}`;
    case 'in': {
      const vals = (f.values || []).map(escapeLiteral);
      return vals.length > 0 ? `${col} IN (${vals.join(', ')})` : null;
    }
    case 'not_in': {
      const vals = (f.values || []).map(escapeLiteral);
      return vals.length > 0 ? `${col} NOT IN (${vals.join(', ')})` : null;
    }
  }
}

function findJoinPath(
  baseTable: string,
  targetTables: string[],
  schema: SchemaSnapshot | null | undefined,
  extraRels: SemanticRelationship[] = []
): Array<{ table: string; fromTable: string; fromCol: string; toCol: string; joinType: 'INNER' | 'LEFT' }> {
  const edges: Array<{ from: string; fromCol: string; to: string; toCol: string; joinType: 'INNER' | 'LEFT' }> = [];
  for (const t of schema?.tables || []) {
    for (const fk of t.foreignKeys || []) {
      edges.push({ from: t.name, fromCol: fk.column, to: fk.referencesTable, toCol: fk.referencesColumn, joinType: 'LEFT' });
      edges.push({ from: fk.referencesTable, fromCol: fk.referencesColumn, to: t.name, toCol: fk.column, joinType: 'LEFT' });
    }
  }
  for (const rel of extraRels) {
    edges.push({ from: rel.fromTable, fromCol: rel.fromColumn, to: rel.toTable, toCol: rel.toColumn, joinType: rel.joinType || 'LEFT' });
    edges.push({ from: rel.toTable, fromCol: rel.toColumn, to: rel.fromTable, toCol: rel.fromColumn, joinType: rel.joinType || 'LEFT' });
  }

  const joined = new Set<string>([baseTable]);
  const plan: Array<{ table: string; fromTable: string; fromCol: string; toCol: string; joinType: 'INNER' | 'LEFT' }> = [];

  for (const target of targetTables) {
    if (joined.has(target)) continue;
    // BFS from any already-joined table
    const queue: Array<{ table: string; path: typeof plan }> = [...joined].map((t) => ({ table: t, path: [] }));
    const visited = new Set<string>(joined);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.table === target) {
        for (const step of cur.path) {
          if (!joined.has(step.table)) {
            joined.add(step.table);
            plan.push(step);
          }
        }
        break;
      }
      for (const e of edges) {
        if (e.from === cur.table && !visited.has(e.to)) {
          visited.add(e.to);
          queue.push({
            table: e.to,
            path: [...cur.path, { table: e.to, fromTable: e.from, fromCol: e.fromCol, toCol: e.toCol, joinType: e.joinType }],
          });
        }
      }
    }
  }
  return plan;
}

function splitFieldRef(field: string, fallbackTable?: string): { table?: string; column: string } {
  const idx = field.indexOf('.');
  if (idx > 0) {
    return { table: field.slice(0, idx), column: field.slice(idx + 1) };
  }
  return { table: fallbackTable, column: field };
}

export function buildVisualSqlQuery(
  spec: VisualSpec,
  schema?: SchemaSnapshot | null,
  relationships: SemanticRelationship[] = []
): BuiltQueryPlan {
  const engine: SqlEngineType = spec.dataSource.engine || schema?.engine || 'sqlite';
  const warnings: string[] = [];

  if (spec.dataSource.mode === 'direct_sql' && spec.dataSource.sql?.trim() && !spec.dataSource.tableName) {
    return {
      sql: spec.dataSource.sql.trim(),
      tablesUsed: [],
      joinClauses: [],
      requiresLocalPostProcessing: false,
      warnings,
    };
  }

  const baseTable = spec.dataSource.tableName || schema?.tables[0]?.name;
  if (!baseTable) {
    return {
      sql: spec.dataSource.sql || '',
      tablesUsed: [],
      joinClauses: [],
      requiresLocalPostProcessing: false,
      warnings: ['No base table selected'],
    };
  }

  const allMappings: FieldMapping[] = [
    ...(spec.encodings.x ? [spec.encodings.x] : []),
    ...(spec.encodings.color ? [spec.encodings.color] : []),
    ...(spec.encodings.group ? [spec.encodings.group] : []),
    ...(spec.encodings.rowFacet ? [spec.encodings.rowFacet] : []),
    ...(spec.encodings.colFacet ? [spec.encodings.colFacet] : []),
    ...(spec.encodings.y || []),
    ...(spec.encodings.y2 || []),
    ...(spec.encodings.size ? [spec.encodings.size] : []),
    ...(spec.encodings.lat ? [spec.encodings.lat] : []),
    ...(spec.encodings.lon ? [spec.encodings.lon] : []),
  ];

  const referencedTables = new Set<string>([baseTable]);
  for (const m of allMappings) {
    const parsed = splitFieldRef(m.field, baseTable);
    if (parsed.table) referencedTables.add(parsed.table);
  }
  for (const f of spec.filters) {
    const parsed = splitFieldRef(f.field, baseTable);
    if (parsed.table) referencedTables.add(parsed.table);
  }

  const joinPlan = findJoinPath(baseTable, [...referencedTables], schema, relationships);
  const joinClauses = joinPlan.map(
    (j) =>
      `${j.joinType} JOIN ${quoteIdent(j.table, engine)} ON ${quoteRef(j.fromTable, j.fromCol, engine)} = ${quoteRef(j.table, j.toCol, engine)}`
  );

  const dims = [
    spec.encodings.x,
    spec.encodings.color,
    spec.encodings.group,
    spec.encodings.rowFacet,
    spec.encodings.colFacet,
  ].filter((d): d is FieldMapping => Boolean(d));

  const measures = [...(spec.encodings.y || []), ...(spec.encodings.y2 || [])];
  if (spec.encodings.size) measures.push(spec.encodings.size);

  const selectCols: string[] = [];
  const groupCols: string[] = [];
  let requiresLocalPostProcessing = false;
  const hasAnyAgg = measures.some((m) => m.aggregation && m.aggregation !== 'none');

  for (const d of dims) {
    const ref = splitFieldRef(d.field, referencedTables.size > 1 ? baseTable : d.field.includes('.') ? undefined : undefined);
    const rawExpr = ref.table ? quoteRef(ref.table, ref.column, engine) : quoteIdent(ref.column, engine);
    const grainExpr = formatDateGrainExpr(rawExpr, d.timeGrain, engine);
    const alias = quoteIdent(d.label || ref.column, engine);
    selectCols.push(`${grainExpr} AS ${alias}`);
    if (hasAnyAgg) groupCols.push(grainExpr);
  }

  for (const m of measures) {
    const ref = splitFieldRef(m.field, referencedTables.size > 1 ? baseTable : undefined);
    const rawExpr = ref.table ? quoteRef(ref.table, ref.column, engine) : quoteIdent(ref.column, engine);
    const aggRes = formatAggSql(rawExpr, m.aggregation, engine);
    if (aggRes.needsLocal) requiresLocalPostProcessing = true;
    const aliasName = m.label || m.field.split('.').pop() || m.field;
    selectCols.push(`${aggRes.sql} AS ${quoteIdent(aliasName, engine)}`);
  }

  if (selectCols.length === 0) {
    selectCols.push('*');
  }

  const whereParts = spec.filters
    .map((f) => {
      const ref = splitFieldRef(f.field, referencedTables.size > 1 ? baseTable : undefined);
      return buildFilterClause({ ...f, field: ref.column }, engine, ref.table);
    })
    .filter((x): x is string => Boolean(x));

  const limit = spec.sort?.topN || spec.dataSource.sampleLimit || 1000;
  const topPrefix = engine === 'mssql' ? `TOP (${limit}) ` : '';
  const limitSuffix = engine === 'mssql' ? '' : `\nLIMIT ${limit}`;

  const lines: string[] = [
    `SELECT ${topPrefix}${selectCols.join(', ')}`,
    `FROM ${quoteIdent(baseTable, engine)}`,
    ...joinClauses,
  ];
  if (whereParts.length > 0) lines.push(`WHERE ${whereParts.join(' AND ')}`);
  if (groupCols.length > 0 && !requiresLocalPostProcessing) {
    lines.push(`GROUP BY ${groupCols.join(', ')}`);
  }
  if (spec.sort?.field) {
    const sortRef = splitFieldRef(spec.sort.field, undefined);
    lines.push(`ORDER BY ${quoteIdent(sortRef.column, engine)} ${spec.sort.direction.toUpperCase()}`);
  } else if (dims[0] && hasAnyAgg && !requiresLocalPostProcessing) {
    const dAlias = dims[0].label || dims[0].field.split('.').pop() || dims[0].field;
    lines.push(`ORDER BY ${quoteIdent(dAlias, engine)} ASC`);
  }

  return {
    sql: lines.join('\n') + limitSuffix + ';',
    tablesUsed: [baseTable, ...joinPlan.map((j) => j.table)],
    joinClauses,
    requiresLocalPostProcessing,
    warnings,
  };
}

function computeQuantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

export function computeAggregatedValue(values: number[], agg: AggregationType): number {
  if (values.length === 0) return 0;
  if (agg === 'count') return values.length;
  if (agg === 'count_distinct') return new Set(values).size;
  if (agg === 'sum') return values.reduce((a, b) => a + b, 0);
  if (agg === 'avg') return values.reduce((a, b) => a + b, 0) / values.length;
  if (agg === 'min') return Math.min(...values);
  if (agg === 'max') return Math.max(...values);
  const sorted = [...values].sort((a, b) => a - b);
  if (agg === 'median') return computeQuantile(sorted, 0.5);
  if (agg === 'percentile_90') return computeQuantile(sorted, 0.9);
  if (agg === 'percentile_95') return computeQuantile(sorted, 0.95);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / Math.max(1, values.length - 1);
  if (agg === 'variance') return variance;
  if (agg === 'stddev') return Math.sqrt(variance);
  return values.reduce((a, b) => a + b, 0);
}

export function applyFiltersLocally(
  rows: Array<Record<string, unknown>>,
  filters: VisualFilter[]
): Array<Record<string, unknown>> {
  const active = filters.filter((f) => f.enabled);
  if (active.length === 0) return rows;
  return rows.filter((row) =>
    active.every((f) => {
      const raw = row[f.field] ?? row[f.field.split('.').pop() || f.field];
      switch (f.operator) {
        case 'is_null':
          return raw === null || raw === undefined || raw === '';
        case 'not_null':
          return raw !== null && raw !== undefined && raw !== '';
        case 'eq':
          return String(raw) === String(f.value);
        case 'neq':
          return String(raw) !== String(f.value);
        case 'gt':
          return Number(raw) > Number(f.value);
        case 'gte':
          return Number(raw) >= Number(f.value);
        case 'lt':
          return Number(raw) < Number(f.value);
        case 'lte':
          return Number(raw) <= Number(f.value);
        case 'contains':
          return String(raw ?? '').toLowerCase().includes(String(f.value ?? '').toLowerCase());
        case 'between':
          return Number(raw) >= Number(f.value) && Number(raw) <= Number(f.valueTo);
        case 'in':
          return (f.values || []).map(String).includes(String(raw));
        case 'not_in':
          return !(f.values || []).map(String).includes(String(raw));
      }
    })
  );
}

export function aggregateDatasetLocally(
  rows: Array<Record<string, unknown>>,
  spec: VisualSpec
): Array<Record<string, unknown>> {
  const filtered = applyFiltersLocally(rows, spec.filters);
  const xField = spec.encodings.x?.field;
  const colorField = spec.encodings.color?.field;
  const measures = [...(spec.encodings.y || []), ...(spec.encodings.y2 || [])];
  const hasAgg = measures.some((m) => m.aggregation && m.aggregation !== 'none');

  if (!hasAgg || !xField) {
    let out = [...filtered];
    if (spec.sort?.field) {
      const sf = spec.sort.field;
      const dir = spec.sort.direction === 'desc' ? -1 : 1;
      out.sort((a, b) => {
        const na = Number(a[sf]);
        const nb = Number(b[sf]);
        if (Number.isFinite(na) && Number.isFinite(nb)) return (na - nb) * dir;
        return String(a[sf] ?? '').localeCompare(String(b[sf] ?? '')) * dir;
      });
    }
    if (spec.sort?.topN) out = out.slice(0, spec.sort.topN);
    return out;
  }

  const buckets = new Map<string, Array<Record<string, unknown>>>();
  for (const row of filtered) {
    const xVal = String(row[xField] ?? row[xField.split('.').pop() || xField] ?? 'NULL');
    const cVal = colorField ? String(row[colorField] ?? row[colorField.split('.').pop() || colorField] ?? 'NULL') : '';
    const key = colorField ? `${xVal}\u0001${cVal}` : xVal;
    const list = buckets.get(key) || [];
    list.push(row);
    buckets.set(key, list);
  }

  let out: Array<Record<string, unknown>> = [];
  for (const [key, grp] of buckets.entries()) {
    const [xVal, cVal] = colorField ? key.split('\u0001') : [key, undefined];
    const rec: Record<string, unknown> = { [xField]: xVal };
    if (colorField && cVal !== undefined) rec[colorField] = cVal;
    for (const m of measures) {
      const fname = m.label || m.field;
      const rawKey = m.field.split('.').pop() || m.field;
      const agg = m.aggregation || 'sum';
      if (agg === 'count') {
        rec[fname] = grp.length;
      } else if (agg === 'count_distinct') {
        rec[fname] = new Set(grp.map((r) => String(r[m.field] ?? r[rawKey] ?? ''))).size;
      } else {
        const nums = grp
          .map((r) => Number(r[m.field] ?? r[rawKey]))
          .filter((n) => Number.isFinite(n));
        const baseAgg: AggregationType =
          agg === 'running_total' || agg === 'moving_avg' || agg === 'rank' || agg === 'pct_total' || agg === 'period_diff'
            ? 'sum'
            : agg;
        rec[fname] = Number(computeAggregatedValue(nums, baseAgg).toFixed(6));
      }
    }
    out.push(rec);
  }

  // Sort before computing window/table calculations
  if (spec.sort?.field) {
    const sf = spec.sort.field;
    const dir = spec.sort.direction === 'desc' ? -1 : 1;
    out.sort((a, b) => {
      const na = Number(a[sf]);
      const nb = Number(b[sf]);
      if (Number.isFinite(na) && Number.isFinite(nb)) return (na - nb) * dir;
      return String(a[sf] ?? '').localeCompare(String(b[sf] ?? '')) * dir;
    });
  }

  // Post-process window / table calculations deterministically
  for (const m of measures) {
    const fname = m.label || m.field;
    const agg = m.aggregation;
    if (agg === 'running_total') {
      let acc = 0;
      out = out.map((r) => {
        acc += Number(r[fname]) || 0;
        return { ...r, [fname]: Number(acc.toFixed(6)) };
      });
    } else if (agg === 'moving_avg') {
      const win = 3;
      out = out.map((r, idx) => {
        const slice = out.slice(Math.max(0, idx - win + 1), idx + 1);
        const avg = slice.reduce((a, x) => a + (Number(x[fname]) || 0), 0) / slice.length;
        return { ...r, [fname]: Number(avg.toFixed(6)) };
      });
    } else if (agg === 'pct_total') {
      const grand = out.reduce((a, x) => a + Math.abs(Number(x[fname]) || 0), 0) || 1;
      out = out.map((r) => ({ ...r, [fname]: Number((((Number(r[fname]) || 0) / grand) * 100).toFixed(4)) }));
    } else if (agg === 'period_diff') {
      out = out.map((r, idx) => {
        if (idx === 0) return { ...r, [fname]: 0 };
        const prev = Number(out[idx - 1][fname]) || 0;
        const curr = Number(r[fname]) || 0;
        return { ...r, [fname]: Number((curr - prev).toFixed(6)) };
      });
    } else if (agg === 'rank') {
      const sortedVals = [...out].map((r) => Number(r[fname]) || 0).sort((a, b) => b - a);
      out = out.map((r) => ({ ...r, [fname]: sortedVals.indexOf(Number(r[fname]) || 0) + 1 }));
    }
  }

  if (spec.sort?.topN) out = out.slice(0, spec.sort.topN);
  return out;
}

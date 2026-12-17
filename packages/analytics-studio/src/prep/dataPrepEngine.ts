import type { SqlEngineType } from '@geckoql/shared';
import type { VisualTransformStep } from '../grammar/visualSpec.js';
import { computeAggregatedValue } from '../query/visualQueryBuilder.js';

export interface PrepPipelineResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  appliedSteps: number;
  warnings: string[];
}

export function applyPrepPipeline(
  inputRows: Array<Record<string, unknown>>,
  inputColumns: string[],
  steps: VisualTransformStep[]
): PrepPipelineResult {
  let rows = inputRows.map((r) => ({ ...r }));
  let columns = [...inputColumns];
  const warnings: string[] = [];
  let appliedSteps = 0;

  for (const step of steps) {
    if (!step.enabled) continue;
    appliedSteps++;
    const p = step.params || {};

    switch (step.type) {
      case 'rename': {
        const from = String(p.from || '');
        const to = String(p.to || '');
        if (!from || !to || from === to) break;
        columns = columns.map((c) => (c === from ? to : c));
        rows = rows.map((r) => {
          const next = { ...r };
          if (Object.prototype.hasOwnProperty.call(next, from)) {
            next[to] = next[from];
            delete next[from];
          }
          return next;
        });
        break;
      }

      case 'cast': {
        const field = String(p.field || '');
        const targetType = String(p.targetType || 'string');
        if (!field) break;
        rows = rows.map((r) => {
          const v = r[field];
          let converted: unknown = v;
          if (v === null || v === undefined || v === '') converted = null;
          else if (targetType === 'number') {
            const n = Number(v);
            converted = Number.isFinite(n) ? n : null;
          } else if (targetType === 'boolean') {
            converted = v === true || String(v).toLowerCase() === 'true' || v === 1;
          } else if (targetType === 'date') {
            const d = new Date(String(v));
            converted = Number.isNaN(d.getTime()) ? null : d.toISOString();
          } else {
            converted = String(v);
          }
          return { ...r, [field]: converted };
        });
        break;
      }

      case 'fill_null': {
        const field = String(p.field || '');
        const strategy = String(p.strategy || 'constant');
        if (!field) break;
        if (strategy === 'drop') {
          rows = rows.filter((r) => r[field] !== null && r[field] !== undefined && r[field] !== '');
          break;
        }
        let fillVal: unknown = p.value ?? 0;
        if (strategy === 'mean' || strategy === 'median') {
          const nums = rows.map((r) => Number(r[field])).filter((n) => Number.isFinite(n));
          fillVal = Number(computeAggregatedValue(nums, strategy === 'mean' ? 'avg' : 'median').toFixed(4));
        }
        rows = rows.map((r) =>
          r[field] === null || r[field] === undefined || r[field] === '' ? { ...r, [field]: fillVal } : r
        );
        break;
      }

      case 'deduplicate': {
        const keyFields = Array.isArray(p.fields) && p.fields.length > 0 ? p.fields.map(String) : columns;
        const seen = new Set<string>();
        rows = rows.filter((r) => {
          const key = keyFields.map((k) => String(r[k] ?? '')).join('\u0001');
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        break;
      }

      case 'filter': {
        const field = String(p.field || '');
        const op = String(p.operator || 'contains');
        const val = p.value;
        if (!field) break;
        rows = rows.filter((r) => {
          const raw = r[field];
          if (op === 'eq') return String(raw) === String(val);
          if (op === 'neq') return String(raw) !== String(val);
          if (op === 'gt') return Number(raw) > Number(val);
          if (op === 'lt') return Number(raw) < Number(val);
          if (op === 'not_null') return raw !== null && raw !== undefined && raw !== '';
          return String(raw ?? '').toLowerCase().includes(String(val ?? '').toLowerCase());
        });
        break;
      }

      case 'sort': {
        const field = String(p.field || '');
        const dir = String(p.direction || 'asc') === 'desc' ? -1 : 1;
        if (!field) break;
        rows.sort((a, b) => {
          const na = Number(a[field]);
          const nb = Number(b[field]);
          if (Number.isFinite(na) && Number.isFinite(nb)) return (na - nb) * dir;
          return String(a[field] ?? '').localeCompare(String(b[field] ?? '')) * dir;
        });
        break;
      }

      case 'limit': {
        const limit = Math.max(1, Number(p.limit) || 100);
        rows = rows.slice(0, limit);
        break;
      }

      case 'date_extract': {
        const field = String(p.field || '');
        const part = String(p.part || 'month');
        const target = String(p.targetColumn || `${field}_${part}`);
        if (!field) break;
        if (!columns.includes(target)) columns.push(target);
        rows = rows.map((r) => {
          const d = new Date(String(r[field] ?? ''));
          if (Number.isNaN(d.getTime())) return { ...r, [target]: null };
          let out: string | number = d.getUTCFullYear();
          if (part === 'month') out = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
          else if (part === 'quarter') out = `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
          else if (part === 'day') out = d.toISOString().slice(0, 10);
          return { ...r, [target]: out };
        });
        break;
      }

      case 'string_op': {
        const field = String(p.field || '');
        const op = String(p.op || 'trim');
        if (!field) break;
        rows = rows.map((r) => {
          const s = String(r[field] ?? '');
          let next = s;
          if (op === 'upper') next = s.toUpperCase();
          else if (op === 'lower') next = s.toLowerCase();
          else if (op === 'trim') next = s.trim();
          return { ...r, [field]: next };
        });
        break;
      }

      case 'numeric_op': {
        const field = String(p.field || '');
        const op = String(p.op || 'round');
        const operand = Number(p.operand ?? 1);
        if (!field) break;
        rows = rows.map((r) => {
          const n = Number(r[field]);
          if (!Number.isFinite(n)) return r;
          let next = n;
          if (op === 'round') next = Number(n.toFixed(Math.max(0, Math.min(6, operand))));
          else if (op === 'abs') next = Math.abs(n);
          else if (op === 'multiply') next = n * operand;
          else if (op === 'log') next = n > 0 ? Number(Math.log(n).toFixed(6)) : 0;
          return { ...r, [field]: next };
        });
        break;
      }

      case 'aggregate': {
        const groupBy = String(p.groupBy || columns[0] || '');
        const metric = String(p.metric || columns[1] || '');
        const agg = (String(p.aggregation || 'sum') as any);
        if (!groupBy || !metric) break;
        const grouped = new Map<string, number[]>();
        for (const r of rows) {
          const k = String(r[groupBy] ?? 'NULL');
          const arr = grouped.get(k) || [];
          const n = Number(r[metric]);
          if (Number.isFinite(n)) arr.push(n);
          grouped.set(k, arr);
        }
        columns = [groupBy, metric];
        rows = [...grouped.entries()].map(([k, vals]) => ({
          [groupBy]: k,
          [metric]: Number(computeAggregatedValue(vals, agg).toFixed(4)),
        }));
        break;
      }

      case 'pivot': {
        const rowCol = String(p.rowField || columns[0] || '');
        const colCol = String(p.colField || columns[1] || '');
        const valCol = String(p.valueField || columns[2] || columns[1] || '');
        if (!rowCol || !colCol) break;
        const pivotCols = new Set<string>();
        const matrix = new Map<string, Record<string, number>>();
        for (const r of rows) {
          const rk = String(r[rowCol] ?? 'NULL');
          const ck = String(r[colCol] ?? 'NULL');
          pivotCols.add(ck);
          const rec = matrix.get(rk) || {};
          rec[ck] = (rec[ck] || 0) + (Number(r[valCol]) || 1);
          matrix.set(rk, rec);
        }
        const pCols = [...pivotCols].slice(0, 24);
        columns = [rowCol, ...pCols];
        rows = [...matrix.entries()].map(([rk, rec]) => {
          const out: Record<string, unknown> = { [rowCol]: rk };
          for (const ck of pCols) out[ck] = rec[ck] ?? 0;
          return out;
        });
        break;
      }

      case 'unpivot': {
        const idCol = String(p.idField || columns[0] || '');
        const valCols = columns.filter((c) => c !== idCol);
        columns = [idCol, 'attribute', 'value'];
        const melted: Array<Record<string, unknown>> = [];
        for (const r of rows) {
          for (const c of valCols) {
            melted.push({ [idCol]: r[idCol], attribute: c, value: r[c] });
          }
        }
        rows = melted;
        break;
      }

      default:
        warnings.push(`Step '${step.type}' passed through`);
    }
  }

  return { columns, rows, appliedSteps, warnings };
}

export function generatePrepSqlPreview(
  tableName: string,
  steps: VisualTransformStep[],
  engine: SqlEngineType = 'postgres'
): string {
  const q = (id: string) => (engine === 'mysql' || engine === 'mariadb' ? `\`${id}\`` : engine === 'mssql' ? `[${id}]` : `"${id}"`);
  let selectExpr = '*';
  const whereParts: string[] = [];
  let orderClause = '';
  let limitClause = '';
  let distinct = '';

  for (const st of steps) {
    if (!st.enabled) continue;
    const p = st.params || {};
    if (st.type === 'filter' && p.field) {
      const f = q(String(p.field));
      if (p.operator === 'not_null') whereParts.push(`${f} IS NOT NULL`);
      else if (p.operator === 'eq') whereParts.push(`${f} = '${String(p.value ?? '').replace(/'/g, "''")}'`);
      else if (p.operator === 'gt') whereParts.push(`${f} > ${Number(p.value) || 0}`);
      else if (p.operator === 'lt') whereParts.push(`${f} < ${Number(p.value) || 0}`);
      else whereParts.push(`CAST(${f} AS TEXT) LIKE '%${String(p.value ?? '').replace(/'/g, "''")}%'`);
    } else if (st.type === 'deduplicate') {
      distinct = 'DISTINCT ';
    } else if (st.type === 'sort' && p.field) {
      orderClause = `\nORDER BY ${q(String(p.field))} ${String(p.direction || 'asc').toUpperCase()}`;
    } else if (st.type === 'limit' && p.limit) {
      limitClause = `\nLIMIT ${Math.max(1, Number(p.limit))}`;
    } else if (st.type === 'rename' && p.from && p.to) {
      selectExpr = `*, ${q(String(p.from))} AS ${q(String(p.to))}`;
    }
  }

  return (
    `SELECT ${distinct}${selectExpr}\nFROM ${q(tableName)}` +
    (whereParts.length ? `\nWHERE ${whereParts.join(' AND ')}` : '') +
    orderClause +
    limitClause +
    ';'
  );
}

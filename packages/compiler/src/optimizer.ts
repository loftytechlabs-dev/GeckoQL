import type {
  ExplainPlanResult,
  OptimizationRecommendation,
  SqlEngineType,
  SqlTableSchema,
} from '@geckoql/shared';
import { quoteIdentifier } from './dialectEngine.js';

/**
 * Analyzes actual SQL text and database EXPLAIN output to produce concrete,
 * non-fabricated optimization recommendations. Never auto-creates indexes.
 */
export function analyzeQueryOptimization(
  sql: string,
  engine: SqlEngineType,
  explain: ExplainPlanResult,
  tables: SqlTableSchema[]
): OptimizationRecommendation[] {
  const recs: OptimizationRecommendation[] = [];
  const trimmed = (sql || '').trim();

  // 1. Check EXPLAIN plan for full table scans
  const seqScans = explain.nodes.filter((n) => n.warning === 'full_scan' && n.relation);
  for (const scan of seqScans) {
    const tbl = tables.find((t) => t.name.toLowerCase() === scan.relation!.toLowerCase());
    // Find columns referenced in WHERE / JOIN ON for this table
    const whereMatch = /\bWHERE\s+([\s\S]+?)(?:\bGROUP\s+BY\b|\bORDER\s+BY\b|\bLIMIT\b|;|$)/i.exec(trimmed);
    const filterCol = tbl?.columns.find(
      (c) => whereMatch?.[1] && new RegExp(`\\b${c.name}\\b`, 'i').test(whereMatch[1])
    );

    if (tbl && filterCol && !filterCol.primaryKey) {
      const idxName = `idx_${tbl.name}_${filterCol.name}`;
      const createIdx = `CREATE INDEX ${quoteIdentifier(idxName, engine)} ON ${quoteIdentifier(tbl.name, engine)} (${quoteIdentifier(filterCol.name, engine)});`;
      recs.push({
        id: `opt_idx_${tbl.name}_${filterCol.name}`,
        category: 'index',
        severity: 'high',
        title: `Add index on ${tbl.name}.${filterCol.name}`,
        rationale: `Execution plan reported a full table scan on "${tbl.name}" while filtering on "${filterCol.name}". Creating an index can eliminate sequential scans.`,
        proposedSql: createIdx,
        requiresApproval: true,
      });
    } else {
      recs.push({
        id: `opt_scan_${scan.relation}`,
        category: 'scan',
        severity: 'medium',
        title: `Full table scan on ${scan.relation}`,
        rationale: `Execution plan performs a sequential scan on "${scan.relation}". Consider filtering on an indexed column or narrowing the selected range.`,
        requiresApproval: false,
      });
    }
  }

  // 2. Check expensive sorting
  if (explain.nodes.some((n) => n.warning === 'expensive_sort')) {
    recs.push({
      id: 'opt_sort',
      category: 'sort',
      severity: 'medium',
      title: 'Avoid in-memory/temp B-Tree sorting',
      rationale: 'Execution plan shows an explicit sort stage. Adding an index matching the ORDER BY columns or reducing sorted rows with a selective WHERE clause can reduce sort overhead.',
      requiresApproval: false,
    });
  }

  // 3. SELECT * projection check
  if (/^\s*SELECT\s+\*\s+FROM\b/i.test(trimmed)) {
    const tblMatch = /\bFROM\s+[`"[]?([A-Za-z0-9_]+)[`"\]]?/i.exec(trimmed);
    const tbl = tblMatch ? tables.find((t) => t.name.toLowerCase() === tblMatch[1].toLowerCase()) : undefined;
    const explicitCols = tbl && tbl.columns.length > 0
      ? tbl.columns.slice(0, 8).map((c) => quoteIdentifier(c.name, engine)).join(', ')
      : undefined;
    recs.push({
      id: 'opt_select_star',
      category: 'simplification',
      severity: 'low',
      title: 'Replace SELECT * with explicit columns',
      rationale: 'Projecting only required columns reduces network/IPC payload size and enables covering-index scans.',
      proposedSql: explicitCols ? trimmed.replace(/^\s*SELECT\s+\*/i, `SELECT ${explicitCols}`) : undefined,
      requiresApproval: false,
    });
  }

  // 4. Leading wildcard LIKE '%term%'
  if (/LIKE\s+['"]%/i.test(trimmed)) {
    recs.push({
      id: 'opt_leading_wildcard',
      category: 'filter',
      severity: 'medium',
      title: 'Leading wildcard prevents B-Tree index usage',
      rationale: "A LIKE '%...' pattern with a leading '%' cannot use a standard B-Tree index. Consider prefix matching ('term%') or full-text indexing if available.",
      requiresApproval: false,
    });
  }

  // 5. Large OFFSET pagination check
  const offsetMatch = /\bOFFSET\s+(\d+)\b/i.exec(trimmed);
  if (offsetMatch && Number(offsetMatch[1]) >= 500) {
    recs.push({
      id: 'opt_offset_pagination',
      category: 'pagination',
      severity: 'medium',
      title: 'Replace deep OFFSET with keyset pagination',
      rationale: `OFFSET ${offsetMatch[1]} requires scanning and discarding ${offsetMatch[1]} rows. Keyset pagination (WHERE id > last_seen_id ORDER BY id LIMIT N) stays constant-time.`,
      requiresApproval: false,
    });
  }

  // 6. Unbounded SELECT without LIMIT
  if (/^\s*SELECT\b/i.test(trimmed) && !/\b(LIMIT|TOP|FETCH\s+NEXT|COUNT\s*\(|SUM\s*\(|AVG\s*\()\b/i.test(trimmed)) {
    recs.push({
      id: 'opt_unbounded_select',
      category: 'pagination',
      severity: 'low',
      title: 'Add a LIMIT clause for interactive queries',
      rationale: 'Unbounded SELECT queries can transfer unexpectedly large result sets on production tables.',
      proposedSql:
        engine === 'mssql'
          ? trimmed.replace(/^\s*SELECT\s+/i, 'SELECT TOP 200 ')
          : `${trimmed.replace(/;\s*$/, '')} LIMIT 200;`,
      requiresApproval: false,
    });
  }

  return recs;
}

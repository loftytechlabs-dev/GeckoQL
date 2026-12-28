import type { InferredRelationship, QueryIR, QueryIntent, SqlEngineType, SqlTableSchema } from '@geckoql/shared';
import { quoteIdentifier } from './dialectEngine.js';

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function findColumn(table: SqlTableSchema, candidates: string[]): string | undefined {
  for (const c of candidates) {
    const found = table.columns.find((col) => col.name.toLowerCase() === c.toLowerCase());
    if (found) return found.name;
  }
  return undefined;
}

/**
 * Builds a structured Intermediate Query Representation (QueryIR) from the analyzed intent and schema.
 */
export function buildQueryIR(
  intent: QueryIntent,
  tables: SqlTableSchema[],
  naturalLanguage: string,
  inferredRelationships?: InferredRelationship[]
): QueryIR {
  const ir: QueryIR = {
    operation: intent.kind,
    targetTables: [],
    requiredColumns: [],
    joins: [],
    filters: [],
    grouping: [],
    aggregations: [],
    sorting: [],
    limit: intent.limit,
    parameters: [],
    compiledDeterministically: false,
  };

  const primary = intent.entity
    ? tables.find((t) => t.name.toLowerCase() === intent.entity!.toLowerCase())
    : undefined;

  if (primary) {
    ir.targetTables.push(primary.name);
  }

  if (intent.relatedMetricTable && primary) {
    const related = tables.find((t) => t.name.toLowerCase() === intent.relatedMetricTable!.toLowerCase());
    if (related) {
      const childFk =
        related.foreignKeys?.find((f) => f.referencesTable.toLowerCase() === primary.name.toLowerCase()) ||
        inferredRelationships
          ?.filter((r) => r.fromTable.toLowerCase() === related.name.toLowerCase() && r.toTable.toLowerCase() === primary.name.toLowerCase())
          .map((r) => ({ column: r.fromColumn, referencesColumn: r.toColumn }))[0];
      const parentFk =
        primary.foreignKeys?.find((f) => f.referencesTable.toLowerCase() === related.name.toLowerCase()) ||
        inferredRelationships
          ?.filter((r) => r.fromTable.toLowerCase() === primary.name.toLowerCase() && r.toTable.toLowerCase() === related.name.toLowerCase())
          .map((r) => ({ column: r.fromColumn, referencesColumn: r.toColumn }))[0];

      if (childFk) {
        ir.targetTables.push(related.name);
        ir.joins.push({
          type: 'INNER',
          fromTable: primary.name,
          fromColumn: childFk.referencesColumn,
          toTable: related.name,
          toColumn: childFk.column,
        });
      } else if (parentFk) {
        ir.targetTables.push(related.name);
        ir.joins.push({
          type: 'INNER',
          fromTable: primary.name,
          fromColumn: parentFk.column,
          toTable: related.name,
          toColumn: parentFk.referencesColumn,
        });
      }
    }
  }

  // Resolve numeric filters against schema columns
  for (const nf of intent.numericFilters) {
    const owner =
      tables.find((t) => ir.targetTables.includes(t.name) && t.columns.some((c) => c.name === nf.column)) ||
      tables.find((t) => t.columns.some((c) => c.name === nf.column));
    ir.filters.push({
      table: owner?.name,
      column: nf.column,
      operator: nf.operator,
      value: nf.value,
    });
  }

  // Resolve text filters matched directly to schema columns
  if (intent.textFilters && intent.textFilters.length > 0) {
    for (const tf of intent.textFilters) {
      const owner =
        (primary && primary.columns.some((c) => c.name.toLowerCase() === tf.column.toLowerCase()) ? primary : undefined) ||
        tables.find((t) => ir.targetTables.includes(t.name) && t.columns.some((c) => c.name.toLowerCase() === tf.column.toLowerCase()));
      if (owner) {
        ir.filters.push({
          table: owner.name,
          column: tf.column,
          operator: tf.operator,
          value: tf.value,
        });
      }
    }
  }

  // Resolve date & nullability filters
  if (intent.dateFilters && intent.dateFilters.length > 0) {
    for (const df of intent.dateFilters) {
      const owner =
        (primary && primary.columns.some((c) => c.name.toLowerCase() === df.column.toLowerCase()) ? primary : undefined) ||
        tables.find((t) => ir.targetTables.includes(t.name) && t.columns.some((c) => c.name.toLowerCase() === df.column.toLowerCase()));
      if (owner) {
        ir.filters.push({
          table: owner.name,
          column: df.column,
          operator: df.operator,
          value: df.value,
        });
      }
    }
  }

  if (intent.nullFilters && intent.nullFilters.length > 0) {
    for (const nf of intent.nullFilters) {
      const owner =
        (primary && primary.columns.some((c) => c.name.toLowerCase() === nf.column.toLowerCase()) ? primary : undefined) ||
        tables.find((t) => ir.targetTables.includes(t.name) && t.columns.some((c) => c.name.toLowerCase() === nf.column.toLowerCase()));
      if (owner) {
        ir.filters.push({
          table: owner.name,
          column: nf.column,
          operator: nf.operator,
          value: null,
        });
      }
    }
  }

  // Resolve text filter values when a matching string column exists on the target table
  if (primary && intent.filterValues.length > 0) {
    const textCols = primary.columns.filter((c) =>
      /text|char|varchar|string/i.test(c.type)
    );
    const candidateCol =
      textCols.find((c) => /city|country|state|status|category|department|role|type|region/i.test(c.name)) ||
      textCols.find((c) => /name|title|email/i.test(c.name)) ||
      textCols[0];

    for (const val of intent.filterValues) {
      if (candidateCol) {
        ir.filters.push({
          table: primary.name,
          column: candidateCol.name,
          operator: '=',
          value: val,
        });
      }
    }
  }

  if (primary && intent.duplicateColumn) {
    const dupCol = primary.columns.find((c) => c.name.toLowerCase() === intent.duplicateColumn!.toLowerCase());
    if (dupCol) {
      ir.grouping.push({ table: primary.name, column: dupCol.name });
      ir.requiredColumns.push({ table: primary.name, column: dupCol.name });
      ir.aggregations.push({ fn: 'COUNT', column: '*', alias: 'duplicate_count' });
    }
  }

  if (primary && intent.groupBy) {
    const groupSingular = intent.groupBy.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
    const directGroupCol = primary.columns.find(
      (c) =>
        c.name.toLowerCase() === intent.groupBy!.toLowerCase() ||
        c.name.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '') === groupSingular
    );
    if (directGroupCol) {
      ir.grouping.push({ table: primary.name, column: directGroupCol.name });
      ir.requiredColumns.push({ table: primary.name, column: directGroupCol.name });
    } else if (intent.relatedMetricTable) {
      const parentTbl = tables.find((t) => t.name.toLowerCase() === intent.relatedMetricTable!.toLowerCase());
      const parentCol = parentTbl?.columns.find(
        (c) =>
          c.name.toLowerCase() === intent.groupBy!.toLowerCase() ||
          /^(name|title|department_name|category_name|label)$/i.test(c.name) ||
          c.name.toLowerCase().includes(groupSingular)
      );
      if (parentTbl && parentCol) {
        ir.grouping.push({ table: parentTbl.name, column: parentCol.name });
        ir.requiredColumns.push({ table: parentTbl.name, column: parentCol.name });
      }
    }
  }

  if (intent.aggregation && !intent.duplicateColumn) {
    const aggFn = intent.aggregation.toUpperCase() as 'COUNT' | 'SUM' | 'AVG' | 'MIN' | 'MAX';
    if (aggFn === 'COUNT') {
      ir.aggregations.push({ fn: 'COUNT', column: '*', alias: 'total_count' });
    } else if (primary || intent.relatedMetricTable) {
      const metricTable =
        tables.find((t) => t.name === intent.relatedMetricTable) || primary;
      const measures = metricTable?.columns.filter((c) =>
        /int|decimal|numeric|double|float|real|money|number/i.test(c.type) &&
        !/(?:^id$|_?id$)/i.test(c.name)
      ) || [];
      const requestedMetric = intent.metric?.toLowerCase();
      const isGenericFinancialMetric = Boolean(
        requestedMetric && /^(total|sum|average|avg|revenue|spending|spent|spend|sales|amount|price|salary)$/.test(requestedMetric)
      );
      const metricCol =
        measures.find((c) => c.name.toLowerCase() === requestedMetric) ||
        measures.find((c) => requestedMetric && c.name.toLowerCase().includes(requestedMetric)) ||
        (isGenericFinancialMetric || !requestedMetric
          ? measures.find((c) => /amount|total|price|revenue|sales|salary|score|cost/i.test(c.name)) || measures[0]
          : undefined);
      if (metricTable && metricCol) {
        ir.aggregations.push({
          fn: aggFn,
          column: `${metricTable.name}.${metricCol.name}`,
          alias: `${aggFn.toLowerCase()}_${metricCol.name}`,
        });
      }
    }
  }

  const explicitSort = /\b(?:order(?:ed)?|sort(?:ed)?)\s+by\s+([a-z_][a-z0-9_]*)\b/i.exec(naturalLanguage);
  const rankingSortMatch =
    !explicitSort && (intent.operation === 'ranking' || intent.order) && ir.grouping.length === 0
      ? /\bby\s+([a-z_][a-z0-9_]*)\b/i.exec(naturalLanguage)
      : null;
  const requestedSort = explicitSort?.[1];
  const sortColumn = requestedSort && primary
    ? findColumn(primary, [requestedSort])
    : undefined;
  const matchedRankingSortCol =
    rankingSortMatch?.[1] && primary ? findColumn(primary, [rankingSortMatch[1]]) : undefined;
  const sortAggregate = requestedSort
    ? ir.aggregations.find((agg) => agg.alias.toLowerCase() === requestedSort.toLowerCase())?.alias
    : undefined;
  const metricFallbackCol =
    intent.metric && primary && !requestedSort
      ? (primary.columns.find((c) => c.name.toLowerCase() === intent.metric!.toLowerCase()) ||
          primary.columns.find((c) => c.name.toLowerCase().includes(intent.metric!.toLowerCase())) ||
          primary.columns.find(
            (c) =>
              /^(revenue|spending|sales|salary)$/.test(intent.metric!) &&
              /^(amount|total|revenue|total_amount|salary|compensation|wage|pay|price|unit_price)$/i.test(c.name)
          ))?.name
      : undefined;
  const unresolvedSort = Boolean(requestedSort && !sortColumn && !sortAggregate);
  if (intent.order || requestedSort) {
    const sortTarget = requestedSort
      ? sortColumn || sortAggregate
      : ir.aggregations[0]?.alias ||
        matchedRankingSortCol ||
        metricFallbackCol ||
        ir.requiredColumns[0]?.column ||
        findColumn(primary || { name: '', type: 'table', columns: [] }, ['id', 'created_at']);
    if (sortTarget) {
      ir.sorting.push({
        expression: sortTarget,
        direction: (intent.order || 'asc').toUpperCase() as 'ASC' | 'DESC',
      });
    }
  }

  // Determine whether this IR is complete enough for deterministic SQL compilation
  const lower = naturalLanguage.toLowerCase();
  const hasComplexConcepts =
    /\b(last\s+\d+|this\s+month|this\s+year|yoy|mom|running|moving|percentile|median|cohort|subquery|cte|not\s+in|never|either|\bor\b|window|rank|lag|lead)\b/i.test(
      lower
    );

  const canDeterministic =
    !hasComplexConcepts &&
    !intent.clarificationPrompt &&
    !intent.unresolvedTable &&
    !unresolvedSort &&
    !(intent.hasUnparsedFilterCue && ir.filters.length === 0 && !intent.duplicateColumn) &&
    ['retrieve', 'aggregate', 'analyze_relationships'].includes(intent.kind) &&
    Boolean(primary) &&
    (intent.filterValues.length === 0 || ir.filters.length >= intent.filterValues.length) &&
    (intent.aggregation === undefined || ir.aggregations.length > 0) &&
    (!intent.groupBy || ir.grouping.length > 0) &&
    (!intent.duplicateColumn || ir.aggregations.some((a) => a.alias === 'duplicate_count'));

  ir.compiledDeterministically = canDeterministic;
  return ir;
}

export function validateQueryIR(ir: QueryIR, tables: SqlTableSchema[]): string[] {
  const issues: string[] = [];
  for (const tblName of ir.targetTables) {
    const tbl = tables.find((t) => t.name.toLowerCase() === tblName.toLowerCase());
    if (!tbl) {
      issues.push(`Target table "${tblName}" does not exist in schema.`);
    }
  }
  for (const colRef of ir.requiredColumns) {
    const tbl = tables.find((t) => t.name.toLowerCase() === colRef.table.toLowerCase());
    if (tbl && !tbl.columns.some((c) => c.name.toLowerCase() === colRef.column.toLowerCase())) {
      issues.push(`Column "${colRef.table}.${colRef.column}" does not exist in schema.`);
    }
  }
  for (const filter of ir.filters) {
    if (filter.table) {
      const tbl = tables.find((t) => t.name.toLowerCase() === filter.table!.toLowerCase());
      if (tbl && !tbl.columns.some((c) => c.name.toLowerCase() === filter.column.toLowerCase())) {
        issues.push(`Filter column "${filter.table}.${filter.column}" does not exist in schema.`);
      }
    }
  }
  return issues;
}

export function compileIrDeterministically(
  ir: QueryIR,
  engine: SqlEngineType,
  tables: SqlTableSchema[]
): string | null {
  if (!ir.compiledDeterministically || ir.targetTables.length === 0) return null;

  const q = (id: string) => quoteIdentifier(id, engine);
  const baseTable = ir.targetTables[0];
  const baseSchema = tables.find((t) => t.name === baseTable);

  // Build SELECT list
  const selectParts: string[] = [];
  if (ir.grouping.length > 0) {
    for (const g of ir.grouping) {
      selectParts.push(`${g.table ? `${q(g.table)}.` : ''}${q(g.column)}`);
    }
  } else if (ir.aggregations.length > 0 && ir.joins.length > 0 && baseSchema) {
    const pk = baseSchema.columns.find((c) => c.primaryKey)?.name;
    const disp = baseSchema.columns.find((c) => /^(name|title|email)$/i.test(c.name))?.name;
    if (pk) selectParts.push(`${q(baseTable)}.${q(pk)}`);
    if (disp && disp !== pk) selectParts.push(`${q(baseTable)}.${q(disp)}`);
  }

  for (const agg of ir.aggregations) {
    const expr =
      agg.column === '*'
        ? `${agg.fn}(*)`
        : agg.column.includes('.')
        ? `${agg.fn}(${agg.column.split('.').map(q).join('.')})`
        : `${agg.fn}(${q(agg.column)})`;
    selectParts.push(`${expr} AS ${q(agg.alias)}`);
  }

  if (selectParts.length === 0) {
    selectParts.push('*');
  }

  const parts: string[] = [];
  if (engine === 'mssql' && ir.limit && ir.sorting.length === 0) {
    parts.push(`SELECT TOP ${ir.limit} ${selectParts.join(', ')}`);
  } else {
    parts.push(`SELECT ${selectParts.join(', ')}`);
  }

  parts.push(`FROM ${q(baseTable)}`);

  for (const j of ir.joins) {
    parts.push(
      `${j.type} JOIN ${q(j.toTable)} ON ${q(j.toTable)}.${q(j.toColumn)} = ${q(j.fromTable)}.${q(j.fromColumn)}`
    );
  }

  if (ir.filters.length > 0) {
    const whereParts = ir.filters.map((f) => {
      const colExpr = ir.joins.length > 0 && f.table ? `${q(f.table)}.${q(f.column)}` : q(f.column);
      if (f.operator === 'IS NULL' || f.operator === 'IS NOT NULL') {
        return `${colExpr} ${f.operator}`;
      }
      const valExpr =
        typeof f.value === 'number'
          ? String(f.value)
          : typeof f.value === 'boolean'
          ? f.value ? 'TRUE' : 'FALSE'
          : quoteLiteral(String(f.value ?? ''));
      return `${colExpr} ${f.operator} ${valExpr}`;
    });
    parts.push(`WHERE ${whereParts.join(' AND ')}`);
  }

  if (ir.grouping.length > 0) {
    parts.push(`GROUP BY ${ir.grouping.map((g) => `${g.table ? `${q(g.table)}.` : ''}${q(g.column)}`).join(', ')}`);
    if (ir.aggregations.some((a) => a.alias === 'duplicate_count')) {
      parts.push('HAVING COUNT(*) > 1');
    }
  } else if (ir.aggregations.length > 0 && ir.joins.length > 0 && baseSchema) {
    const groupCols = selectParts.filter((s) => !/\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i.test(s));
    if (groupCols.length > 0) {
      parts.push(`GROUP BY ${groupCols.join(', ')}`);
    }
  }

  if (ir.sorting.length > 0) {
    parts.push(`ORDER BY ${ir.sorting.map((s) => `${q(s.expression)} ${s.direction}`).join(', ')}`);
  }

  if (ir.limit !== undefined) {
    if (engine === 'mssql') {
      if (ir.sorting.length > 0) {
        parts.push(`OFFSET 0 ROWS FETCH NEXT ${ir.limit} ROWS ONLY`);
      }
    } else {
      parts.push(`LIMIT ${ir.limit}`);
    }
  }

  return `${parts.join('\n')};`;
}

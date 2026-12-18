import type { QueryIntent, SqlQueryResult, SqlTableSchema } from '@geckoql/shared';
import { classifySqlStatement, detectMultipleStatements, maskSqlLiteralsAndComments } from '@geckoql/security';

export interface ParsedSqlStructure {
  validSyntax: boolean;
  syntaxIssues: string[];
  statementType: string;
  referencedTables: string[];
  isMultipleStatements: boolean;
}

export function cleanSqlFromModelOutput(raw: string): string {
  const withoutThink = (raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const normalized = withoutThink.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
  try {
    const parsed = JSON.parse(normalized);
    if (parsed && typeof parsed.sql === 'string') return parsed.sql.trim();
  } catch {}
  const fenced = /```(?:sql)?\s*([\s\S]*?)```/i.exec(withoutThink);
  if (fenced?.[1]) return fenced[1].trim();
  const cleanedPrefix = withoutThink.replace(/^sql:\s*/i, '').trim();
  // If prose wraps a SQL statement (e.g. "You can use: SELECT ...; This returns..."), extract the SQL statement itself.
  const firstLineToken = /^\s*(?:SELECT|WITH|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|RENAME|EXPLAIN|SHOW|PRAGMA|DESCRIBE)\b/i;
  if (!firstLineToken.test(cleanedPrefix)) {
    const embedded = /(?:^|\n)\s*((?:WITH|SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|RENAME|EXPLAIN|SHOW|PRAGMA)\b[\s\S]*?;)(?:\s|$)/i.exec(
      cleanedPrefix
    ) || /(?:^|\n)\s*((?:WITH|SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|RENAME|EXPLAIN|SHOW|PRAGMA)\b[\s\S]*)$/i.exec(
      cleanedPrefix
    );
    if (embedded?.[1]) {
      return embedded[1].trim();
    }
  }
  return cleanedPrefix;
}

export function parseSqlStructure(sql: string): ParsedSqlStructure {
  const syntaxIssues: string[] = [];
  const trimmed = (sql || '').trim();
  if (!trimmed) {
    return {
      validSyntax: false,
      syntaxIssues: ['SQL statement is empty.'],
      statementType: 'EMPTY',
      referencedTables: [],
      isMultipleStatements: false,
    };
  }

  // Check balanced single/double/backtick quotes & parentheses
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let parenDepth = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const next = trimmed[i + 1];
    if (ch === "'" && !inDouble && !inBacktick) {
      if (inSingle && next === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && !inBacktick) {
      if (inDouble && next === '"') {
        i++;
        continue;
      }
      inDouble = !inDouble;
    } else if (ch === '`' && !inSingle && !inDouble) {
      inBacktick = !inBacktick;
    } else if (!inSingle && !inDouble && !inBacktick) {
      if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth--;
      if (parenDepth < 0) {
        syntaxIssues.push('Unmatched closing parenthesis ")".');
        break;
      }
    }
  }

  if (inSingle) syntaxIssues.push('Unclosed single-quoted string literal.');
  if (inDouble) syntaxIssues.push('Unclosed double-quoted identifier.');
  if (inBacktick) syntaxIssues.push('Unclosed backtick identifier.');
  if (parenDepth > 0) syntaxIssues.push('Unclosed opening parenthesis "(".');

  const statementEnd = trimmed.replace(/;\s*$/, '').trim();
  if (/[<>=!+*/%|&^~-]\s*$/.test(statementEnd) ||
      /\b(?:AND|OR|IS|LIKE|BETWEEN|IN|NOT|WHEN|THEN|AS|FROM|JOIN|WHERE|HAVING|ON|LIMIT|OFFSET|GROUP\s+BY|ORDER\s+BY)\s*$/i.test(statementEnd)) {
    syntaxIssues.push('SQL statement ends with an incomplete expression or clause.');
  }

  const isMultipleStatements = detectMultipleStatements(trimmed);
  if (isMultipleStatements) {
    syntaxIssues.push('Multiple SQL statements detected; only single statements are permitted.');
  }

  const statementType = classifySqlStatement(trimmed);
  const masked = maskSqlLiteralsAndComments(trimmed);

  // Extract referenced table identifiers from FROM / JOIN / INTO / UPDATE / ALTER / DROP / TRUNCATE
  const tablePatterns = [
    /\bFROM\s+([`"[]?[A-Za-z0-9_.]+[`"\]]?)/gi,
    /\bJOIN\s+([`"[]?[A-Za-z0-9_.]+[`"\]]?)/gi,
    /\bINTO\s+([`"[]?[A-Za-z0-9_.]+[`"\]]?)/gi,
    /\bUPDATE\s+(?:OR\s+\w+\s+)?([`"[]?[A-Za-z0-9_.]+[`"\]]?)/gi,
    /\bALTER\s+TABLE\s+([`"[]?[A-Za-z0-9_.]+[`"\]]?)/gi,
    /\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([`"[]?[A-Za-z0-9_.]+[`"\]]?)/gi,
    /\bTRUNCATE\s+(?:TABLE\s+)?([`"[]?[A-Za-z0-9_.]+[`"\]]?)/gi,
  ];

  // Collect CTE names so they aren't flagged as nonexistent tables
  const cteNames = new Set<string>();
  for (const m of trimmed.matchAll(/\b(?:WITH\s+(?:RECURSIVE\s+)?|,\s*)([A-Za-z_][A-Za-z0-9_]*)\s+AS\s*\(/gi)) {
    cteNames.add(m[1].toLowerCase());
  }

  const referencedTables = new Set<string>();
  for (const pat of tablePatterns) {
    // Run against original text using same index positions where masked wasn't stripped inside quotes
    for (const m of trimmed.matchAll(pat)) {
      const idx = m.index ?? 0;
      // Ignore matches inside string literals/comments where masked replaced the keyword with spaces
      if (masked.slice(idx, idx + 4).trim() === '') continue;
      let rawName = m[1].replace(/^[`"[]|[`"\]]$/g, '');
      if (rawName.includes('.')) rawName = rawName.split('.').pop() || rawName;
      rawName = rawName.replace(/^[`"[]|[`"\]]$/g, '');
      if (!rawName || rawName === '(' || cteNames.has(rawName.toLowerCase())) continue;
      if (/^(SELECT|WHERE|VALUES|SET|DUAL|sqlite_master|information_schema|pg_catalog|pg_database)$/i.test(rawName)) {
        continue;
      }
      referencedTables.add(rawName);
    }
  }

  return {
    validSyntax: syntaxIssues.length === 0,
    syntaxIssues,
    statementType,
    referencedTables: Array.from(referencedTables),
    isMultipleStatements,
  };
}

export function validateSqlAgainstSchema(
  sql: string,
  tables: SqlTableSchema[],
  intent?: QueryIntent
): string[] {
  const issues: string[] = [];
  const parsed = parseSqlStructure(sql);
  issues.push(...parsed.syntaxIssues);

  const isCreation =
    /^\s*CREATE\b/i.test(sql) || intent?.kind === 'create_object';

  if (!isCreation && tables.length > 0) {
    const schemaTableMap = new Map(tables.map((t) => [t.name.toLowerCase(), t]));
    for (const tblRef of parsed.referencedTables) {
      if (!schemaTableMap.has(tblRef.toLowerCase())) {
        issues.push(`Table "${tblRef}" does not exist in the connected database schema.`);
      }
    }

    // Validate qualified table.column references (excluding aliases)
    const aliasMap = new Map<string, SqlTableSchema>();
    for (const m of sql.matchAll(
      /\b(?:FROM|JOIN)\s+[`"[]?([A-Za-z0-9_]+)[`"\]]?(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?/gi
    )) {
      const tbl = schemaTableMap.get(m[1].toLowerCase());
      if (tbl) {
        aliasMap.set(tbl.name.toLowerCase(), tbl);
        if (m[2] && !/^(WHERE|ON|GROUP|ORDER|LIMIT|HAVING|INNER|LEFT|RIGHT|CROSS|JOIN|SET)$/i.test(m[2])) {
          aliasMap.set(m[2].toLowerCase(), tbl);
        }
      }
    }

    for (const m of sql.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
      const qualifier = m[1].toLowerCase();
      const colName = m[2];
      const tbl = aliasMap.get(qualifier) || schemaTableMap.get(qualifier);
      if (tbl && !tbl.columns.some((c) => c.name.toLowerCase() === colName.toLowerCase())) {
        issues.push(`Column "${colName}" does not exist on table "${tbl.name}".`);
      }
    }

    // Validate unqualified column identifiers across referenced schema tables
    const masked = maskSqlLiteralsAndComments(sql);
    const selectCount = (masked.match(/\bSELECT\b/gi) || []).length;
    const sqlReservedOrFnKeywords = new Set([
      'and', 'or', 'not', 'is', 'null', 'true', 'false', 'in', 'like', 'ilike', 'between', 'exists',
      'case', 'when', 'then', 'else', 'end', 'as', 'asc', 'desc', 'nulls', 'first', 'last', 'rows',
      'only', 'limit', 'offset', 'group', 'order', 'by', 'having', 'where', 'from', 'select', 'distinct',
      'current_date', 'current_time', 'current_timestamp', 'localtime', 'localtimestamp', 'curdate', 'now',
      'interval', 'year', 'month', 'day', 'hour', 'minute', 'second', 'week', 'quarter', 'date', 'time', 'datetime',
      'timestamp', 'integer', 'int', 'bigint', 'smallint', 'tinyint', 'mediumint', 'text', 'varchar', 'nvarchar',
      'nchar', 'real', 'float', 'double', 'precision', 'numeric', 'decimal', 'boolean', 'bool', 'char', 'json',
      'jsonb', 'signed', 'unsigned', 'escape', 'collate', 'nocase', 'binary', 'utf8mb4', 'over', 'partition',
      'filter', 'cast', 'extract', 'epoch', 'timezone', 'zone', 'preceding', 'following', 'unbounded', 'current',
      'row', 'ties', 'others', 'respect', 'ignore', 'within', 'glob', 'regexp', 'match', 'similar', 'to',
      'leading', 'trailing', 'both', 'values', 'set', 'default', 'into', 'replace', 'inner', 'left', 'right',
      'full', 'outer', 'cross', 'join', 'on', 'using', 'union', 'all', 'any', 'some',
    ]);

    if (parsed.statementType === 'SELECT' && selectCount === 1 && parsed.referencedTables.length >= 1) {
      const refSchemas = parsed.referencedTables
        .map((n) => schemaTableMap.get(n.toLowerCase()))
        .filter((t): t is SqlTableSchema => Boolean(t));
      if (refSchemas.length === parsed.referencedTables.length) {
        const validCols = new Set(refSchemas.flatMap((t) => t.columns.map((c) => c.name.toLowerCase())));
        const refNames = new Set(refSchemas.map((t) => t.name.toLowerCase()));
        const selectAliases = new Set<string>();
        const headSelect = /^\s*SELECT\b([\s\S]*?)\bFROM\b/i.exec(masked)?.[1] || '';
        for (const am of headSelect.matchAll(/\bAS\s+[`"[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?/gi)) {
          selectAliases.add(am[1].toLowerCase());
        }

        const clauseMatches = [
          /\bON\b([\s\S]*?)(?=\b(?:INNER|LEFT|RIGHT|FULL|CROSS|JOIN|WHERE|GROUP\s+BY|HAVING|ORDER\s+BY|LIMIT|OFFSET)\b|;|$)/i.exec(masked),
          /\bWHERE\b([\s\S]*?)(?=\b(?:GROUP\s+BY|HAVING|ORDER\s+BY|LIMIT|OFFSET)\b|;|$)/i.exec(masked),
          /\bGROUP\s+BY\b([\s\S]*?)(?=\b(?:HAVING|ORDER\s+BY|LIMIT|OFFSET)\b|;|$)/i.exec(masked),
          /\bHAVING\b([\s\S]*?)(?=\b(?:ORDER\s+BY|LIMIT|OFFSET)\b|;|$)/i.exec(masked),
          /\bORDER\s+BY\b([\s\S]*?)(?=\b(?:LIMIT|OFFSET)\b|;|$)/i.exec(masked),
        ];

        const projection = headSelect.replace(/\bAS\s+[`"[]?[A-Za-z_][A-Za-z0-9_]*[`"\]]?/gi, ' ');
        const targetLabel =
          refSchemas.length === 1 ? `table "${refSchemas[0].name}"` : `tables [${refSchemas.map((t) => t.name).join(', ')}]`;
        for (const clause of [projection, ...clauseMatches.map((cm) => cm?.[1] || '')]) {
          if (!clause) continue;
          const body = clause
            .replace(/\b[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*/g, ' ')
            .replace(/[`"[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?\s*\(/g, ' ');
          for (const tm of body.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
            const word = tm[1];
            const low = word.toLowerCase();
            if (
              sqlReservedOrFnKeywords.has(low) ||
              validCols.has(low) ||
              selectAliases.has(low) ||
              refNames.has(low) ||
              aliasMap.has(low)
            ) {
              continue;
            }
            issues.push(`Column "${word}" does not exist on ${targetLabel}.`);
          }
        }
      }
    } else if (
      (parsed.statementType === 'UPDATE' || parsed.statementType === 'DELETE') &&
      parsed.referencedTables.length === 1
    ) {
      const singleTbl = schemaTableMap.get(parsed.referencedTables[0].toLowerCase());
      if (singleTbl) {
        const validCols = new Set(singleTbl.columns.map((c) => c.name.toLowerCase()));
        const setClause = /\bSET\b([\s\S]*?)(?=\bWHERE\b|;|$)/i.exec(masked)?.[1] || '';
        const whereClause = /\bWHERE\b([\s\S]*?)(?=;|$)/i.exec(masked)?.[1] || '';
        for (const assignMatch of setClause.matchAll(/(?:^|,)\s*[`"[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?\s*=/g)) {
          if (!validCols.has(assignMatch[1].toLowerCase())) {
            issues.push(`Column "${assignMatch[1]}" does not exist on table "${singleTbl.name}".`);
          }
        }
        const whereBody = whereClause
          .replace(/\b[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*/g, ' ')
          .replace(/[`"[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?\s*\(/g, ' ');
        for (const tm of whereBody.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
          const word = tm[1];
          const low = word.toLowerCase();
          if (sqlReservedOrFnKeywords.has(low) || validCols.has(low) || low === singleTbl.name.toLowerCase()) continue;
          issues.push(`Column "${word}" does not exist on table "${singleTbl.name}".`);
        }
      }
    } else if (parsed.statementType === 'INSERT' && parsed.referencedTables.length === 1) {
      const singleTbl = schemaTableMap.get(parsed.referencedTables[0].toLowerCase());
      const colListMatch = /\bINTO\s+[`"[]?[A-Za-z0-9_.]+[`"\]]?\s*\(([^)]+)\)/i.exec(masked);
      if (singleTbl && colListMatch?.[1]) {
        const validCols = new Set(singleTbl.columns.map((c) => c.name.toLowerCase()));
        for (const colRaw of colListMatch[1].split(',')) {
          const col = colRaw.trim().replace(/^[`"[]|[`"\]]$/g, '');
          if (col && !validCols.has(col.toLowerCase())) {
            issues.push(`Column "${col}" does not exist on table "${singleTbl.name}".`);
          }
        }
      }
    }
  }

  return issues;
}

export function validateQuerySemantics(intent: QueryIntent, sql: string): string[] {
  const issues: string[] = [];
  const normalized = sql.toLowerCase();

  if (intent.operation === 'insert') {
    if (!/^\s*(?:INSERT|REPLACE)\b/i.test(sql)) issues.push('Generate an INSERT statement.');
    if (intent.entity) {
      const escaped = intent.entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp(`\\bINTO\\s+(?:["\\[\\x60])?${escaped}\\b`, 'i').test(sql)) {
        issues.push(`Insert into the ${intent.entity} table.`);
      }
    }
    return issues;
  }
  if (intent.operation === 'update') {
    if (!/^\s*UPDATE\b/i.test(sql) || !/\bSET\b/i.test(sql)) issues.push('Generate a valid UPDATE ... SET statement.');
    if (intent.entity) {
      const escaped = intent.entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp(`\\bUPDATE\\s+(?:OR\\s+\\w+\\s+)?(?:["\\[\\x60])?${escaped}\\b`, 'i').test(sql)) {
        issues.push(`Update the ${intent.entity} table.`);
      }
    }
    return issues;
  }
  if (intent.operation === 'delete') {
    if (!/^\s*DELETE\b/i.test(sql)) issues.push('Generate a DELETE statement.');
    if (intent.entity) {
      const escaped = intent.entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp(`\\bDELETE\\s+(?:FROM\\s+)?(?:["\\[\\x60])?${escaped}\\b`, 'i').test(sql)) {
        issues.push(`Delete from the ${intent.entity} table.`);
      }
    }
    return issues;
  }
  if (intent.operation === 'explain') {
    return issues;
  }
  if (intent.operation === 'ddl') {
    if (!/^\s*(?:CREATE|ALTER|DROP|RENAME|TRUNCATE)\b/i.test(sql)) {
      issues.push('Generate a valid DDL statement (CREATE, ALTER, RENAME, DROP, or TRUNCATE).');
    }
    return issues;
  }

  if (intent.entity) {
    const escaped = intent.entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`\\b(?:from|join)\\s+(?:["\\[\\x60])?${escaped}\\b`, 'i').test(sql)) {
      issues.push(`Use the ${intent.entity} table.`);
    }
  }
  for (const tf of intent.textFilters || []) {
    if (!normalized.includes(tf.value.toLowerCase()) || !normalized.includes(tf.column.toLowerCase()) || !/\bwhere\b/i.test(sql)) {
      issues.push(`Filter ${tf.column} ${tf.operator} '${tf.value}'.`);
    }
  }
  for (const value of intent.filterValues) {
    if (!normalized.includes(value.toLowerCase()) || !/\bwhere\b/i.test(sql)) {
      issues.push(`Include the requested filter value "${value}" in a WHERE condition.`);
    }
  }
  for (const filter of intent.numericFilters) {
    const escaped = filter.column.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const op =
      filter.operator === '='
        ? '(?:=|==)'
        : filter.operator === '!='
        ? '(?:!=|<>)'
        : filter.operator;
    const pattern = new RegExp(`\\b${escaped}(?:["\\]\\x60])?\\s*${op}\\s*${filter.value}\\b`, 'i');
    if (!/\bwhere\b/i.test(sql) || !pattern.test(sql)) {
      issues.push(`Filter ${filter.column} ${filter.operator} ${filter.value}.`);
    }
  }
  for (const df of intent.dateFilters || []) {
    if (!/\bwhere\b/i.test(sql) || !normalized.includes(df.column.toLowerCase())) {
      issues.push(`Filter date column ${df.column} ${df.operator} '${df.value}'.`);
    }
  }
  for (const nf of intent.nullFilters || []) {
    if (!/\bwhere\b/i.test(sql) || !normalized.includes(nf.column.toLowerCase()) || !normalized.includes(nf.operator.toLowerCase())) {
      issues.push(`Check ${nf.column} ${nf.operator}.`);
    }
  }
  if (intent.duplicateColumn && (!/\bgroup\s+by\b/i.test(sql) || !/\bhaving\b/i.test(sql) || !normalized.includes(intent.duplicateColumn.toLowerCase()))) {
    issues.push(`Group by ${intent.duplicateColumn} with HAVING COUNT(*) > 1 to detect duplicates.`);
  }
  if (intent.limit && !new RegExp(`(?:\\blimit\\s+${intent.limit}\\b|\\btop\\s+${intent.limit}\\b|\\bfetch\\s+next\\s+${intent.limit}\\b)`, 'i').test(sql)) {
    issues.push(`Limit the result to ${intent.limit} rows.`);
  }
  if (intent.operation === 'count' && !/\bcount\s*\(/i.test(sql)) {
    issues.push('Count the requested records.');
  }
  if (intent.aggregation === 'count' && intent.groupBy && !/\bselect\b[\s\S]*?\bcount\s*\([\s\S]*?\bfrom\b/i.test(sql)) {
    issues.push('Return the grouped count as a result column.');
  }
  if ((intent.aggregation === 'avg' || /^(average|avg)$/.test(intent.metric || '')) && !/\bavg\s*\(/i.test(sql)) {
    issues.push('Use AVG for the requested average.');
  }
  if (/^(total|sum|spending|revenue|sales|amount)$/.test(intent.metric || '') && intent.operation === 'aggregate' && !/\bsum\s*\(/i.test(sql)) {
    issues.push('Sum the requested metric.');
  }
  if ((intent.operation === 'ranking' || intent.order) && !/\border\s+by\b/i.test(sql)) {
    issues.push('Sort the results as requested.');
  }
  if (intent.order && /\border\s+by\b/i.test(sql) && !new RegExp(`\\border\\s+by[\\s\\S]*?\\b${intent.order}\\b`, 'i').test(sql)) {
    issues.push(`Sort ${intent.order === 'desc' ? 'descending' : 'ascending'} as requested.`);
  }
  if (intent.groupBy && ['ranking', 'aggregate', 'count'].includes(intent.operation) && !/\bgroup\s+by\b/i.test(sql)) {
    issues.push('Group the results as requested.');
  }
  if (intent.entity && intent.groupBy && /\bgroup\s+by\b/i.test(sql)) {
    const grouped = /\bgroup\s+by\s+([\s\S]*?)(?=\b(?:having|order\s+by|limit|offset)\b|;|$)/i.exec(sql)?.[1]?.trim();
    if (grouped?.toLowerCase() === intent.entity.toLowerCase()) {
      issues.push(`Group by a column of ${intent.entity}, not the table name.`);
    }
  }
  if (intent.tieAware && /\blimit\s+1\b/i.test(sql)) {
    issues.push('Preserve all tied top results; do not use LIMIT 1.');
  }
  if (intent.relatedMetricTable && intent.entity && intent.displayField) {
    if (!normalized.includes(intent.relatedMetricTable.toLowerCase()) || !/\bjoin\b/i.test(sql)) {
      issues.push(`Join ${intent.relatedMetricTable} to ${intent.entity} using ${intent.relationship}.`);
    }
    if (!normalized.includes(intent.displayField.toLowerCase())) {
      issues.push(`Return the human-readable ${intent.entity}.${intent.displayField} field.`);
    }
  }
  return issues;
}

export function validateQueryResult(intent: QueryIntent, result: SqlQueryResult): string[] {
  if (!result.success) return [];
  if (['insert', 'update', 'delete', 'ddl'].includes(intent.operation)) return [];
  const issues: string[] = [];
  const columns = result.columns.map((c) => c.toLowerCase());
  if (intent.limit !== undefined && result.rowCount > intent.limit) {
    issues.push(`The result exceeds the requested ${intent.limit} rows.`);
  }
  if (intent.groupBy && intent.displayField && intent.groupBy.toLowerCase() === intent.displayField.toLowerCase() && !columns.some((c) => c === intent.displayField!.toLowerCase())) {
    issues.push(`The result omits the requested ${intent.displayField} grouping field.`);
  }
  for (const filter of intent.numericFilters) {
    const col = result.columns.find((name) => name.toLowerCase() === filter.column.toLowerCase());
    if (!col) continue;
    const invalid = result.rows.some((row) => {
      const value = Number(row[col]);
      if (!Number.isFinite(value)) return true;
      if (filter.operator === '>') return value <= filter.value;
      if (filter.operator === '>=') return value < filter.value;
      if (filter.operator === '<') return value >= filter.value;
      if (filter.operator === '<=') return value > filter.value;
      if (filter.operator === '!=') return value === filter.value;
      return value !== filter.value;
    });
    if (invalid) issues.push(`Returned rows violate ${filter.column} ${filter.operator} ${filter.value}.`);
  }
  return issues;
}

export function preserveTiedLeaders(intent: QueryIntent, sql: string): string | null {
  if (!intent.tieAware || !/\border\s+by\b/i.test(sql)) return null;
  const match = /\s+LIMIT\s+1\s*(?:OFFSET\s+0\s*)?;?\s*$/i.exec(sql);
  if (!match) return null;
  return `${sql.slice(0, match.index).trim()};`;
}

export function repairGroupedCountSource(
  intent: QueryIntent,
  sql: string,
  tables: SqlTableSchema[]
): string | null {
  if (intent.aggregation !== 'count' || !intent.entity || !intent.displayField || /\b(with|join|union|intersect|except|sum|avg)\b/i.test(sql)) {
    return null;
  }
  const source = /\bFROM\s+([a-z][a-z0-9_]*)\b/i.exec(sql);
  if (!source || source[1].toLowerCase() === intent.entity.toLowerCase()) return null;
  const target = tables.find((t) => t.name.toLowerCase() === intent.entity!.toLowerCase());
  const wrong = tables.find((t) => t.name.toLowerCase() === source[1].toLowerCase());
  if (
    !target?.columns.some((c) => c.name.toLowerCase() === intent.displayField!.toLowerCase()) ||
    wrong?.columns.some((c) => c.name.toLowerCase() === intent.displayField!.toLowerCase())
  ) {
    return null;
  }
  if (!/\bcount\s*\(\s*\*\s*\)/i.test(sql) || !/\bgroup\s+by\b/i.test(sql)) return null;
  return `${sql.slice(0, source.index)}${source[0].replace(source[1], target.name)}${sql.slice(source.index + source[0].length)}`;
}

export function repairMisorderedWhere(sql: string): string | null {
  if (/\b(with|union|intersect|except)\b/i.test(sql)) return null;
  const where = /\bWHERE\s+([^;]+);?\s*$/i.exec(sql);
  if (!where || (sql.match(/\bWHERE\b/gi) || []).length !== 1) return null;
  const prefix = sql.slice(0, where.index);
  const clause = /\b(?:GROUP\s+BY|ORDER\s+BY|LIMIT)\b/i.exec(prefix);
  if (!clause || !/\bFROM\b/i.test(prefix.slice(0, clause.index))) return null;
  return `${prefix.slice(0, clause.index).trim()} WHERE ${where[1].trim()} ${prefix.slice(clause.index).trim().replace(/;?\s*$/, ';')}`;
}

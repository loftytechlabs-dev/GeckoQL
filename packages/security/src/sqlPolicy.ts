import type { SecurityVerdict, SqlEngineType, SqlStatementCategory } from '@geckoql/shared';

/**
 * Masks string literals, quoted identifiers, and SQL comments with equal-length spaces
 * so SQL keywords inside user data cannot spoof policy decisions.
 */
export function maskSqlLiteralsAndComments(sql: string): string {
  return (sql || '').replace(
    /'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[(?:[^\]]|\]\])*\]|--[^\n]*|\/\*[\s\S]*?\*\//g,
    (part) => ' '.repeat(part.length)
  );
}

/**
 * Splits SQL text into top-level statements while preserving quoted strings and comments.
 */
export function splitSqlStatements(sql: string): string[] {
  const masked = maskSqlLiteralsAndComments(sql);
  const statements: string[] = [];
  let start = 0;

  for (let i = 0; i < masked.length; i++) {
    if (masked[i] === ';') {
      const slice = sql.slice(start, i).trim();
      if (slice) statements.push(slice);
      start = i + 1;
    }
  }
  const tail = sql.slice(start).trim();
  if (tail) statements.push(tail);
  return statements;
}

export function detectMultipleStatements(sql: string): boolean {
  return splitSqlStatements(sql).length > 1;
}

export function classifySqlStatement(sql: string): SqlStatementCategory {
  const masked = maskSqlLiteralsAndComments(sql).trim();
  if (!masked) return 'OTHER';

  if (/^EXPLAIN\b/i.test(masked)) return 'EXPLAIN';
  if (/^WITH\b/i.test(masked)) {
    if (/\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE)\b/i.test(masked)) {
      if (/\bDELETE\b/i.test(masked)) return 'DELETE';
      if (/\bUPDATE\b/i.test(masked)) return 'UPDATE';
      if (/\bINSERT\b/i.test(masked)) return 'INSERT';
      return 'DDL';
    }
    return 'CTE';
  }
  if (/^(SELECT|VALUES)\b/i.test(masked)) return 'SELECT';
  if (/^(SHOW|DESCRIBE|DESC|PRAGMA)\b/i.test(masked)) {
    if (/^PRAGMA\b[\s\S]*=/.test(masked)) return 'DDL';
    return 'SHOW';
  }
  if (/^(INSERT|REPLACE)\b/i.test(masked)) return 'INSERT';
  if (/^UPDATE\b/i.test(masked)) return 'UPDATE';
  if (/^DELETE\b/i.test(masked)) return 'DELETE';
  if (/^(CREATE|ALTER|DROP|TRUNCATE|RENAME|COMMENT|VACUUM|REINDEX|ATTACH|DETACH)\b/i.test(masked)) {
    return 'DDL';
  }
  if (/^(BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(masked)) {
    return 'TRANSACTION';
  }
  return 'OTHER';
}

export function validateReadOnlySql(sql: string): string | null {
  if (!sql || !sql.trim()) return 'SQL query is empty.';
  const masked = maskSqlLiteralsAndComments(sql);
  const statement = masked.trim();

  if (detectMultipleStatements(sql)) {
    return 'Only one SQL statement can run at a time.';
  }

  const category = classifySqlStatement(sql);
  if (category !== 'SELECT' && category !== 'CTE' && category !== 'EXPLAIN' && category !== 'SHOW') {
    return `Read-only mode blocks ${category} statements. Enable write access on this connection to run mutating SQL.`;
  }

  if (
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|MERGE|GRANT|REVOKE|ATTACH|DETACH|VACUUM|CALL|EXEC|EXECUTE|COPY|INTO)\b/i.test(
      statement
    )
  ) {
    // Allow EXPLAIN SELECT ... or SELECT ... INTO? Wait: SELECT INTO creates a table!
    if (/^EXPLAIN\b/i.test(statement) && !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|MERGE)\b/i.test(statement)) {
      return null;
    }
    return 'This query contains write or administrative keywords and is blocked in read-only mode.';
  }

  return null;
}

/**
 * Generates a read-only preview SELECT query for single-table UPDATE or DELETE statements
 * so users can inspect potentially affected rows before confirming execution.
 */
export function buildAffectedRowsPreviewSql(sql: string, engine: SqlEngineType, limit = 25): string | undefined {
  const masked = maskSqlLiteralsAndComments(sql);
  if (detectMultipleStatements(sql)) return undefined;

  const trimmed = sql.trim().replace(/;\s*$/, '');
  const quote = (id: string) => {
    const clean = id.replace(/^[`"[]|[`"\]]$/g, '');
    if (engine === 'mysql' || engine === 'mariadb') return `\`${clean}\``;
    if (engine === 'mssql') return `[${clean}]`;
    return `"${clean}"`;
  };

  // DELETE FROM table [WHERE ...]
  const delMatch = /^\s*DELETE\s+FROM\s+([`"[]?[A-Za-z0-9_.]+[`"\]]?)(?:\s+(?:AS\s+)?[A-Za-z0-9_]+)?(?:\s+WHERE\s+([\s\S]+?))?(?:\s+RETURNING\b[\s\S]*)?$/i.exec(
    trimmed
  );
  if (delMatch) {
    const table = delMatch[1];
    const whereClause = delMatch[2]?.trim();
    const limitSuffix = engine === 'mssql' ? '' : ` LIMIT ${limit}`;
    const topPrefix = engine === 'mssql' ? `TOP ${limit} ` : '';
    return `SELECT ${topPrefix}* FROM ${table.includes('.') ? table : quote(table)}${whereClause ? ` WHERE ${whereClause}` : ''}${limitSuffix};`;
  }

  // UPDATE table SET ... [WHERE ...]
  const updMatch = /^\s*UPDATE\s+(?:OR\s+\w+\s+)?([`"[]?[A-Za-z0-9_.]+[`"\]]?)(?:\s+(?:AS\s+)?[A-Za-z0-9_]+)?\s+SET\s+[\s\S]+?(?:\s+WHERE\s+([\s\S]+?))?(?:\s+RETURNING\b[\s\S]*)?$/i.exec(
    trimmed
  );
  if (updMatch && !/\bFROM\b/i.test(masked.slice(masked.toUpperCase().indexOf('SET')))) {
    const table = updMatch[1];
    const whereClause = updMatch[2]?.trim();
    const limitSuffix = engine === 'mssql' ? '' : ` LIMIT ${limit}`;
    const topPrefix = engine === 'mssql' ? `TOP ${limit} ` : '';
    return `SELECT ${topPrefix}* FROM ${table.includes('.') ? table : quote(table)}${whereClause ? ` WHERE ${whereClause}` : ''}${limitSuffix};`;
  }

  return undefined;
}

export function evaluateSqlSecurity(
  sql: string,
  engine: SqlEngineType,
  options: { readOnly: boolean; allowMultiStatement?: boolean }
): SecurityVerdict {
  const trimmed = (sql || '').trim();
  if (!trimmed) {
    return {
      allowed: false,
      requiresConfirmation: false,
      readOnlyModeBlocked: false,
      statementCategory: 'OTHER',
      isMultiStatement: false,
      destructiveKeywords: [],
      missingWhereClause: false,
      warnings: ['SQL statement is empty.'],
      reason: 'SQL statement cannot be empty.',
    };
  }

  const masked = maskSqlLiteralsAndComments(trimmed);
  const isMultiStatement = detectMultipleStatements(trimmed);
  const category = classifySqlStatement(trimmed);
  const warnings: string[] = [];

  if (isMultiStatement && !options.allowMultiStatement) {
    return {
      allowed: false,
      requiresConfirmation: false,
      readOnlyModeBlocked: false,
      statementCategory: category,
      isMultiStatement: true,
      destructiveKeywords: [],
      missingWhereClause: false,
      warnings: ['Multiple SQL statements detected in a single execution payload.'],
      reason: 'Multiple SQL statements are blocked by policy. Execute one statement at a time.',
    };
  }

  const destructiveKeywords: SecurityVerdict['destructiveKeywords'] = [];
  for (const kw of ['DROP', 'DELETE', 'TRUNCATE', 'ALTER', 'UPDATE'] as const) {
    if (new RegExp(`\\b${kw}\\b`, 'i').test(masked)) {
      destructiveKeywords.push(kw);
    }
  }

  const isWriteCategory = ['INSERT', 'UPDATE', 'DELETE', 'DDL'].includes(category);
  if (options.readOnly) {
    const readOnlyErr = validateReadOnlySql(trimmed);
    if (readOnlyErr || isWriteCategory) {
      return {
        allowed: false,
        requiresConfirmation: false,
        readOnlyModeBlocked: true,
        statementCategory: category,
        isMultiStatement,
        destructiveKeywords,
        missingWhereClause: false,
        warnings: [readOnlyErr || 'Connection is in read-only mode.'],
        reason: readOnlyErr || 'Read-only mode is active on this connection.',
      };
    }
  }

  let missingWhereClause = false;
  if ((category === 'UPDATE' || category === 'DELETE') && !/\bWHERE\b/i.test(masked)) {
    missingWhereClause = true;
    warnings.push(`${category} statement does not include a WHERE clause and will affect every row in the target table.`);
  }

  const requiresConfirmation =
    category === 'DELETE' ||
    category === 'DDL' ||
    (category === 'UPDATE' && missingWhereClause) ||
    destructiveKeywords.includes('DROP') ||
    destructiveKeywords.includes('TRUNCATE') ||
    destructiveKeywords.includes('DELETE');

  const previewAffectedSql =
    category === 'UPDATE' || category === 'DELETE'
      ? buildAffectedRowsPreviewSql(trimmed, engine)
      : undefined;

  return {
    allowed: true,
    requiresConfirmation,
    readOnlyModeBlocked: false,
    statementCategory: category,
    isMultiStatement,
    destructiveKeywords,
    missingWhereClause,
    warnings,
    previewAffectedSql,
  };
}

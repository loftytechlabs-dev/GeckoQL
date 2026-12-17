import type { SqlEngineType } from '@geckoql/shared';

export interface DialectProfile {
  engine: SqlEngineType;
  identifierQuote: '"' | '`' | '[';
  limitStyle: 'limit' | 'top_fetch';
  dateCurrentFn: string;
  dateTruncFn: string;
  stringConcat: string;
  upsertSyntax: string;
  jsonExtract: string;
  transactionNotes: string;
  promptRules: string;
}

export function getDialectProfile(engine: SqlEngineType): DialectProfile {
  switch (engine) {
    case 'postgres':
      return {
        engine,
        identifierQuote: '"',
        limitStyle: 'limit',
        dateCurrentFn: 'CURRENT_DATE',
        dateTruncFn: "DATE_TRUNC('month', col)",
        stringConcat: 'a || b',
        upsertSyntax: 'INSERT INTO t (...) VALUES (...) ON CONFLICT (pk) DO UPDATE SET ...',
        jsonExtract: "col->>'key'",
        transactionNotes: 'DDL statements are transactional; aborted statements require ROLLBACK.',
        promptRules:
          'PostgreSQL rules: double-quote mixed-case identifiers; use DATE_TRUNC/EXTRACT for dates; ILIKE for case-insensitive matching; ON CONFLICT for upserts; LIMIT N for row limits; NEVER invent pg_class.schema_name.',
      };
    case 'mysql':
    case 'mariadb':
      return {
        engine,
        identifierQuote: '`',
        limitStyle: 'limit',
        dateCurrentFn: 'CURDATE()',
        dateTruncFn: "DATE_FORMAT(col, '%Y-%m-01')",
        stringConcat: 'CONCAT(a, b)',
        upsertSyntax: 'INSERT INTO t (...) VALUES (...) ON DUPLICATE KEY UPDATE ...',
        jsonExtract: "JSON_UNQUOTE(JSON_EXTRACT(col, '$.key'))",
        transactionNotes: 'DDL statements cause implicit commit in MySQL/MariaDB.',
        promptRules:
          'MySQL/MariaDB rules: backtick-quote identifiers; use DATE_FORMAT/CURDATE() for dates; CONCAT() for strings; ON DUPLICATE KEY UPDATE for upserts; RENAME TABLE `a` TO `b`; LIMIT N for row limits.',
      };
    case 'mssql':
      return {
        engine,
        identifierQuote: '[',
        limitStyle: 'top_fetch',
        dateCurrentFn: 'CAST(GETDATE() AS DATE)',
        dateTruncFn: 'DATEFROMPARTS(YEAR(col), MONTH(col), 1)',
        stringConcat: 'CONCAT(a, b)',
        upsertSyntax: 'MERGE INTO t USING ... WHEN MATCHED THEN UPDATE ...',
        jsonExtract: "JSON_VALUE(col, '$.key')",
        transactionNotes: 'Supports explicit BEGIN TRAN / COMMIT / ROLLBACK.',
        promptRules:
          'SQL Server (T-SQL) rules: bracket-quote [identifiers]; use SELECT TOP N or ORDER BY ... OFFSET 0 ROWS FETCH NEXT N ROWS ONLY (never LIMIT N); use GETDATE() and DATEPART/DATEDIFF.',
      };
    case 'duckdb':
      return {
        engine,
        identifierQuote: '"',
        limitStyle: 'limit',
        dateCurrentFn: 'CURRENT_DATE',
        dateTruncFn: "DATE_TRUNC('month', col)",
        stringConcat: 'a || b',
        upsertSyntax: 'INSERT OR REPLACE INTO t ...',
        jsonExtract: "json_extract_string(col, '$.key')",
        transactionNotes: 'Single-writer MVCC transactions.',
        promptRules:
          'DuckDB rules: double-quote identifiers; supports DATE_TRUNC, QUALIFY, ILIKE, LIMIT N, and analytical window functions.',
      };
    case 'loftydb':
      return {
        engine,
        identifierQuote: '"',
        limitStyle: 'limit',
        dateCurrentFn: 'CURRENT_DATE',
        dateTruncFn: "strftime('%Y-%m-01', col)",
        stringConcat: 'a || b',
        upsertSyntax: 'INSERT OR REPLACE INTO ...',
        jsonExtract: "json_extract(col, '$.key')",
        transactionNotes: 'Stateless HTTP SQL endpoint.',
        promptRules: 'LoftyDB SQL rules: standard SELECT/WHERE/GROUP BY/ORDER BY/LIMIT.',
      };
    case 'sqlite':
    default:
      return {
        engine: 'sqlite',
        identifierQuote: '"',
        limitStyle: 'limit',
        dateCurrentFn: "DATE('now')",
        dateTruncFn: "strftime('%Y-%m-01', col)",
        stringConcat: 'a || b',
        upsertSyntax: 'INSERT INTO t (...) VALUES (...) ON CONFLICT(pk) DO UPDATE SET ...',
        jsonExtract: "json_extract(col, '$.key')",
        transactionNotes: 'Supports transactional DDL; single writer lock.',
        promptRules:
          'SQLite rules: double-quote identifiers; use sqlite_master for metadata; use strftime/date/datetime for dates (never DATE_TRUNC); use || for concatenation; LIMIT N for row limits.',
      };
  }
}

export function quoteIdentifier(name: string, engine: SqlEngineType): string {
  const clean = name.replace(/^[`"[]|[`"\]]$/g, '');
  if (engine === 'mysql' || engine === 'mariadb') return `\`${clean}\``;
  if (engine === 'mssql') return `[${clean}]`;
  return `"${clean}"`;
}

/**
 * Normalizes common cross-dialect mismatches in generated SQL for the active engine.
 */
export function optimizeSqlForDialect(sql: string, engine: SqlEngineType): string {
  let out = (sql || '').trim();
  if (!out) return out;

  // Replace backticks on Postgres/SQLite/DuckDB when clearly quoting identifiers
  if (engine === 'postgres' || engine === 'sqlite' || engine === 'duckdb') {
    out = out.replace(/`([A-Za-z_][A-Za-z0-9_]*)`/g, '"$1"');
  }

  // SQLite does not have DATE_TRUNC or ILIKE
  if (engine === 'sqlite') {
    out = out.replace(
      /\bDATE_TRUNC\s*\(\s*'month'\s*,\s*([^)]+)\)/gi,
      "strftime('%Y-%m-01', $1)"
    );
    out = out.replace(
      /\bDATE_TRUNC\s*\(\s*'year'\s*,\s*([^)]+)\)/gi,
      "strftime('%Y-01-01', $1)"
    );
    out = out.replace(/\bILIKE\b/gi, 'LIKE');
  }

  // MySQL / MariaDB: convert DATE_TRUNC('month', col) -> DATE_FORMAT(col, '%Y-%m-01')
  if (engine === 'mysql' || engine === 'mariadb') {
    out = out.replace(
      /\bDATE_TRUNC\s*\(\s*'month'\s*,\s*([^)]+)\)/gi,
      "DATE_FORMAT($1, '%Y-%m-01')"
    );
    out = out.replace(/\bILIKE\b/gi, 'LIKE');
  }

  // SQL Server: convert trailing LIMIT N into SELECT TOP N when SELECT has no OFFSET/TOP
  if (engine === 'mssql') {
    const limitMatch = /\s+LIMIT\s+(\d+)\s*;?\s*$/i.exec(out);
    if (limitMatch && /^\s*SELECT\s+(?!TOP\b)/i.test(out) && !/\bOFFSET\b/i.test(out)) {
      const n = limitMatch[1];
      out = out.slice(0, limitMatch.index).replace(/^\s*SELECT\s+/i, `SELECT TOP ${n} `) + ';';
    }
  }

  return out;
}

import type { SqlEngineType } from '@geckoql/shared';
import { maskSqlLiteralsAndComments } from './sqlPolicy.js';

export type DatabaseObjectKind = 'procedure' | 'trigger' | 'cursor';

export function validateDatabaseObjectSql(sql: string, kind: DatabaseObjectKind, engine: SqlEngineType): string | null {
  const text = sql.trim();
  if (!text) return 'SQL definition is empty.';
  if (/\bDELIMITER\b|^\s*GO\s*$/im.test(text)) return 'Remove client commands such as DELIMITER and GO.';
  if (kind === 'cursor') return 'Cursors run inside a transaction or routine. Open the draft in SQL Studio to run it.';
  if (kind === 'procedure' && !['postgres', 'mysql', 'mariadb'].includes(engine)) return `${engine} procedure deployment is not available here.`;
  if (kind === 'trigger' && !['sqlite', 'postgres', 'mysql', 'mariadb'].includes(engine)) return `${engine} trigger deployment is not available here.`;
  const head = kind === 'procedure'
    ? /^CREATE\s+(?:OR\s+REPLACE\s+)?PROCEDURE\b/i
    : /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/i;
  if (!head.test(text)) return `Draft must begin with CREATE ${kind.toUpperCase()}.`;
  const remaining = maskSqlLiteralsAndComments(text).replace(head, '');
  if (/\b(?:CREATE|DROP|ALTER|TRUNCATE)\b/i.test(remaining)) return 'Definition contains another schema-changing statement. Review it separately.';
  if (engine === 'sqlite' || engine === 'mysql' || engine === 'mariadb') {
    if (!/\bBEGIN\b[\s\S]*\bEND\s*;?\s*$/i.test(text)) return 'Definition must end with END; and contain no following statement.';
  }
  if (engine === 'postgres' && kind === 'procedure') {
    const body = /\bAS\s+(\$[A-Za-z_0-9]*\$)[\s\S]*\1\s+LANGUAGE\s+\w+\s*;?\s*$/i;
    if (!body.test(text)) return 'PostgreSQL procedure must use a matching dollar-quoted body and end with LANGUAGE.';
  }
  if (engine === 'postgres' && kind === 'trigger' && !/\bEXECUTE\s+(?:FUNCTION|PROCEDURE)\s+[\w".]+\s*\([^;]*\)\s*;?\s*$/i.test(text)) {
    return 'PostgreSQL triggers must call an existing trigger function.';
  }
  return null;
}

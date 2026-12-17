import type { QueryIntent, SqlQueryResult } from '@geckoql/shared';

const toNum = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim())) return Number(value);
  return null;
};

const formatDisplay = (value: unknown): string => {
  const numeric = toNum(value);
  if (numeric !== null) return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(numeric);
  return value == null ? '—' : String(value);
};

const cleanLabel = (column: string) => column.replace(/_/g, ' ').trim();

export function summarizeQueryResult(question: string, _sql: string, result: SqlQueryResult): string {
  if (!result.success) return result.error || 'Query execution failed.';
  const { columns, rows } = result;
  if (!columns.length) return result.message || 'Statement executed successfully.';
  if (result.rowCount === 0) return 'No matching records were found.';

  if (rows.length === 1 && columns.length === 1) {
    const column = columns[0];
    const value = formatDisplay(rows[0][column]);
    if (/\b(count|total_count|row_count|num_\w+|number_of_\w+)\b/i.test(column)) {
      return `There ${value === '1' ? 'is' : 'are'} ${value} matching ${value === '1' ? 'record' : 'records'}.`;
    }
    return `${cleanLabel(column)}: ${value}.`;
  }

  const numericColumn = columns
    .filter((col) =>
      !/(^id$|_id$)/i.test(col) &&
      rows.some((row) => toNum(row[col]) !== null) &&
      rows.every((row) => row[col] == null || toNum(row[col]) !== null)
    )
    .at(-1);
  const nameColumn = columns.find(
    (col) => col !== numericColumn && rows.some((row) => typeof row[col] === 'string' && toNum(row[col]) === null)
  );
  const ranked = /\b(top|highest|most|best|rank|leading|largest)\b/i.test(question);

  if (rows.length === 1 && nameColumn && numericColumn) {
    return `${formatDisplay(rows[0][nameColumn])} has ${cleanLabel(numericColumn)} of ${formatDisplay(rows[0][numericColumn])}.`;
  }

  if (/\b(compare|versus|vs\.?|change|difference)\b/i.test(question) && rows.length === 2 && nameColumn && numericColumn) {
    const prev = toNum(rows[0][numericColumn]);
    const curr = toNum(rows[1][numericColumn]);
    if (prev !== null && curr !== null && prev !== 0) {
      const change = ((curr - prev) / Math.abs(prev)) * 100;
      return `${formatDisplay(rows[0][nameColumn])}: ${formatDisplay(prev)}; ${formatDisplay(rows[1][nameColumn])}: ${formatDisplay(curr)} (${change >= 0 ? '+' : ''}${change.toFixed(1)}%).`;
    }
  }

  if (ranked && nameColumn) {
    if (numericColumn && rows.length > 1 && toNum(rows[0][numericColumn]) !== null) {
      const topVal = toNum(rows[0][numericColumn]);
      const tied = rows
        .filter((row) => toNum(row[numericColumn]) === topVal)
        .map((row) => formatDisplay(row[nameColumn]));
      if (tied.length > 1) {
        return `${tied.join(' and ')} are tied at ${formatDisplay(topVal)} ${cleanLabel(numericColumn)}.`;
      }
    }
    const names = rows.slice(0, 3).map((row) => formatDisplay(row[nameColumn]));
    const first =
      numericColumn && toNum(rows[0][numericColumn]) !== null
        ? `${names[0]} leads with ${formatDisplay(rows[0][numericColumn])} ${cleanLabel(numericColumn)}`
        : `${names[0]} ranks first`;
    return names.length > 1 ? `${first}, followed by ${names.slice(1).join(' and ')}.` : `${first}.`;
  }

  return `Returned ${result.rowCount} matching ${result.rowCount === 1 ? 'row' : 'rows'} in ${result.durationMs} ms.`;
}

export function suggestFollowUps(intent: QueryIntent, result?: SqlQueryResult): string[] {
  if (!result || !result.success) {
    return [
      intent.entity ? `Explain the schema for ${intent.entity}` : 'Explain the schema for this table',
      intent.entity ? `Show sample rows from ${intent.entity}` : 'Show sample rows from the target table',
    ];
  }
  if (['insert', 'update', 'delete', 'ddl'].includes(intent.operation)) {
    return intent.entity ? [`Show the updated ${intent.entity} records`] : [];
  }

  const suggestions: string[] = [];
  if (result.rowCount > 5 && !intent.limit) {
    suggestions.push('Only show the top 5');
  }
  if (result.columns.length >= 2 && result.rows.length > 1) {
    suggestions.push('Convert this result into a chart');
  }
  if (intent.entity && !intent.groupBy) {
    suggestions.push(`Group ${intent.entity} results`);
  }
  suggestions.push('Explain the generated query');
  return suggestions.slice(0, 4);
}

import type { CompilerIntentKind, InferredRelationship, QueryIntent, SqlTableSchema } from '@geckoql/shared';

const singular = (name: string) => name.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

const GENERIC_NON_TABLE_WORDS = new Set([
  'all', 'any', 'the', 'a', 'an', 'this', 'that', 'these', 'those', 'target', 'same',
  'above', 'previous', 'current', 'other', 'another', 'each', 'every', 'table', 'tables',
  'database', 'databases', 'schema', 'schemas', 'data', 'rows', 'records', 'columns',
  'results', 'result', 'query', 'sql', 'sample', 'csv', 'json', 'excel', 'file',
  'me', 'my', 'our', 'your', 'only', 'just', 'first', 'last', 'top', 'limit',
  'ascending', 'descending', 'asc', 'desc', 'id', 'where', 'null', 'not',
]);

export function extractExplicitTableReference(text: string, tables: SqlTableSchema[]): string | undefined {
  const columnNames = new Set(tables.flatMap((t) => t.columns.map((c) => c.name.toLowerCase())));
  const tableNames = new Set(tables.map((t) => t.name.toLowerCase()));

  const patterns = [
    /\b(?:from|of|in|into|join)\s+(?:the\s+)?([A-Za-z_][A-Za-z0-9_]*)\s+table\b/i,
    /\b([A-Za-z_][A-Za-z0-9_]*)\s+table\b/i,
    /\b(?:from|into|update|alter\s+table|drop\s+table|truncate\s+table)\s+(?:the\s+)?([A-Za-z_][A-Za-z0-9_]*)\b/i,
  ];

  for (const pat of patterns) {
    const m = pat.exec(text);
    if (!m?.[1]) continue;
    const candidate = m[1].trim();
    if (!candidate) continue;
    const low = candidate.toLowerCase();
    if (GENERIC_NON_TABLE_WORDS.has(low)) continue;
    if (tableNames.has(low) || tables.some((t) => singular(t.name) === singular(low))) continue;
    // Allow e.g. "from Mumbai" (filter value) unless explicitly phrased as "<X> table"
    const isExplicitTableKeyword = /\btable\b/i.test(m[0]);
    if (!isExplicitTableKeyword) {
      if (columnNames.has(low)) continue;
      if (/^[A-Z]/.test(candidate) && /\bfrom\b/i.test(m[0]) && !/^[a-z]+_[a-z0-9_]+$/i.test(candidate)) {
        continue;
      }
    }
    return candidate;
  }
  return undefined;
}

export function findMentionedTables(text: string, tables: SqlTableSchema[]): SqlTableSchema[] {
  const qWordSet = new Set(words(text));
  const compactText = text.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const matched = tables.filter((table) => {
    const low = table.name.toLowerCase();
    const esc = table.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${esc}\\b`, 'i').test(text)) return true;
    if (qWordSet.has(low) || qWordSet.has(singular(low))) return true;
    const parts = table.name
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    if (parts.length >= 2) {
      const joined = parts.join('');
      if (qWordSet.has(joined) || compactText.includes(joined)) return true;
      if (parts.every((p) => qWordSet.has(p) || qWordSet.has(singular(p)))) return true;
    }
    return false;
  });
  // Schema order is arbitrary. In "count employees by department", employees is
  // the subject and department is the grouping key even if Departments is listed first.
  const mentionIndex = (table: SqlTableSchema): number => {
    const names = [table.name, singular(table.name)];
    const positions = names.map((name) => {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').exec(text)?.index ?? Number.MAX_SAFE_INTEGER;
    });
    return Math.min(...positions);
  };
  return matched.sort((a, b) => mentionIndex(a) - mentionIndex(b));
}

export function displayColumn(table: SqlTableSchema): string | undefined {
  const names = table.columns.map((column) => column.name);
  return (
    names.find((name) => /^(name|title|display_name|full_name)$/i.test(name)) ||
    names.find((name) => new RegExp(`^${singular(table.name)}_(name|title)$`, 'i').test(name)) ||
    names.find((name) => /name|title|email/i.test(name) && !/(_id$|^id$)/i.test(name))
  );
}

export function detectAmbiguity(question: string, tables: SqlTableSchema[]): string | null {
  const qWords = words(question);
  const entity = tables.find(
    (table) => qWords.includes(singular(table.name)) || qWords.includes(table.name.toLowerCase())
  );

  // Ambiguous "best / top performing" without a metric
  if (
    /\b(best|top performing)\b/i.test(question) &&
    !/\b(by|spending|revenue|orders?|amount|sales|rating|score|count|profit)\b/i.test(question) &&
    entity
  ) {
    const related = tables.filter((t) =>
      t.foreignKeys?.some((fk) => fk.referencesTable.toLowerCase() === entity.name.toLowerCase())
    );
    const hasMoney = related.some((t) =>
      t.columns.some((c) => /amount|total|price|revenue|sales/i.test(c.name))
    );
    if (related.length > 0 && hasMoney) {
      return `What should “best ${entity.name}” mean: highest total spending, most related records, or highest average value?`;
    }
  }

  // Destructive operations without target or filter criteria
  if (
    /\b(delete|remove|purge|wipe|drop|truncate)\b/i.test(question) &&
    !/\b(all|every)\b/i.test(question)
  ) {
    const hasFilter =
      /\b(where|id|from|named|email|older|before|after|greater|less|below|above|status|inactive|duplicate)\b/i.test(
        question
      ) || /["'\d]/.test(question);
    if (/\b(delete|remove)\s+(?:some|the|old|bad|wrong)\s+/i.test(question) && !hasFilter) {
      return `Which specific ${entity ? entity.name : 'records'} should be deleted? Please specify an exact condition (such as an ID, date cutoff, or status) before generating destructive SQL.`;
    }
  }

  return null;
}

export function analyzeIntent(
  question: string,
  tables: SqlTableSchema[],
  inferredRelationships?: InferredRelationship[]
): QueryIntent {
  const lower = question.toLowerCase();
  const qWords = new Set(words(question));
  const matchedEntities = findMentionedTables(question, tables);
  const entity = matchedEntities[0];
  const unresolvedTable = matchedEntities.length === 0 ? extractExplicitTableReference(question, tables) : undefined;

  const isExplainOnly =
    /\b(explain|describe|what\s+does|summarize)\b/i.test(question) &&
    !/\b(optimize|slow|speed up|index|execution plan|performance|why\s+.*\bslow)\b/i.test(question) &&
    /\b(generated\s+query|this\s+query|previous\s+query|last\s+query|sql|schema|table\s+structure|columns)\b/i.test(
      question
    );
  const isOptimize =
    !isExplainOnly &&
    /\b(optimize|slow|speed up|index|execution plan|explain|performance)\b/i.test(question) &&
    !/\b(create\s+table|insert|delete)\b/i.test(question);
  const isRelationshipAnalysis =
    !isExplainOnly &&
    /\b(relationship|relationships|foreign key|connected|er diagram|schema graph|how .* linked|related tables)\b/i.test(
      question
    ) && !/\b(show|list)\s+(?:all\s+)?(?:rows|records)\b/i.test(question);

  const isCreateObject =
    /\b(create\s+(?:a\s+)?(?:new\s+)?(?:table|view|index|unique index|database|schema|trigger))\b/i.test(question);
  const isModifySchema =
    /\b(alter\s+table|add\s+(?:a\s+)?column|drop\s+(?:the\s+)?(?:table|column|view|index)|truncate|rename\s+(?:the\s+)?(?:table|column)|remove\s+(?:the\s+)?(?:table|column))\b/i.test(
      question
    );
  const isDdl = isCreateObject || isModifySchema;

  const isInsert =
    !isDdl &&
    !isExplainOnly &&
    /\b(insert|add\s+(?:a\s+)?(?:new\s+)?(?:row|record|entry)|create\s+(?:a\s+)?(?:new\s+)?(?:row|record|entry))\b/i.test(
      question
    );
  const isUpdate =
    !isDdl && !isExplainOnly && /\b(update|modify|change|edit|set)\b/i.test(question);
  const isDelete =
    !isDdl && !isExplainOnly && /\b(delete|remove)\b/i.test(question);

  const isMutation = isInsert || isUpdate || isDelete || isDdl;

  const limitMatch = isMutation || isExplainOnly ? null : /\b(?:top|first|last|limit)\s+(\d{1,4})\b/i.exec(question);
  const explicitSampleLimit =
    !limitMatch && !isMutation && !isExplainOnly && /\bsample\s+(?:rows|records|data)\b/i.test(question)
      ? 25
      : undefined;
  const limit = limitMatch ? Number(limitMatch[1]) : explicitSampleLimit;
  const ranking = !isMutation && !isExplainOnly && /\b(top|most|least|highest|lowest|best|greatest|largest|smallest)\b/i.test(question);
  const count = !isMutation && !isExplainOnly && /\b(how many|number of|count)\b/i.test(question);
  // "Show the data of sales" names a table; "sales by region" asks for a metric.
  const isPlainDataBrowse = /\b(?:show|list|display|fetch|get)(?:\s+me)?\s+(?:all\s+)?(?:the\s+)?(?:data|rows|records)\b/i.test(question);
  const isTableNoun = Boolean(entity && new RegExp(`\\b${entity.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+table\\b`, 'i').test(question));
  const salesMetricQuery = /\bsales\s+(?:by|per|across|for\s+each|grouped\s+by)\b/i.test(question);
  const isExplicitAggKeyword = /\b(total|sum|average|avg|min|minimum|max|maximum|count|how many|number of)\b/i.test(question);
  // "Top 2 products by revenue" ranks rows by the revenue column unless grouped, joined to a metric table, or asking for an explicit total/sum/avg.
  const aggregate = !isMutation && !isExplainOnly && (
    /\b(total|sum|average|avg|min|max)\b/i.test(question) ||
    (!ranking && /\b(revenue|spending)\b/i.test(question)) ||
    (salesMetricQuery && !isPlainDataBrowse && !isTableNoun)
  );
  // Only classify as comparison when compare/vs/difference is explicitly requested;
  // "col between X and Y" is a range filter and "revenue across departments" is a grouped aggregate.
  const comparison =
    !isMutation &&
    !isExplainOnly &&
    /\b(compare|comparison|versus|vs\.?|difference)\b/i.test(question);

  let kind: CompilerIntentKind = 'retrieve';
  let operation: QueryIntent['operation'] = 'list';

  if (isExplainOnly) {
    kind = 'explain_query';
    operation = 'explain';
  } else if (isOptimize) {
    kind = 'optimize_query';
    operation = 'optimize';
  } else if (isRelationshipAnalysis) {
    kind = 'analyze_relationships';
    operation = 'relationship';
  } else if (isCreateObject) {
    kind = 'create_object';
    operation = 'ddl';
  } else if (isModifySchema) {
    kind = 'modify_schema';
    operation = 'ddl';
  } else if (isInsert) {
    kind = 'insert';
    operation = 'insert';
  } else if (isUpdate) {
    kind = 'modify';
    operation = 'update';
  } else if (isDelete) {
    kind = 'delete';
    operation = 'delete';
  } else if (comparison) {
    kind = 'compare_datasets';
    operation = 'comparison';
  } else if (count || aggregate || ranking) {
    kind = 'aggregate';
    operation = ranking ? 'ranking' : count ? 'count' : 'aggregate';
  }

  const rawGroupBy =
    count || aggregate || comparison || /\bgrouped\s+by\b/i.test(question) || (ranking && !limit)
      ? /\b(?:grouped\s+by|by|per|each|across)\s+([a-z][a-z_ ]*?)(?:\s+(?:with|where|from|in|for|ordered|sorted|descending|ascending|this|last|over)\b|[?.!,]|$)/i
          .exec(question)?.[1]
          ?.trim() || (ranking && !limit ? /\bwhich\s+([a-z_]+)\b/i.exec(question)?.[1] : undefined)
      : undefined;

  const METRIC_ONLY_BY = new Set([
    'revenue', 'spending', 'spent', 'spend', 'sales', 'amount', 'total', 'total_amount',
    'price', 'salary', 'score', 'profit', 'count', 'order', 'unit', 'cost', 'rate',
  ]);
  // "Top 5 products by revenue" ranks by revenue metric; it does NOT group by a "revenue" column.
  const isPureMetricBy =
    Boolean(rawGroupBy) &&
    !/\bgrouped\s+by\b/i.test(question) &&
    words(rawGroupBy!).every((w) => METRIC_ONLY_BY.has(singular(w)) || METRIC_ONLY_BY.has(w)) &&
    !entity?.columns.some((c) => c.name.toLowerCase() === rawGroupBy!.toLowerCase() && /text|char|string/i.test(c.type));
  const groupBy = isPureMetricBy ? undefined : rawGroupBy;

  const rawMetric = (
    /\b(revenue|spending|spent|spend|sales|amount|price|salary|paid|pay|compensation|wages?|earnings?|score|profit|cost|units?)\b/i.exec(question)?.[1] ||
    /\b(total|orders?|count|average)\b/i.exec(question)?.[1]
  )?.toLowerCase();
  const metric =
    rawMetric && /^(paid|pay|compensation|wages?|earnings?)$/.test(rawMetric)
      ? 'salary'
      : rawMetric;

  const aggregation: QueryIntent['aggregation'] = /\b(average|avg)\b/i.test(question)
    ? 'avg'
    : /\b(minimum|min|lowest|smallest)\b/i.test(question) && !ranking
    ? 'min'
    : /\b(maximum|max)\b/i.test(question) && !ranking
    ? 'max'
    : /\b(total|sum)\b/i.test(question) ||
      (/\b(spent|spend|spending|revenue)\b/i.test(question) && (!ranking || !limit || Boolean(groupBy))) ||
      (salesMetricQuery && !isPlainDataBrowse && !isTableNoun)
    ? 'sum'
    : count ||
      (ranking &&
        Boolean(groupBy) &&
        /\b(most|least|highest|lowest)\b/i.test(question) &&
        !/\b(amount|price|revenue|spending|spent|sales|salary)\b/i.test(question))
    ? 'count'
    : undefined;

  const order: QueryIntent['order'] = /\b(least|lowest|smallest|ascending|asc)\b/i.test(question)
    ? 'asc'
    : ranking || /\b(descending|desc)\b/i.test(question)
    ? 'desc'
    : undefined;

  const filterValues: string[] = [];
  const textFilters: NonNullable<QueryIntent['textFilters']> = [];
  const dateFilters: NonNullable<QueryIntent['dateFilters']> = [];
  const nullFilters: NonNullable<QueryIntent['nullFilters']> = [];
  const schemaColumnList = entity ? entity.columns : tables.flatMap((t) => t.columns);

  const NON_VALUE_STOPWORDS = new Set([
    'all', 'any', 'some', 'the', 'this', 'that', 'these', 'those', 'asc', 'ascending',
    'desc', 'descending', 'last', 'next', 'past', 'recent', 'today', 'yesterday',
    'week', 'month', 'quarter', 'year', 'time', 'order', 'date', 'id', 'null', 'not',
    'detail', 'details', 'table', 'database', 'schema', 'duplicate', 'duplicates',
  ]);

  if (!isMutation && !isExplainOnly) {
    // Column-explicit text equality: e.g. city = 'Mumbai', status is active
    for (const match of question.matchAll(
      /\b([a-z][a-z0-9_]*)\s*(?:=|==|!=|<>|\bis\s+not\b|\bis\b|\bequals?\b)\s*(?:"([^"']+)"|'([^"']+)'|([A-Za-z][A-Za-z0-9_-]{1,40}))/gi
    )) {
      const colWord = match[1].toLowerCase();
      const colMatch = schemaColumnList.find((c) => c.name.toLowerCase() === colWord);
      const val = (match[2] || match[3] || match[4] || '').trim();
      if (!colMatch || !val) continue;
      if (!/char|text|string|clob|citext|enum|uuid|json/i.test(colMatch.type)) continue;
      if (/^(null|true|false|and|or|not|asc|desc|limit|order|group|greater|less|more|above|below|over|under|equal|equals|at|like|between|in)$/i.test(val)) continue;
      const isNeg = /!=|<>|\bnot\b/i.test(match[0]);
      textFilters.push({ column: colMatch.name, operator: isNeg ? '!=' : '=', value: val });
    }

    // Explicit LIKE cues: "<col> starts with 'X'", "<col> ends with 'X'", "<col> contains 'X'"
    for (const match of question.matchAll(
      /\b([a-z][a-z0-9_]*)\s+(?:(starts?|starting|begins?|beginning)\s+with|(ends?|ending)\s+with|contains?|containing)\s+(?:"([^"']+)"|'([^"']+)'|([A-Za-z0-9_@.-]{1,40}))/gi
    )) {
      const colWord = match[1].toLowerCase();
      const colMatch = schemaColumnList.find((c) => c.name.toLowerCase() === colWord);
      const rawVal = (match[4] || match[5] || match[6] || '').trim();
      if (!colMatch || !rawVal) continue;
      const pattern = match[2] ? `${rawVal}%` : match[3] ? `%${rawVal}` : `%${rawVal}%`;
      textFilters.push({ column: colMatch.name, operator: 'LIKE', value: pattern });
    }

    // Nullability filters: "<col> is null", "<col> is not null", "missing <col>", "without <col>"
    for (const match of question.matchAll(/\b([a-z][a-z0-9_]*)\s+is\s+(not\s+)?null\b/gi)) {
      const colMatch = schemaColumnList.find((c) => c.name.toLowerCase() === match[1].toLowerCase());
      if (colMatch) {
        nullFilters.push({ column: colMatch.name, operator: match[2] ? 'IS NOT NULL' : 'IS NULL' });
      }
    }
    for (const match of question.matchAll(/\b(?:missing|without|no)\s+(?:an?\s+)?([a-z][a-z0-9_]*)\b/gi)) {
      const colMatch = schemaColumnList.find(
        (c) =>
          c.name.toLowerCase() === match[1].toLowerCase() ||
          singular(c.name) === singular(match[1])
      );
      if (colMatch) {
        nullFilters.push({ column: colMatch.name, operator: 'IS NULL' });
      }
    }

    // Exclusion patterns like "exclude inactive customers" / "excluding cancelled orders"
    for (const match of question.matchAll(/\b(?:exclude|excluding|except)\s+(?:the\s+)?([a-z][a-z0-9_-]{2,30})\b/gi)) {
      const excluded = match[1].toLowerCase();
      if (NON_VALUE_STOPWORDS.has(excluded) || tables.some((t) => singular(t.name) === singular(excluded))) continue;
      const statusCol = schemaColumnList.find((c) =>
        /^(status|state|type|category|tier|role)$/i.test(c.name) && /char|text|string|enum/i.test(c.type || 'text')
      );
      if (statusCol) {
        textFilters.push({ column: statusCol.name, operator: '!=', value: excluded });
      }
    }

    // Date & year comparisons on temporal columns (e.g. "hired after 2022", "before 2023", "in 2024", "created after 2023-06-01")
    const dateColCandidates = schemaColumnList.filter((c) =>
      /date|time|timestamp/i.test(c.type) || /(?:_date|_at|^date|dob|year)$/i.test(c.name)
    );
    const resolveDateColumn = (cue?: string): string | undefined => {
      if (cue) {
        const cl = cue.toLowerCase();
        const exact = dateColCandidates.find((c) => c.name.toLowerCase() === cl);
        if (exact) return exact.name;
        if (cl === 'hired' || cl === 'hire') {
          return dateColCandidates.find((c) => /hire|joined|start/i.test(c.name))?.name || dateColCandidates[0]?.name;
        }
        if (cl === 'created' || cl === 'added' || cl === 'registered' || cl === 'signed') {
          return dateColCandidates.find((c) => /created|registered|joined|signup/i.test(c.name))?.name || dateColCandidates[0]?.name;
        }
        if (cl === 'ordered' || cl === 'placed' || cl === 'purchased') {
          return dateColCandidates.find((c) => /order|purchase|created/i.test(c.name))?.name || dateColCandidates[0]?.name;
        }
        if (cl === 'updated' || cl === 'modified') {
          return dateColCandidates.find((c) => /updated|modified/i.test(c.name))?.name || dateColCandidates[0]?.name;
        }
      }
      return dateColCandidates.length === 1 ? dateColCandidates[0].name : dateColCandidates.find((c) => /date|created|hire/i.test(c.name))?.name;
    };

    for (const match of question.matchAll(
      /\b(?:([a-z][a-z0-9_]*)\s+)?between\s+(\d{4}-\d{2}-\d{2}|\d{4})\s+and\s+(\d{4}-\d{2}-\d{2}|\d{4})\b/gi
    )) {
      const col = resolveDateColumn(match[1]);
      if (!col) continue;
      const startVal = match[2].length === 4 ? `${match[2]}-01-01` : match[2];
      const endVal = match[3].length === 4 ? `${match[3]}-12-31` : match[3];
      dateFilters.push({ column: col, operator: '>=', value: startVal });
      dateFilters.push({ column: col, operator: '<=', value: endVal });
    }

    for (const match of question.matchAll(
      /\b(?:([a-z][a-z0-9_]*)\s+)?(after|since|from|before|until|prior to|in|during)\s+(\d{4}-\d{2}-\d{2}|(?:19|20)\d{2})\b/gi
    )) {
      const col = resolveDateColumn(match[1]);
      if (!col) continue;
      const prep = match[2].toLowerCase();
      const rawDate = match[3];
      const isYear = /^\d{4}$/.test(rawDate);
      if (prep === 'after') {
        dateFilters.push({
          column: col,
          operator: isYear ? '>=' : '>',
          value: isYear ? `${Number(rawDate) + 1}-01-01` : rawDate,
        });
      } else if (prep === 'since' || prep === 'from') {
        dateFilters.push({
          column: col,
          operator: '>=',
          value: isYear ? `${rawDate}-01-01` : rawDate,
        });
      } else if (prep === 'before' || prep === 'prior to') {
        dateFilters.push({
          column: col,
          operator: '<',
          value: isYear ? `${rawDate}-01-01` : rawDate,
        });
      } else if (prep === 'until') {
        dateFilters.push({
          column: col,
          operator: '<=',
          value: isYear ? `${rawDate}-12-31` : rawDate,
        });
      } else if ((prep === 'in' || prep === 'during') && isYear) {
        dateFilters.push({ column: col, operator: '>=', value: `${rawDate}-01-01` });
        dateFilters.push({ column: col, operator: '<', value: `${Number(rawDate) + 1}-01-01` });
      }
    }

    // Capitalized or lowercase city/value after "from/in/where/only" when not a table/date/stopword
    for (const match of question.matchAll(
      /\b(?:from|in|where|only)\s+(?:the\s+)?([A-Za-z][A-Za-z0-9_-]{1,35}(?:\s+[A-Z][A-Za-z0-9_-]{1,25})?)(?=[?.!,]|\s+(?:and|with|ordered|sorted|by|limit|top|grouped)\b|$)/gi
    )) {
      const value = match[1].trim();
      const firstWord = value.split(/\s+/)[0].toLowerCase();
      if (
        !value ||
        NON_VALUE_STOPWORDS.has(value.toLowerCase()) ||
        NON_VALUE_STOPWORDS.has(firstWord) ||
        tables.some((table) => singular(table.name) === singular(value) || singular(table.name) === singular(firstWord)) ||
        schemaColumnList.some((c) => c.name.toLowerCase() === firstWord) ||
        textFilters.some((tf) => tf.value.toLowerCase() === value.toLowerCase()) ||
        /^\d+$/.test(value)
      ) {
        continue;
      }
      // Require capitalized token OR city/status context when preposition is "in/from" so "in total" doesn't leak
      const isProperOrSingle = /^[A-Z]/.test(value) || /\b(?:from|where)\s+[a-z][a-z0-9_-]{2,}$/i.test(match[0]);
      if (isProperOrSingle) {
        filterValues.push(value);
      }
    }
    for (const match of question.matchAll(/["']([^"']{2,60})["']/g)) {
      const val = match[1];
      if (!textFilters.some((tf) => tf.value.toLowerCase() === val.toLowerCase())) {
        filterValues.push(val);
      }
    }
  }

  const numericFilters: QueryIntent['numericFilters'] = [];
  const schemaColumns = (entity ? entity.columns : tables.flatMap((table) => table.columns)).map((c) => c.name);
  let unresolvedNumericColumn: string | undefined;
  const addNumericFilter = (column: string, operator: QueryIntent['numericFilters'][number]['operator'], value: number) => {
    if (!Number.isFinite(value)) return;
    if (!numericFilters.some((f) => f.column.toLowerCase() === column.toLowerCase() && f.operator === operator && f.value === value)) {
      numericFilters.push({ column, operator, value });
    }
  };

  if (!isExplainOnly) {
    // 0. Numeric range: "<col> between <n1> and <n2>"
    for (const match of question.matchAll(
      /\b([a-z][a-z0-9_]*)\s+between\s+(-?\d+(?:\.\d+)?)\s+and\s+(-?\d+(?:\.\d+)?)\b/gi
    )) {
      const colObj = schemaColumnList.find((c) => c.name.toLowerCase() === match[1].toLowerCase());
      if (!colObj || /date|time|timestamp/i.test(colObj.type)) continue;
      const lowVal = Number(match[2]);
      const highVal = Number(match[3]);
      if (Number.isFinite(lowVal) && Number.isFinite(highVal)) {
        addNumericFilter(colObj.name, '>=', Math.min(lowVal, highVal));
        addNumericFilter(colObj.name, '<=', Math.max(lowVal, highVal));
      }
    }

    // 1. Word-phrase comparisons (e.g. "salary greater than 50000", "id equal to 4")
    for (const match of question.matchAll(
      /\b([a-z][a-z0-9_]*)\s+((?:is\s+)?(?:greater than or equal to|at least|greater than|more than|above|over|after|less than or equal to|at most|less than|below|under|before|not equal to|not equals|equal to|equals)|is)\s+(-?\d+(?:\.\d+)?)\b/gi
    )) {
      const colWord = match[1].toLowerCase();
      const colObj = schemaColumnList.find((c) => c.name.toLowerCase() === colWord);
      if (!colObj && entity && tables.some((t) => t.columns.some((c) => c.name.toLowerCase() === colWord))) {
        unresolvedNumericColumn = match[1];
      }
      const column =
        colObj?.name ||
        schemaColumns.find((name) => colWord === 'hired' && /hire_date|hired_at|start_date/i.test(name));
      if (!column) continue;
      // Avoid mis-converting year comparisons on date/timestamp columns into bare integer > 2022
      if (colObj && /date|time|timestamp/i.test(colObj.type) && Number(match[3]) >= 1900 && Number(match[3]) <= 2100) {
        continue;
      }
      const phrase = match[2].toLowerCase();
      const operator: QueryIntent['numericFilters'][number]['operator'] =
        /not equal/.test(phrase)
          ? '!='
          : /greater than or equal|at least/.test(phrase)
          ? '>='
          : /less than or equal|at most/.test(phrase)
          ? '<='
          : /greater|more|above|over|after/.test(phrase)
          ? '>'
          : /less|below|under|before/.test(phrase)
          ? '<'
          : '=';
      addNumericFilter(column, operator, Number(match[3]));
    }

    // 2. Symbolic comparisons & direct column-id shorthand (e.g. "id = 4", "id 4", "id: 4", "id #4", "salary >= 80000")
    for (const match of question.matchAll(
      /\b([a-z][a-z0-9_]*)\s*(>=|<=|!=|<>|==|=|>|<|:|#|\s)\s*#?(-?\d+(?:\.\d+)?)\b/gi
    )) {
      const colWord = match[1].toLowerCase();
      const opRaw = match[2].trim();
      if (!opRaw && !/(?:^id$|_?id$)/i.test(colWord)) continue; // "customerID 3" and "customer_id 3"
      const colObj = schemaColumnList.find((c) => c.name.toLowerCase() === colWord);
      if (!colObj) {
        // Keep an explicit filter from silently becoming SELECT * on the chosen table.
        const namedEntityId = colWord === 'id' && entity &&
          new RegExp(`\\b${singular(entity.name)}\\s+id\\s*#?${match[3]}\\b`, 'i').test(question);
        if (!namedEntityId) unresolvedNumericColumn = match[1];
        continue;
      }
      if (/date|time|timestamp/i.test(colObj.type) && Number(match[3]) >= 1900 && Number(match[3]) <= 2100) {
        continue;
      }
      const operator: QueryIntent['numericFilters'][number]['operator'] =
        opRaw === '>='
          ? '>='
          : opRaw === '<='
          ? '<='
          : opRaw === '!=' || opRaw === '<>'
          ? '!='
          : opRaw === '>'
          ? '>'
          : opRaw === '<'
          ? '<'
          : '=';
      addNumericFilter(colObj.name, operator, Number(match[3]));
    }

    // 3. Entity + primary key shorthand (e.g. "employee 4", "order #12" -> id = 4) when not preceded by top/first/last/limit
    if (entity) {
      const pkCol =
        entity.columns.find((c) => c.primaryKey)?.name ||
        entity.columns.find((c) => /^id$/i.test(c.name))?.name ||
        entity.columns.find((c) => new RegExp(`^${singular(entity.name)}_id$`, 'i').test(c.name))?.name;
      if (pkCol) {
        const entEsc = entity.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const singEsc = singular(entity.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // "employee id 4" refers to the entity's key even when the schema calls it employee_id.
        const namedId = new RegExp(`\\b(?:${entEsc}|${singEsc})\\s+id\\s+#?(\\d+)\\b`, 'gi');
        for (const match of question.matchAll(namedId)) {
          addNumericFilter(pkCol, '=', Number(match[1]));
        }
        const rx = new RegExp(
          `(?:^|\\s)(?:${entEsc}|${singEsc})\\s+#?(\\d+(?:\\.\\d+)?)\\b`,
          'gi'
        );
        for (const match of question.matchAll(rx)) {
          const prefix = question.slice(Math.max(0, (match.index ?? 0) - 16), match.index ?? 0);
          if (/\b(?:top|first|last|limit)\s*$/i.test(prefix)) continue;
          addNumericFilter(pkCol, '=', Number(match[1]));
        }
      }
    }
  }

  // Detect duplicate search intent (e.g. "find customers with duplicate email addresses")
  let duplicateColumn: string | undefined;
  if (!isMutation && !isExplainOnly && /\bduplicates?\b/i.test(question) && entity) {
    const dupMatch = /\bduplicates?\s+([a-z][a-z0-9_ ]{1,30})/i.exec(question);
    const candidateTokens = dupMatch ? words(dupMatch[1]) : words(question);
    const matchedCol =
      entity.columns.find((c) => candidateTokens.some((w) => singular(c.name) === singular(w) || c.name.toLowerCase() === w)) ||
      entity.columns.find((c) => /email|phone|code|sku|slug|username/i.test(c.name));
    if (matchedCol) duplicateColumn = matchedCol.name;
  }

  const parsedFilterCount =
    numericFilters.length + textFilters.length + filterValues.length + dateFilters.length + nullFilters.length + (duplicateColumn ? 1 : 0);
  const hasExplicitFilterLanguage =
    !isMutation &&
    !isExplainOnly &&
    (/\b(where|excluding|exclude|except|without|between|like|containing|contains|starts?\s+with|ends?\s+with|duplicate|null|not\s+null|hired\s+(?:after|before|in|since)|created\s+(?:after|before|in|since))\b/i.test(
      question
    ) ||
      (/\bonly\b/i.test(question) && !/^\s*only\s+(?:show\s+)?(?:the\s+)?(?:top|first|last|limit)\s+\d+/i.test(question)) ||
      /[><=!]=?|<>/.test(question));
  const hasUnparsedFilterCue =
    hasExplicitFilterLanguage && parsedFilterCount === 0;

  const groupField =
    entity && groupBy
      ? entity.columns.find(
          (column) =>
            column.name.toLowerCase() === groupBy.toLowerCase() || singular(column.name) === singular(groupBy)
        )?.name
      : undefined;
  const displayField = groupField || (entity ? displayColumn(entity) : undefined);

  let relatedMetricTable: string | undefined;
  let relationship: string | undefined;
  if (entity && displayField && (ranking || aggregate || comparison || /\bby\s+\w+/.test(lower))) {
    const financialMetric = /\b(spent|spend|spending|revenue|sales|purchases?|amount|salary|price)\b/i.test(question);
    const getFksFor = (table: SqlTableSchema) => [
      ...(table.foreignKeys || []),
      ...(inferredRelationships || [])
        .filter((r) => r.fromTable.toLowerCase() === table.name.toLowerCase())
        .map((r) => ({ column: r.fromColumn, referencesTable: r.toTable, referencesColumn: r.toColumn })),
    ];
    // Outgoing child table holding metric (e.g. customers -> orders)
    const relatedChild = tables.find(
      (table) =>
        table.name !== entity.name &&
        getFksFor(table).some((fk) => fk.referencesTable.toLowerCase() === entity.name.toLowerCase()) &&
        table.columns.some(
          (column) =>
            qWords.has(singular(column.name)) ||
            (metric && words(column.name).includes(singular(metric))) ||
            (financialMetric && /amount|total|price|revenue|sales|salary/i.test(column.name))
        )
    );
    const childFk = relatedChild
      ? getFksFor(relatedChild).find((fk) => fk.referencesTable.toLowerCase() === entity.name.toLowerCase())
      : undefined;
    if (relatedChild && childFk) {
      relatedMetricTable = relatedChild.name;
      relationship = `${relatedChild.name}.${childFk.column} → ${entity.name}.${childFk.referencesColumn}`;
    } else if (groupBy) {
      // Parent dimension table when entity has FK (e.g. employees.department_id -> departments.id)
      const parentFk = getFksFor(entity).find((fk) => {
        const parent = tables.find((t) => t.name.toLowerCase() === fk.referencesTable.toLowerCase());
        return (
          parent &&
          (singular(parent.name) === singular(groupBy) ||
            parent.columns.some((c) => c.name.toLowerCase() === groupBy.toLowerCase() || singular(c.name) === singular(groupBy)))
        );
      });
      if (parentFk) {
        const parent = tables.find((t) => t.name.toLowerCase() === parentFk.referencesTable.toLowerCase())!;
        relatedMetricTable = parent.name;
        relationship = `${entity.name}.${parentFk.column} → ${parent.name}.${parentFk.referencesColumn}`;
      }
    }
  }

  // If a ranking query was paired with a metric column on the entity without an explicit sum/avg/group/join (e.g. "Top 2 goods by revenue"), keep aggregation off.
  const finalAggregation =
    ranking && !isExplicitAggKeyword && !groupBy && !relatedMetricTable
      ? undefined
      : aggregation;

  const clarificationPrompt = unresolvedNumericColumn && entity
    ? `Column "${unresolvedNumericColumn}" is not in table "${entity.name}". Choose a column from ${entity.name}, or select the table containing ${unresolvedNumericColumn}.`
    : detectAmbiguity(question, tables) || undefined;

  return {
    kind,
    operation,
    entity: entity?.name,
    targetEntities: matchedEntities.map((t) => t.name),
    unresolvedTable,
    metric,
    aggregation: finalAggregation,
    groupBy,
    order,
    limit,
    filterValues: [...new Set(filterValues)],
    numericFilters,
    textFilters,
    dateFilters,
    nullFilters,
    duplicateColumn,
    hasUnparsedFilterCue,
    tieAware: ranking && !limit && /\b(which|who|what)\b/i.test(question),
    displayField,
    relatedMetricTable,
    relationship,
    ambiguousReason: clarificationPrompt ? 'Multiple plausible interpretations or missing destructive criteria.' : undefined,
    clarificationPrompt,
  };
}

export function deriveFollowUpIntent(
  activeTableTurns: string[],
  followUp: string,
  tables: SqlTableSchema[],
  activeTableName?: string,
  inferredRelationships?: InferredRelationship[]
): QueryIntent {
  const basePrompt = activeTableTurns.join(' ');
  const previous = basePrompt
    ? analyzeIntent(basePrompt, tables, inferredRelationships)
    : analyzeIntent(followUp, tables, inferredRelationships);
  const current = analyzeIntent(followUp, tables, inferredRelationships);

  const entity = current.entity || activeTableName || previous.entity;
  const targetEntities =
    current.targetEntities && current.targetEntities.length > 0
      ? current.targetEntities
      : entity
      ? [entity]
      : previous.targetEntities;

  const isFreshBrowse =
    /\b(all|everything|reset|sample\s+(?:rows|records|data)|(?:show|list|display|fetch|get)\s+(?:all\s+|the\s+|sample\s+)?(?:rows|data|records))\b/i.test(
      followUp
    ) && !/\b(only|where|filter|excluding|without)\b/i.test(followUp);

  if (current.kind === 'explain_query' || isFreshBrowse) {
    return {
      ...current,
      entity,
      targetEntities,
      unresolvedTable: undefined,
      displayField: current.displayField ?? (entity ? displayColumn(tables.find((t) => t.name === entity)!) : undefined),
    };
  }

  const currentExplicitOp =
    current.kind !== 'retrieve' ||
    /\b(all|everything|reset|show\s+(?:all\s+|the\s+|sample\s+)?(?:rows|data|records))\b/i.test(followUp);

  const prevNonExplain = previous.kind === 'explain_query' || previous.kind === 'optimize_query'
    ? { ...previous, kind: 'retrieve' as const, operation: 'list' as const }
    : previous;

  const replacesFilter = /\b(instead|actually|switch\s+to|change\s+to|rather\s+than)\b/i.test(followUp);

  // Merge numeric/text/date filters without creating contradictory "col = A AND col = B" conditions
  const mergedNumericFilters = replacesFilter && current.numericFilters.length > 0
    ? current.numericFilters
    : [
        ...prevNonExplain.numericFilters.filter(
          (pf) => !current.numericFilters.some((cf) => cf.column.toLowerCase() === pf.column.toLowerCase() && cf.operator === pf.operator)
        ),
        ...current.numericFilters,
      ];

  const mergedTextFilters = replacesFilter && (current.textFilters?.length ?? 0) > 0
    ? current.textFilters || []
    : [
        ...(prevNonExplain.textFilters || []).filter(
          (pf) => !(current.textFilters || []).some((cf) => cf.column.toLowerCase() === pf.column.toLowerCase() && cf.operator === '=' && pf.operator === '=')
        ),
        ...(current.textFilters || []),
      ];

  const mergedDateFilters = replacesFilter && (current.dateFilters?.length ?? 0) > 0
    ? current.dateFilters || []
    : [...(prevNonExplain.dateFilters || []), ...(current.dateFilters || [])];

  const mergedFilterValues =
    current.filterValues.length > 0 && (replacesFilter || prevNonExplain.filterValues.length > 0)
      ? current.filterValues
      : [...new Set([...prevNonExplain.filterValues, ...current.filterValues])];

  const mergedNullFilters = [
    ...(prevNonExplain.nullFilters || []),
    ...(current.nullFilters || []),
  ];

  const clearedOrderForRegroup =
    Boolean(current.groupBy || current.aggregation) && !current.order && !/\b(?:sort|order|top|first|last|highest|lowest|best)\b/i.test(followUp);

  return {
    ...prevNonExplain,
    ...current,
    kind: currentExplicitOp ? current.kind : prevNonExplain.kind,
    operation: currentExplicitOp ? current.operation : prevNonExplain.operation,
    entity,
    targetEntities,
    unresolvedTable: current.unresolvedTable,
    metric: current.metric ?? prevNonExplain.metric,
    aggregation: current.aggregation ?? (currentExplicitOp ? undefined : prevNonExplain.aggregation),
    groupBy: current.groupBy ?? prevNonExplain.groupBy,
    order: clearedOrderForRegroup
      ? undefined
      : current.order ?? (/\b(count|how many)\b/i.test(followUp) ? undefined : prevNonExplain.order),
    limit: current.limit ?? (/\b(count|how many|all|every)\b/i.test(followUp) ? undefined : prevNonExplain.limit),
    filterValues: mergedFilterValues,
    numericFilters: mergedNumericFilters,
    textFilters: mergedTextFilters,
    dateFilters: mergedDateFilters,
    nullFilters: mergedNullFilters,
    duplicateColumn: current.duplicateColumn ?? prevNonExplain.duplicateColumn,
    hasUnparsedFilterCue: Boolean(current.hasUnparsedFilterCue || prevNonExplain.hasUnparsedFilterCue),
    displayField: current.displayField ?? prevNonExplain.displayField,
    relatedMetricTable: current.relatedMetricTable ?? prevNonExplain.relatedMetricTable,
    relationship: current.relationship ?? prevNonExplain.relationship,
    clarificationPrompt: current.clarificationPrompt ?? prevNonExplain.clarificationPrompt,
  };
}

export function isFollowUpPrompt(
  text: string,
  previousSql: string | undefined,
  previousTable: string | undefined,
  tables: SqlTableSchema[]
): boolean {
  if (!previousSql && !previousTable) return false;
  const lower = (text || '').trim().toLowerCase();
  if (!lower) return false;

  const mentionedTables = findMentionedTables(text, tables).map((t) => t.name);

  if (mentionedTables.length > 0) {
    // An explicit new retrieval starts fresh, even when it names the current table.
    // Otherwise "Count employees" followed by "Show employee id 2" keeps COUNT.
    if (/^\s*(?:show|list|display|fetch|get|select)\b/i.test(lower) &&
        !/\b(?:also|instead|same|those|these|them|only|now)\b/i.test(lower)) {
      return false;
    }
    if (
      previousTable &&
      !mentionedTables.some((t) => t.toLowerCase() === previousTable.toLowerCase()) &&
      !/\b(join|combine|merge|match|with)\b/i.test(lower)
    ) {
      return false;
    }
    // Fresh standalone browse on the same table (e.g. "show all rows from employees table")
    if (/^\s*(?:show|list|display|fetch|get|select)\s+(?:all\s+|the\s+|sample\s+)?(?:data|rows|records)\s+(?:from|of|in)\b/i.test(lower)) {
      return false;
    }
    return true;
  }

  // If the user explicitly asks about an unresolved table (not in schema), never fall back to previousTable
  const unresolved = extractExplicitTableReference(text, tables);
  if (unresolved) {
    const activeSchema = previousTable
      ? tables.find((t) => t.name.toLowerCase() === previousTable.toLowerCase())
      : undefined;
    const isActiveColumn = activeSchema?.columns.some((c) => c.name.toLowerCase() === unresolved.toLowerCase());
    if (!isActiveColumn) {
      return false;
    }
  }

  // Schema-wide or DDL creation commands without a previous table reference start fresh
  if (
    /^\s*(?:show|list)\s+(?:all\s+)?(?:tables|databases|schemas)\b/i.test(lower) ||
    /\bcreate\s+(?:a\s+)?(?:new\s+)?(?:table|view|database|schema)\b/i.test(lower)
  ) {
    return false;
  }

  if (
    /\b(them|those|these|that|it|this\s+table|target\s+table|generated\s+query|above|previous|same|now|also|instead|only|just|filter|where|sort|order|top|first|last|limit|count|sum|avg|average|min|max|group|exclude|without|ascending|descending|asc|desc|chart|explain)\b/i.test(
      lower
    )
  ) {
    return true;
  }

  if (previousTable) {
    const activeSchema = tables.find((t) => t.name.toLowerCase() === previousTable.toLowerCase());
    if (activeSchema) {
      const mentionsActiveColumn = activeSchema.columns.some((c) => {
        const esc = c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${esc}\\b`, 'i').test(lower);
      });
      if (mentionsActiveColumn) return true;
    }
  }

  // Short contextual fragments (e.g. "by department", "after 2022") stay scoped to active table; standalone sentences do not.
  const wordCount = words(text).length;
  if (wordCount <= 4 && /^(?:by|per|for|with|under|over|above|below|after|before)\b/i.test(lower)) {
    return true;
  }
  return false;
}

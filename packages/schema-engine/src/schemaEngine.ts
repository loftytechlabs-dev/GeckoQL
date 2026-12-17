import type {
  InferredRelationship,
  SchemaSnapshot,
  SqlConnectionConfig,
  SqlEngineType,
  SqlTableSchema,
} from '@geckoql/shared';
import type { DatabaseManager } from '@geckoql/db-adapters';

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'he',
  'in', 'is', 'it', 'its', 'of', 'on', 'that', 'the', 'to', 'was', 'were',
  'will', 'with', 'show', 'get', 'find', 'select', 'list', 'display', 'all',
  'give', 'me', 'please', 'my', 'our', 'can', 'you', 'what', 'which', 'how',
]);

function singular(name: string): string {
  return name.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
}

function tokenize(text: string): string[] {
  if (!text) return [];
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function getSupportedDialectFunctions(engine: SqlEngineType): string[] {
  switch (engine) {
    case 'postgres':
      return ['DATE_TRUNC', 'EXTRACT', 'NOW()', 'CURRENT_DATE', 'COALESCE', 'STRING_AGG', 'JSONB_EXTRACT_PATH_TEXT', 'ROW_NUMBER', 'RANK', 'LAG', 'LEAD', 'ILIKE', 'ON CONFLICT DO UPDATE'];
    case 'mysql':
    case 'mariadb':
      return ['DATE_FORMAT', 'NOW()', 'CURDATE()', 'COALESCE', 'IFNULL', 'GROUP_CONCAT', 'JSON_EXTRACT', 'JSON_UNQUOTE', 'ROW_NUMBER', 'ON DUPLICATE KEY UPDATE'];
    case 'sqlite':
      return ['STRFTIME', 'DATE', 'DATETIME', 'COALESCE', 'GROUP_CONCAT', 'JSON_EXTRACT', 'ROW_NUMBER', 'ON CONFLICT DO UPDATE'];
    case 'duckdb':
      return ['DATE_TRUNC', 'STRFTIME', 'CURRENT_DATE', 'COALESCE', 'STRING_AGG', 'LIST', 'JSON_EXTRACT_STRING', 'QUALIFY', 'EXCLUDE'];
    case 'mssql':
      return ['DATEPART', 'DATEDIFF', 'FORMAT', 'GETDATE()', 'COALESCE', 'STRING_AGG', 'JSON_VALUE', 'TOP', 'OFFSET FETCH', 'MERGE'];
    case 'loftydb':
      return ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COALESCE'];
  }
}

/**
 * Infers potential relationships from naming conventions (e.g. `customer_id` -> `customers.id`)
 * that are NOT already declared as foreign key constraints. Always tagged `inferred: true`.
 */
export function inferPotentialRelationships(tables: SqlTableSchema[]): InferredRelationship[] {
  const inferred: InferredRelationship[] = [];
  const tableLookup = new Map<string, SqlTableSchema>();
  for (const t of tables) {
    tableLookup.set(t.name.toLowerCase(), t);
    tableLookup.set(singular(t.name), t);
  }

  for (const table of tables) {
    const declaredFks = new Set(
      (table.foreignKeys || []).map((fk) => `${fk.column.toLowerCase()}->${fk.referencesTable.toLowerCase()}`)
    );

    for (const col of table.columns) {
      if (col.primaryKey) continue;
      const lowerCol = col.name.toLowerCase();
      if (!lowerCol.endsWith('_id')) continue;

      const base = lowerCol.slice(0, -3);
      const targetTable = tableLookup.get(base) || tableLookup.get(singular(base));
      if (!targetTable || targetTable.name === table.name) continue;

      if (declaredFks.has(`${lowerCol}->${targetTable.name.toLowerCase()}`)) continue;

      const targetPk = targetTable.columns.find((c) => c.primaryKey || c.name.toLowerCase() === 'id');
      if (!targetPk) continue;

      inferred.push({
        fromTable: table.name,
        fromColumn: col.name,
        toTable: targetTable.name,
        toColumn: targetPk.name,
        confidence: 0.82,
        reason: `Column ${table.name}.${col.name} matches ${targetTable.name}.${targetPk.name} naming convention (no declared FK constraint).`,
        inferred: true,
      });
    }
  }

  return inferred;
}

export function rankRelevantTables(
  queryText: string,
  tables: SqlTableSchema[],
  topK = 12,
  activeTableName?: string
): SqlTableSchema[] {
  if (!tables || tables.length <= topK) return tables || [];

  const queryTokens = tokenize(queryText);
  const scored = tables.map((table) => {
    const weights = new Map<string, number>();
    const addTokens = (str: string, weight: number) => {
      for (const tok of tokenize(str)) {
        weights.set(tok, (weights.get(tok) || 0) + weight);
      }
    };

    addTokens(table.name, 3.0);
    for (const col of table.columns) {
      addTokens(`${col.name} ${col.type}`, 1.0);
    }

    let score = activeTableName && table.name.toLowerCase() === activeTableName.toLowerCase() ? 500 : 0;
    for (const qt of queryTokens) {
      for (const [tt, w] of weights.entries()) {
        if (qt === tt) score += w * 2.0;
        else if (tt.includes(qt) || qt.includes(tt)) score += w * 0.8;
      }
    }

    return { table, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const chosen = scored.slice(0, topK).map((s) => s.table);
  const chosenNames = new Set(chosen.map((t) => t.name.toLowerCase()));

  // Include 1-hop FK neighbors (both outgoing and incoming) so join paths remain intact
  for (const table of [...chosen]) {
    for (const fk of table.foreignKeys || []) {
      const related = tables.find((c) => c.name.toLowerCase() === fk.referencesTable.toLowerCase());
      if (related && !chosenNames.has(related.name.toLowerCase())) {
        chosen.push(related);
        chosenNames.add(related.name.toLowerCase());
      }
    }
    for (const candidate of tables) {
      if (
        !chosenNames.has(candidate.name.toLowerCase()) &&
        candidate.foreignKeys?.some((fk) => fk.referencesTable.toLowerCase() === table.name.toLowerCase())
      ) {
        chosen.push(candidate);
        chosenNames.add(candidate.name.toLowerCase());
      }
    }
  }

  return chosen;
}

export function formatSchemaContextForModel(
  tables: SqlTableSchema[],
  queryHint?: string,
  activeTableName?: string,
  inferredRelationships?: InferredRelationship[]
): string {
  const ranked = queryHint ? rankRelevantTables(queryHint, tables, 12, activeTableName) : tables.slice(0, 30);
  if (ranked.length === 0) return 'No tables found in the connected database.';

  return ranked
    .map((t) => {
      const activePrefix =
        activeTableName && t.name.toLowerCase() === activeTableName.toLowerCase() ? '[ACTIVE] ' : '';
      const cols = t.columns
        .map((c) => `${c.name} ${c.type}${c.primaryKey ? ' PK' : ''}${c.nullable === false ? ' NOT NULL' : ''}`)
        .join(', ');
      const fks = t.foreignKeys?.length
        ? ` | FK: ${t.foreignKeys.map((fk) => `${fk.column}->${fk.referencesTable}.${fk.referencesColumn}`).join(', ')}`
        : '';
      const inferred =
        !fks && inferredRelationships?.length
          ? inferredRelationships
              .filter((r) => r.fromTable.toLowerCase() === t.name.toLowerCase())
              .map((r) => `${r.fromColumn}->${r.toTable}.${r.toColumn}`)
          : [];
      const inferredNote = inferred.length > 0 ? ` | Join hint: ${inferred.join(', ')}` : '';
      const rowInfo = typeof t.rowCount === 'number' ? ` [${t.rowCount} rows]` : '';
      return `${activePrefix}${t.type.toUpperCase()} ${t.schema ? `${t.schema}.` : ''}${t.name}${rowInfo} (${cols})${fks}${inferredNote}`;
    })
    .join('\n');
}

export class SchemaIntelligenceEngine {
  private cache = new Map<string, { snapshot: SchemaSnapshot; expiresAt: number }>();
  private ttlMs: number;

  constructor(private dbManager: DatabaseManager, ttlMs = 60_000) {
    this.ttlMs = ttlMs;
  }

  public getConnectionKey(config: SqlConnectionConfig): string {
    return (
      config.id ||
      `${config.engine}:${config.filePath || `${config.host || '127.0.0.1'}:${config.port || ''}/${config.database || ''}:${config.schema || ''}`}`
    );
  }

  public invalidate(config: SqlConnectionConfig): void {
    this.cache.delete(this.getConnectionKey(config));
  }

  public invalidateAll(): void {
    this.cache.clear();
  }

  public async getSchema(config: SqlConnectionConfig, forceRefresh = false): Promise<SchemaSnapshot> {
    const key = this.getConnectionKey(config);
    const cached = this.cache.get(key);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      return cached.snapshot;
    }

    const res = await this.dbManager.connect(config);
    if (!res.connected) {
      throw new Error(res.error || `Unable to introspect schema for ${config.engine}.`);
    }

    const snapshot: SchemaSnapshot = {
      connectionId: res.connectionId || key,
      engine: res.engine,
      targetLabel: res.targetLabel,
      database: config.database,
      tables: res.tables,
      procedures: res.procedures || [],
      inferredRelationships: inferPotentialRelationships(res.tables),
      supportedFunctions: getSupportedDialectFunctions(res.engine),
      fetchedAt: Date.now(),
    };

    this.cache.set(key, { snapshot, expiresAt: Date.now() + this.ttlMs });
    return snapshot;
  }
}

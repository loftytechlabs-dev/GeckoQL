import type {
  AuditLogEntry,
  CompilerSession,
  DataPipelineDefinition,
  InferenceProviderConfig,
  ModelInstallation,
  QueryHistoryEntry,
  RoutingPolicy,
  SavedChartConfig,
  SavedConnectionProfile,
  SavedSqlScript,
  SavedWorkspace,
} from '@geckoql/shared';
import type { IGeckoqlDb } from './db.js';

export class GeckoqlPersistenceStore {
  constructor(private db: IGeckoqlDb) {}

  // --- Connection Profiles ---
  public listProfiles(): SavedConnectionProfile[] {
    const rows = this.db
      .prepare('SELECT * FROM connection_profiles ORDER BY COALESCE(last_connected_at, updated_at) DESC')
      .all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      engine: r.engine,
      host: r.host ?? undefined,
      port: r.port ?? undefined,
      database: r.database_name ?? undefined,
      schema: r.schema_name ?? undefined,
      username: r.username ?? undefined,
      credentialRef: r.credential_ref ?? undefined,
      filePath: r.file_path ?? undefined,
      ssl: r.ssl_json ? JSON.parse(r.ssl_json) : undefined,
      readOnlyDefault: Boolean(r.read_only_default),
      timeoutMs: Number(r.timeout_ms) || 20000,
      maxRows: Number(r.max_rows) || 5000,
      lastConnectedAt: r.last_connected_at ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public upsertProfile(p: SavedConnectionProfile): SavedConnectionProfile {
    this.db
      .prepare(
        `INSERT INTO connection_profiles (id, name, engine, host, port, database_name, schema_name, username, credential_ref, file_path, ssl_json, read_only_default, timeout_ms, max_rows, last_connected_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, engine=excluded.engine, host=excluded.host, port=excluded.port,
           database_name=excluded.database_name, schema_name=excluded.schema_name, username=excluded.username,
           credential_ref=excluded.credential_ref, file_path=excluded.file_path, ssl_json=excluded.ssl_json,
           read_only_default=excluded.read_only_default, timeout_ms=excluded.timeout_ms, max_rows=excluded.max_rows,
           last_connected_at=COALESCE(excluded.last_connected_at, connection_profiles.last_connected_at),
           updated_at=excluded.updated_at`
      )
      .run(
        p.id,
        p.name,
        p.engine,
        p.host ?? null,
        p.port ?? null,
        p.database ?? null,
        p.schema ?? null,
        p.username ?? null,
        p.credentialRef ?? null,
        p.filePath ?? null,
        p.ssl ? JSON.stringify(p.ssl) : null,
        p.readOnlyDefault ? 1 : 0,
        p.timeoutMs,
        p.maxRows,
        p.lastConnectedAt ?? null,
        p.createdAt,
        p.updatedAt
      );
    return p;
  }

  public touchProfileConnected(id: string): void {
    this.db
      .prepare('UPDATE connection_profiles SET last_connected_at = ?, updated_at = ? WHERE id = ?')
      .run(Date.now(), Date.now(), id);
  }

  public deleteProfile(id: string): boolean {
    const res = this.db.prepare('DELETE FROM connection_profiles WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // --- Model Installations ---
  public listInstallations(): ModelInstallation[] {
    const rows = this.db.prepare('SELECT * FROM model_installations ORDER BY installed_at DESC').all();
    return rows.map((r) => ({
      id: r.id,
      modelId: r.model_id,
      variantId: r.variant_id,
      name: r.name,
      publisher: r.publisher ?? undefined,
      parameterCount: r.parameter_count ?? undefined,
      architecture: r.architecture ?? undefined,
      license: r.license ?? undefined,
      localPath: r.local_path,
      sizeBytes: r.size_bytes,
      installedAt: r.installed_at,
      isLoaded: Boolean(r.is_loaded),
      format: r.format,
      quantization: r.quantization,
      contextLength: r.context_length,
      verifiedCapabilities: r.verified_capabilities_json ? JSON.parse(r.verified_capabilities_json) : undefined,
    }));
  }

  public getInstallation(id: string): ModelInstallation | null {
    return this.listInstallations().find((i) => i.id === id) || null;
  }

  public upsertInstallation(inst: ModelInstallation): void {
    this.db
      .prepare(
        `INSERT INTO model_installations (id, model_id, variant_id, name, publisher, parameter_count, architecture, license, local_path, size_bytes, installed_at, is_loaded, format, quantization, context_length, verified_capabilities_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, publisher=excluded.publisher, parameter_count=excluded.parameter_count,
           architecture=excluded.architecture, license=excluded.license, local_path=excluded.local_path,
           size_bytes=excluded.size_bytes, is_loaded=excluded.is_loaded, quantization=excluded.quantization,
           context_length=excluded.context_length, verified_capabilities_json=excluded.verified_capabilities_json`
      )
      .run(
        inst.id,
        inst.modelId,
        inst.variantId,
        inst.name,
        inst.publisher ?? null,
        inst.parameterCount ?? null,
        inst.architecture ?? null,
        inst.license ?? null,
        inst.localPath,
        inst.sizeBytes,
        inst.installedAt,
        inst.isLoaded ? 1 : 0,
        inst.format,
        inst.quantization,
        inst.contextLength,
        inst.verifiedCapabilities ? JSON.stringify(inst.verifiedCapabilities) : null
      );
  }

  public setLoadedInstallation(id: string | null): void {
    this.db.prepare('UPDATE model_installations SET is_loaded = 0').run();
    if (id) {
      this.db.prepare('UPDATE model_installations SET is_loaded = 1 WHERE id = ?').run(id);
    }
  }

  public deleteInstallation(id: string): void {
    this.db.prepare('DELETE FROM model_installations WHERE id = ?').run(id);
  }

  // --- Inference Providers ---
  public listProviders(): InferenceProviderConfig[] {
    const rows = this.db.prepare('SELECT * FROM inference_providers ORDER BY created_at ASC').all();
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      baseUrl: r.base_url ?? undefined,
      modelName: r.model_name ?? undefined,
      enabled: Boolean(r.enabled),
      isDefault: Boolean(r.is_default),
      allowSchemaTransmission: Boolean(r.allow_schema_transmission),
      credentialRef: r.credential_ref ?? undefined,
      hasApiKey: Boolean(r.credential_ref),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public upsertProvider(p: InferenceProviderConfig): InferenceProviderConfig {
    if (p.isDefault) {
      this.db.prepare('UPDATE inference_providers SET is_default = 0').run();
    }
    this.db
      .prepare(
        `INSERT INTO inference_providers (id, name, kind, base_url, model_name, enabled, is_default, allow_schema_transmission, credential_ref, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, kind=excluded.kind, base_url=excluded.base_url, model_name=excluded.model_name,
           enabled=excluded.enabled, is_default=excluded.is_default,
           allow_schema_transmission=excluded.allow_schema_transmission, credential_ref=excluded.credential_ref,
           updated_at=excluded.updated_at`
      )
      .run(
        p.id,
        p.name,
        p.kind,
        p.baseUrl ?? null,
        p.modelName ?? null,
        p.enabled ? 1 : 0,
        p.isDefault ? 1 : 0,
        p.allowSchemaTransmission ? 1 : 0,
        p.credentialRef ?? null,
        p.createdAt,
        p.updatedAt
      );
    return p;
  }

  public deleteProvider(id: string): boolean {
    if (id === 'local_llama') return false;
    return this.db.prepare('DELETE FROM inference_providers WHERE id = ?').run(id).changes > 0;
  }

  // --- Query History ---
  public listHistory(opts?: { search?: string; limit?: number; onlyFavorites?: boolean }): QueryHistoryEntry[] {
    const clauses: string[] = [];
    const params: any[] = [];
    if (opts?.onlyFavorites) clauses.push('favorite = 1');
    if (opts?.search?.trim()) {
      clauses.push('(LOWER(sql_text) LIKE ? OR LOWER(COALESCE(natural_language, \'\')) LIKE ? OR LOWER(connection_label) LIKE ?)');
      const q = `%${opts.search.trim().toLowerCase()}%`;
      params.push(q, q, q);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = opts?.limit ?? 200;
    const rows = this.db
      .prepare(`SELECT * FROM query_history ${where} ORDER BY pinned DESC, created_at DESC LIMIT ?`)
      .all(...params, limit);

    return rows.map((r) => ({
      id: r.id,
      connectionId: r.connection_id ?? undefined,
      connectionLabel: r.connection_label,
      engine: r.engine,
      naturalLanguage: r.natural_language ?? undefined,
      sql: r.sql_text,
      validationStatus: r.validation_status,
      executionStatus: r.execution_status,
      durationMs: r.duration_ms,
      rowCount: r.row_count,
      modelUsed: r.model_used ?? undefined,
      errorMessage: r.error_message ?? undefined,
      pinned: Boolean(r.pinned),
      favorite: Boolean(r.favorite),
      collectionName: r.collection_name ?? undefined,
      createdAt: r.created_at,
    }));
  }

  public addHistory(entry: QueryHistoryEntry): QueryHistoryEntry {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO query_history (id, connection_id, connection_label, engine, natural_language, sql_text, validation_status, execution_status, duration_ms, row_count, model_used, error_message, pinned, favorite, collection_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.connectionId ?? null,
        entry.connectionLabel,
        entry.engine,
        entry.naturalLanguage ?? null,
        entry.sql,
        entry.validationStatus,
        entry.executionStatus,
        entry.durationMs,
        entry.rowCount,
        entry.modelUsed ?? null,
        entry.errorMessage ?? null,
        entry.pinned ? 1 : 0,
        entry.favorite ? 1 : 0,
        entry.collectionName ?? null,
        entry.createdAt
      );
    return entry;
  }

  public toggleHistoryPin(id: string, field: 'pinned' | 'favorite'): QueryHistoryEntry | null {
    const col = field === 'pinned' ? 'pinned' : 'favorite';
    this.db.prepare(`UPDATE query_history SET ${col} = CASE WHEN ${col} = 1 THEN 0 ELSE 1 END WHERE id = ?`).run(id);
    return this.listHistory({ limit: 500 }).find((h) => h.id === id) || null;
  }

  public deleteHistory(opts: { id?: string; olderThanDays?: number }): number {
    if (opts.id) {
      return this.db.prepare('DELETE FROM query_history WHERE id = ?').run(opts.id).changes;
    }
    if (opts.olderThanDays !== undefined) {
      const cutoff = Date.now() - opts.olderThanDays * 86400_000;
      return this.db.prepare('DELETE FROM query_history WHERE created_at < ? AND pinned = 0').run(cutoff).changes;
    }
    return this.db.prepare('DELETE FROM query_history WHERE pinned = 0').run().changes;
  }

  // --- Saved Scripts ---
  public listScripts(): SavedSqlScript[] {
    return this.db
      .prepare('SELECT * FROM saved_scripts ORDER BY pinned DESC, updated_at DESC')
      .all()
      .map((r) => ({
        id: r.id,
        title: r.title,
        sql: r.sql_text,
        connectionId: r.connection_id ?? undefined,
        engine: r.engine ?? undefined,
        collectionName: r.collection_name ?? undefined,
        pinned: Boolean(r.pinned),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  public saveScript(s: SavedSqlScript): SavedSqlScript {
    this.db
      .prepare(
        `INSERT INTO saved_scripts (id, title, sql_text, connection_id, engine, collection_name, pinned, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title=excluded.title, sql_text=excluded.sql_text, connection_id=excluded.connection_id,
           engine=excluded.engine, collection_name=excluded.collection_name, pinned=excluded.pinned, updated_at=excluded.updated_at`
      )
      .run(
        s.id,
        s.title,
        s.sql,
        s.connectionId ?? null,
        s.engine ?? null,
        s.collectionName ?? null,
        s.pinned ? 1 : 0,
        s.createdAt,
        s.updatedAt
      );
    return s;
  }

  public deleteScript(id: string): boolean {
    return this.db.prepare('DELETE FROM saved_scripts WHERE id = ?').run(id).changes > 0;
  }

  // --- Compiler Sessions ---
  public listSessions(): CompilerSession[] {
    return this.db
      .prepare('SELECT * FROM compiler_sessions ORDER BY updated_at DESC LIMIT 50')
      .all()
      .map((r) => ({
        id: r.id,
        title: r.title,
        connectionId: r.connection_id ?? undefined,
        connectionLabel: r.connection_label ?? undefined,
        engine: r.engine ?? undefined,
        turns: JSON.parse(r.turns_json),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  public saveSession(session: CompilerSession): CompilerSession {
    // Strip bulky row arrays older than the latest turn so storage stays lean
    const compacted = {
      ...session,
      turns: session.turns.map((t, idx) =>
        idx < session.turns.length - 4 && t.compilation?.result?.rows
          ? {
              ...t,
              compilation: {
                ...t.compilation,
                result: { ...t.compilation.result, rows: t.compilation.result.rows.slice(0, 20) },
              },
            }
          : t
      ),
    };
    this.db
      .prepare(
        `INSERT INTO compiler_sessions (id, title, connection_id, connection_label, engine, turns_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title=excluded.title, connection_id=excluded.connection_id, connection_label=excluded.connection_label,
           engine=excluded.engine, turns_json=excluded.turns_json, updated_at=excluded.updated_at`
      )
      .run(
        compacted.id,
        compacted.title,
        compacted.connectionId ?? null,
        compacted.connectionLabel ?? null,
        compacted.engine ?? null,
        JSON.stringify(compacted.turns),
        compacted.createdAt,
        compacted.updatedAt
      );
    return session;
  }

  public deleteSession(id: string): boolean {
    return this.db.prepare('DELETE FROM compiler_sessions WHERE id = ?').run(id).changes > 0;
  }

  // --- Workspaces ---
  public listWorkspaces(): SavedWorkspace[] {
    return this.db
      .prepare('SELECT * FROM workspaces ORDER BY pinned DESC, updated_at DESC')
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        connectionId: r.connection_id ?? undefined,
        activeView: r.active_view,
        openSqlTabs: JSON.parse(r.open_sql_tabs_json),
        compilerSessionId: r.compiler_session_id ?? undefined,
        pinned: Boolean(r.pinned),
        updatedAt: r.updated_at,
      }));
  }

  public saveWorkspace(w: SavedWorkspace): SavedWorkspace {
    this.db
      .prepare(
        `INSERT INTO workspaces (id, name, connection_id, active_view, open_sql_tabs_json, compiler_session_id, pinned, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, connection_id=excluded.connection_id, active_view=excluded.active_view,
           open_sql_tabs_json=excluded.open_sql_tabs_json, compiler_session_id=excluded.compiler_session_id,
           pinned=excluded.pinned, updated_at=excluded.updated_at`
      )
      .run(
        w.id,
        w.name,
        w.connectionId ?? null,
        w.activeView,
        JSON.stringify(w.openSqlTabs),
        w.compilerSessionId ?? null,
        w.pinned ? 1 : 0,
        w.updatedAt
      );
    return w;
  }

  public deleteWorkspace(id: string): boolean {
    return this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(id).changes > 0;
  }

  // --- Saved Charts ---
  public listCharts(): SavedChartConfig[] {
    return this.db
      .prepare('SELECT * FROM saved_charts ORDER BY updated_at DESC')
      .all()
      .map((r) => ({
        id: r.id,
        title: r.title,
        connectionId: r.connection_id ?? undefined,
        sql: r.sql_text,
        chartType: r.chart_type,
        xColumn: r.x_column ?? undefined,
        yColumns: JSON.parse(r.y_columns_json),
        aggregation: r.aggregation ?? undefined,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  public saveChart(c: SavedChartConfig): SavedChartConfig {
    this.db
      .prepare(
        `INSERT INTO saved_charts (id, title, connection_id, sql_text, chart_type, x_column, y_columns_json, aggregation, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title=excluded.title, connection_id=excluded.connection_id, sql_text=excluded.sql_text,
           chart_type=excluded.chart_type, x_column=excluded.x_column, y_columns_json=excluded.y_columns_json,
           aggregation=excluded.aggregation, updated_at=excluded.updated_at`
      )
      .run(
        c.id,
        c.title,
        c.connectionId ?? null,
        c.sql,
        c.chartType,
        c.xColumn ?? null,
        JSON.stringify(c.yColumns),
        c.aggregation ?? null,
        c.createdAt,
        c.updatedAt
      );
    return c;
  }

  public deleteChart(id: string): boolean {
    return this.db.prepare('DELETE FROM saved_charts WHERE id = ?').run(id).changes > 0;
  }

  // --- Pipelines ---
  public listPipelines(): DataPipelineDefinition[] {
    return this.db
      .prepare('SELECT * FROM pipelines ORDER BY updated_at DESC')
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description ?? undefined,
        nodes: JSON.parse(r.nodes_json),
        edges: JSON.parse(r.edges_json),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  public savePipeline(p: DataPipelineDefinition): DataPipelineDefinition {
    this.db
      .prepare(
        `INSERT INTO pipelines (id, name, description, nodes_json, edges_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, description=excluded.description, nodes_json=excluded.nodes_json,
           edges_json=excluded.edges_json, updated_at=excluded.updated_at`
      )
      .run(p.id, p.name, p.description ?? null, JSON.stringify(p.nodes), JSON.stringify(p.edges), p.createdAt, p.updatedAt);
    return p;
  }

  public deletePipeline(id: string): boolean {
    return this.db.prepare('DELETE FROM pipelines WHERE id = ?').run(id).changes > 0;
  }

  // --- Audit Logs ---
  public addAuditLog(entry: AuditLogEntry): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, timestamp, connection_id, engine, sql_text, statement_category, decision, reason, affected_rows)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.timestamp,
        entry.connectionId ?? null,
        entry.engine,
        entry.sql,
        entry.statementCategory,
        entry.decision,
        entry.reason ?? null,
        entry.affectedRows ?? null
      );
  }

  public listAuditLogs(limit = 200): AuditLogEntry[] {
    return this.db
      .prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?')
      .all(limit)
      .map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        connectionId: r.connection_id ?? undefined,
        engine: r.engine,
        sql: r.sql_text,
        statementCategory: r.statement_category,
        decision: r.decision,
        reason: r.reason ?? undefined,
        affectedRows: r.affected_rows ?? undefined,
      }));
  }

  // --- Settings ---
  public getSetting<T = unknown>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key);
    if (!row) return undefined;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return undefined;
    }
  }

  public setSetting(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`
      )
      .run(key, JSON.stringify(value), Date.now());
  }

  public getAllSettings(): Record<string, unknown> {
    const rows = this.db.prepare('SELECT key, value_json FROM settings').all();
    const out: Record<string, unknown> = {};
    for (const r of rows) {
      try {
        out[r.key] = JSON.parse(r.value_json);
      } catch {}
    }
    return out;
  }

  public getRoutingPolicy(): RoutingPolicy {
    return (
      this.getSetting<RoutingPolicy>('routing_policy') || {
        mode: 'adaptive',
        preferLowMemory: false,
        avoidUnnecessaryReloads: true,
      }
    );
  }

  // --- Visual Analytics Studio Persistence ---
  public listStudioDashboards(): Array<{ id: string; name: string; project: any; updatedAt: number }> {
    return this.db
      .prepare('SELECT * FROM studio_dashboards ORDER BY updated_at DESC')
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        project: JSON.parse(r.project_json),
        updatedAt: r.updated_at,
      }));
  }

  public saveStudioDashboard(id: string, name: string, project: any, versionLabel?: string): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO studio_dashboards (id, name, project_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, project_json=excluded.project_json, updated_at=excluded.updated_at`
      )
      .run(id, name, JSON.stringify(project), now);

    if (versionLabel) {
      this.db
        .prepare('INSERT INTO studio_versions (id, dashboard_id, label, project_json, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(`ver_${now}_${Math.random().toString(36).slice(2, 6)}`, id, versionLabel, JSON.stringify(project), now);
    }
  }

  public deleteStudioDashboard(id: string): boolean {
    this.db.prepare('DELETE FROM studio_versions WHERE dashboard_id = ?').run(id);
    return this.db.prepare('DELETE FROM studio_dashboards WHERE id = ?').run(id).changes > 0;
  }

  public listStudioVersions(dashboardId: string): Array<{ id: string; label: string; project: any; createdAt: number }> {
    return this.db
      .prepare('SELECT * FROM studio_versions WHERE dashboard_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(dashboardId)
      .map((r) => ({
        id: r.id,
        label: r.label,
        project: JSON.parse(r.project_json),
        createdAt: r.created_at,
      }));
  }

  public listStudioSemanticModels(): any[] {
    return this.db
      .prepare('SELECT * FROM studio_semantic_models ORDER BY updated_at DESC')
      .all()
      .map((r) => JSON.parse(r.model_json));
  }

  public saveStudioSemanticModel(model: { id: string; connectionId?: string; name: string }): void {
    this.db
      .prepare(
        `INSERT INTO studio_semantic_models (id, connection_id, name, model_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET connection_id=excluded.connection_id, name=excluded.name, model_json=excluded.model_json, updated_at=excluded.updated_at`
      )
      .run(model.id, model.connectionId ?? null, model.name, JSON.stringify(model), Date.now());
  }

  public listStudioDatasets(): Array<{
    id: string;
    name: string;
    sourceType: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
    prepSteps: any[];
    rowCount: number;
    updatedAt: number;
  }> {
    return this.db
      .prepare('SELECT * FROM studio_datasets ORDER BY updated_at DESC')
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        sourceType: r.source_type,
        columns: JSON.parse(r.columns_json),
        rows: JSON.parse(r.rows_json),
        prepSteps: JSON.parse(r.prep_steps_json),
        rowCount: r.row_count,
        updatedAt: r.updated_at,
      }));
  }

  public saveStudioDataset(d: {
    id: string;
    name: string;
    sourceType: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
    prepSteps: any[];
    rowCount: number;
  }): void {
    const cappedRows = d.rows.slice(0, 15000);
    this.db
      .prepare(
        `INSERT INTO studio_datasets (id, name, source_type, columns_json, rows_json, prep_steps_json, row_count, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, source_type=excluded.source_type, columns_json=excluded.columns_json,
           rows_json=excluded.rows_json, prep_steps_json=excluded.prep_steps_json, row_count=excluded.row_count, updated_at=excluded.updated_at`
      )
      .run(
        d.id,
        d.name,
        d.sourceType,
        JSON.stringify(d.columns),
        JSON.stringify(cappedRows),
        JSON.stringify(d.prepSteps || []),
        d.rowCount,
        Date.now()
      );
  }

  public deleteStudioDataset(id: string): boolean {
    return this.db.prepare('DELETE FROM studio_datasets WHERE id = ?').run(id).changes > 0;
  }

  public listStudioAssets(kind?: 'component' | 'theme'): Array<{ id: string; kind: string; name: string; payload: any; updatedAt: number }> {
    const rows = kind
      ? this.db.prepare('SELECT * FROM studio_assets WHERE kind = ? ORDER BY updated_at DESC').all(kind)
      : this.db.prepare('SELECT * FROM studio_assets ORDER BY updated_at DESC').all();
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      name: r.name,
      payload: JSON.parse(r.payload_json),
      updatedAt: r.updated_at,
    }));
  }

  public saveStudioAsset(id: string, kind: 'component' | 'theme', name: string, payload: unknown): void {
    this.db
      .prepare(
        `INSERT INTO studio_assets (id, kind, name, payload_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, name=excluded.name, payload_json=excluded.payload_json, updated_at=excluded.updated_at`
      )
      .run(id, kind, name, JSON.stringify(payload), Date.now());
  }

  public deleteStudioAsset(id: string): boolean {
    return this.db.prepare('DELETE FROM studio_assets WHERE id = ?').run(id).changes > 0;
  }
}

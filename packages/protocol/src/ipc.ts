import type {
  AuditLogEntry,
  ChatCompletionRequest,
  ChatCompletionResponse,
  CompilationResult,
  CompilerSession,
  DataPipelineDefinition,
  DiscoveredDatabase,
  DownloadProgress,
  ExplainPlanResult,
  HardwareProfile,
  InferenceProviderConfig,
  Model,
  ModelCapabilityTag,
  ModelInstallation,
  OptimizationRecommendation,
  PipelineRunResult,
  QueryHistoryEntry,
  RoutingPolicy,
  RuntimeInstance,
  SavedChartConfig,
  SavedConnectionProfile,
  SavedSqlScript,
  SavedWorkspace,
  SchemaSnapshot,
  SecurityVerdict,
  SqlConnectResult,
  SqlConnectionConfig,
  SqlEngineType,
  SqlQueryResult,
  StructuredLog,
  SystemMetricSample,
} from '@geckoql/shared';
import type {
  BrandTheme,
  DashboardProject,
  SemanticModel,
  VisualSpec,
  VisualTransformStep,
} from '@geckoql/analytics-studio';

export interface GeckoValidationSuiteResult {
  suite: string;
  status: 'passed' | 'failed' | 'not_run';
  durationMs: number;
  summary: string;
  rawOutput: string;
  ranAt?: number;
}

export interface GeckoValidationSnapshot {
  geckoRepoDir: string;
  geckoBinaryPath: string | null;
  asanBuilt: boolean;
  hardwareRaw: string;
  ctestSummary?: GeckoValidationSuiteResult;
  asanSummary?: GeckoValidationSuiteResult;
  kernelBench: unknown;
  refCompare: unknown;
  realBench: unknown;
  sqlEval: unknown;
  compatibilityMatrix: Array<{
    architecture: string;
    quantizations: string;
    status: 'verified' | 'experimental' | 'unsupported';
    notes: string;
  }>;
  errorLogs: string[];
  generatedAt: number;
}

export interface IPCRoutes {
  // App & Dialogs
  'app:get-info': {
    request: void;
    response: { version: string; homeDir: string; modelsDir: string; platform: string };
  };
  'app:select-directory': { request: { defaultPath?: string }; response: string | null };
  'app:select-file': {
    request: { title?: string; filters?: Array<{ name: string; extensions: string[] }> };
    response: string | null;
  };
  'app:save-file': {
    request: { title?: string; defaultName?: string; content: string; filters?: Array<{ name: string; extensions: string[] }> };
    response: string | null;
  };
  'app:open-external': { request: { url: string }; response: void };

  // Hardware & Monitoring
  'hardware:scan': { request: void; response: HardwareProfile };
  'metrics:current': { request: void; response: SystemMetricSample };
  'logs:list': { request: { limit?: number }; response: StructuredLog[] };
  'logs:clear': { request: void; response: boolean };

  // Database Connectivity & Schema Intelligence
  'db:discover': { request: void; response: DiscoveredDatabase[] };
  'db:connect': { request: SqlConnectionConfig; response: SqlConnectResult };
  'db:disconnect': { request: { connectionId: string }; response: boolean };
  'db:list-profiles': { request: void; response: SavedConnectionProfile[] };
  'db:save-profile': {
    request: { config: SqlConnectionConfig };
    response: SavedConnectionProfile;
  };
  'db:delete-profile': { request: { id: string }; response: boolean };
  'db:get-schema': {
    request: { config: SqlConnectionConfig; forceRefresh?: boolean };
    response: SchemaSnapshot;
  };
  'db:inspect-sql': {
    request: { sql: string; engine: SqlEngineType; readOnly: boolean };
    response: SecurityVerdict;
  };
  'db:execute-object': {
    request: { config: SqlConnectionConfig; sql: string; kind: 'procedure' | 'trigger' | 'cursor'; readOnly: boolean; confirmed: boolean };
    response: SqlQueryResult;
  };
  'db:execute': {
    request: {
      config: SqlConnectionConfig;
      query: string;
      params?: unknown[];
      readOnly?: boolean;
      confirmedDestructive?: boolean;
      queryId?: string;
    };
    response: SqlQueryResult;
  };
  'db:cancel': { request: { queryId: string }; response: boolean };
  'db:running-queries': {
    request: void;
    response: Array<{ queryId: string; connectionLabel: string; sql: string; startedAt: number }>;
  };
  'db:explain': {
    request: { config: SqlConnectionConfig; query: string };
    response: ExplainPlanResult;
  };
  'db:preview-affected': {
    request: { config: SqlConnectionConfig; sql: string };
    response: { estimatedCount?: number; sampleRows: Array<Record<string, unknown>>; note: string };
  };
  'db:begin-tx': { request: { config: SqlConnectionConfig }; response: { txId: string } };
  'db:commit-tx': { request: { txId: string }; response: boolean };
  'db:rollback-tx': { request: { txId: string }; response: boolean };
  'db:start-local-service': {
    request: { engine: 'postgres' | 'mysql' | 'mariadb' };
    response: { success: boolean; message: string };
  };
  'db:stop-local-service': {
    request: { engine: 'postgres' | 'mysql' | 'mariadb' | 'mssql' };
    response: { success: boolean; message: string };
  };

  // AI SQL Compiler & Optimization
  'compiler:compile': {
    request: {
      naturalLanguage: string;
      config: SqlConnectionConfig;
      previousTurns?: Array<{ userText: string; sql: string; tableName?: string; rowCount?: number }>;
      previousSql?: string;
      modelOverride?: string;
      providerId?: string;
      readOnly?: boolean;
      autoExecute?: boolean;
    };
    response: CompilationResult;
  };
  'compiler:fix-sql': {
    request: {
      config: SqlConnectionConfig;
      question: string;
      failedSql: string;
      errorMessage: string;
      modelOverride?: string;
      providerId?: string;
    };
    response: { fixedSql: string; explanation?: string; validationIssues: string[] };
  };
  'compiler:explain-sql': {
    request: {
      config: SqlConnectionConfig;
      sql: string;
      providerId?: string;
    };
    response: { explanation: string };
  };
  'compiler:optimize-sql': {
    request: {
      config: SqlConnectionConfig;
      sql: string;
      providerId?: string;
    };
    response: {
      explain: ExplainPlanResult;
      recommendations: OptimizationRecommendation[];
    };
  };

  // Models, Downloads & Local Inference Runtime
  'models:list-catalog': { request: void; response: Model[] };
  'models:list-installed': { request: void; response: ModelInstallation[] };
  'models:search-hf': { request: { query: string; limit?: number }; response: Model[] };
  'models:download': {
    request: { modelId: string; variantId: string; downloadUrl?: string; name?: string; sizeBytes?: number };
    response: { downloadId: string };
  };
  'models:pause-download': { request: { downloadId: string }; response: boolean };
  'models:cancel-download': { request: { downloadId: string }; response: boolean };
  'models:active-downloads': { request: void; response: DownloadProgress[] };
  'models:import-gguf': { request: void; response: ModelInstallation | null };
  'models:delete': { request: { installationId: string }; response: boolean };
  'models:set-storage-dir': { request: { dir: string }; response: string };
  'models:record-capability': {
    request: {
      installationId: string;
      capability: ModelCapabilityTag;
      verified: boolean;
      score?: number;
      tokensPerSec?: number;
    };
    response: ModelInstallation | null;
  };

  // Runtime & Inference
  'runtime:status': {
    request: void;
    response: {
      binaryInstalled: boolean;
      binaryPath?: string | null;
      instance?: RuntimeInstance;
    };
  };
  'runtime:install': { request: void; response: { success: boolean; path?: string; error?: string } };
  'runtime:start': {
    request: {
      installationId: string;
      engine?: 'local_llama' | 'local_gecko';
      contextSize?: number;
      threads?: number;
      gpuLayers?: number;
      lowMemoryMode?: boolean;
    };
    response: RuntimeInstance;
  };
  'runtime:stop': { request: void; response: boolean };
  'inference:chat': {
    request: {
      request: ChatCompletionRequest;
      providerId?: string;
      containsSchemaContext?: boolean;
      requestId?: string;
    };
    response: ChatCompletionResponse;
  };
  'inference:abort': { request: { requestId?: string }; response: boolean };

  // Providers & Routing Policy
  'providers:list': { request: void; response: InferenceProviderConfig[] };
  'providers:save': {
    request: { provider: InferenceProviderConfig; apiKey?: string };
    response: InferenceProviderConfig;
  };
  'providers:delete': { request: { id: string }; response: boolean };
  'providers:test': {
    request: { id: string };
    response: { ok: boolean; models?: string[]; message: string };
  };
  'routing:get': { request: void; response: RoutingPolicy };
  'routing:set': { request: RoutingPolicy; response: RoutingPolicy };

  // History, Scripts, Sessions, Workspaces, Charts & Pipelines
  'history:list': { request: { search?: string; limit?: number; onlyFavorites?: boolean }; response: QueryHistoryEntry[] };
  'history:add': { request: QueryHistoryEntry; response: QueryHistoryEntry };
  'history:toggle-pin': { request: { id: string; field: 'pinned' | 'favorite' }; response: QueryHistoryEntry | null };
  'history:delete': { request: { id?: string; olderThanDays?: number }; response: number };
  'scripts:list': { request: void; response: SavedSqlScript[] };
  'scripts:save': { request: SavedSqlScript; response: SavedSqlScript };
  'scripts:delete': { request: { id: string }; response: boolean };
  'sessions:list': { request: void; response: CompilerSession[] };
  'sessions:save': { request: CompilerSession; response: CompilerSession };
  'sessions:delete': { request: { id: string }; response: boolean };
  'workspaces:list': { request: void; response: SavedWorkspace[] };
  'workspaces:save': { request: SavedWorkspace; response: SavedWorkspace };
  'workspaces:delete': { request: { id: string }; response: boolean };
  'charts:list': { request: void; response: SavedChartConfig[] };
  'charts:save': { request: SavedChartConfig; response: SavedChartConfig };
  'charts:delete': { request: { id: string }; response: boolean };
  'pipelines:list': { request: void; response: DataPipelineDefinition[] };
  'pipelines:save': { request: DataPipelineDefinition; response: DataPipelineDefinition };
  'pipelines:delete': { request: { id: string }; response: boolean };
  'pipelines:run': {
    request: { pipeline: DataPipelineDefinition; dryRun: boolean; approvedDestructive?: boolean };
    response: PipelineRunResult;
  };
  'pipelines:cancel': { request: { runId: string }; response: boolean };
  'audit:list': { request: { limit?: number }; response: AuditLogEntry[] };

  // Settings
  'settings:get-all': { request: void; response: Record<string, unknown> };
  'settings:set': { request: { key: string; value: unknown }; response: boolean };
  'data:import-preview': {
    request: { filePath: string };
    response: { format: 'csv' | 'json' | 'xlsx' | 'sql'; columns: string[]; rows: Array<Record<string, unknown>>; sqlText?: string; totalRows: number };
  };

  // Gecko Inference Engine Validation Dashboard
  'gecko:validation-snapshot': {
    request: void;
    response: GeckoValidationSnapshot;
  };
  'gecko:run-validation-suite': {
    request: { suite: 'ctest' | 'asan' | 'kernel_bench' | 'ref_compare' | 'real_bench' | 'sql_eval' | 'all' };
    response: { result: GeckoValidationSuiteResult; snapshot: GeckoValidationSnapshot };
  };
  'gecko:export-validation-report': {
    request: { format: 'json' | 'csv' | 'html'; snapshot: GeckoValidationSnapshot };
    response: { savedPath: string | null };
  };

  // Next-Generation Visual Analytics Studio
  'studio:list-dashboards': {
    request: void;
    response: Array<{ id: string; name: string; project: DashboardProject; updatedAt: number }>;
  };
  'studio:save-dashboard': {
    request: { project: DashboardProject; versionLabel?: string };
    response: boolean;
  };
  'studio:delete-dashboard': { request: { id: string }; response: boolean };
  'studio:list-versions': {
    request: { dashboardId: string };
    response: Array<{ id: string; label: string; project: DashboardProject; createdAt: number }>;
  };
  'studio:list-semantic': { request: void; response: SemanticModel[] };
  'studio:save-semantic': { request: SemanticModel; response: boolean };
  'studio:list-datasets': {
    request: void;
    response: Array<{
      id: string;
      name: string;
      sourceType: string;
      columns: string[];
      rows: Array<Record<string, unknown>>;
      prepSteps: VisualTransformStep[];
      rowCount: number;
      updatedAt: number;
    }>;
  };
  'studio:save-dataset': {
    request: {
      id: string;
      name: string;
      sourceType: string;
      columns: string[];
      rows: Array<Record<string, unknown>>;
      prepSteps: VisualTransformStep[];
      rowCount: number;
    };
    response: boolean;
  };
  'studio:delete-dataset': { request: { id: string }; response: boolean };
  'studio:import-dataset': {
    request: { filePath?: string };
    response: {
      id: string;
      name: string;
      sourceType: string;
      columns: string[];
      rows: Array<Record<string, unknown>>;
      rowCount: number;
    } | null;
  };
  'studio:list-assets': {
    request: { kind?: 'component' | 'theme' };
    response: Array<{ id: string; kind: string; name: string; payload: VisualSpec | BrandTheme; updatedAt: number }>;
  };
  'studio:save-asset': {
    request: { id: string; kind: 'component' | 'theme'; name: string; payload: unknown };
    response: boolean;
  };
  'studio:delete-asset': { request: { id: string }; response: boolean };
  'studio:export-binary': {
    request: { defaultName: string; base64Data: string; filters: Array<{ name: string; extensions: string[] }> };
    response: string | null;
  };
  'studio:export-pdf': {
    request: { defaultName: string; htmlContent: string };
    response: string | null;
  };
  'studio:ai-analyze': {
    request: {
      prompt: string;
      config?: SqlConnectionConfig;
      currentSpec?: VisualSpec;
      datasetColumns?: string[];
      datasetSampleRows?: Array<Record<string, unknown>>;
      providerId?: string;
      modelOverride?: string;
    };
    response: {
      sql?: string;
      result?: SqlQueryResult;
      recommendedSpec: VisualSpec;
      explanation: string;
      followUpSuggestions: string[];
    };
  };
}

export interface IPCEvents {
  'metrics:update': SystemMetricSample;
  'logs:new': StructuredLog;
  'runtime:state-changed': { instance?: RuntimeInstance };
  'download:progress': DownloadProgress;
  'inference:chunk': { requestId: string; chunk: ChatCompletionResponse };
  'models:updated': void;
}

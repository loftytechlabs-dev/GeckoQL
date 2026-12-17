export type SystemPlatform = 'darwin' | 'win32' | 'linux';
export type Architecture = 'arm64' | 'x64' | 'ia32';
export type GPUBackend = 'metal' | 'cuda' | 'rocm' | 'vulkan' | 'cpu';

export interface CPUInfo {
  model: string;
  architecture: Architecture;
  physicalCores: number;
  logicalThreads: number;
  baseFrequencyHz?: number;
}

export interface MemoryInfo {
  totalBytes: number;
  availableBytes: number;
  usedBytes: number;
}

export interface GPUInfo {
  vendor: string;
  model: string;
  vramBytes?: number;
  driverVersion?: string;
  backend: GPUBackend;
  isIntegrated: boolean;
}

export interface DiskInfo {
  mount: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
}

export interface HardwareProfile {
  platform: SystemPlatform;
  osRelease: string;
  hostname: string;
  cpu: CPUInfo;
  memory: MemoryInfo;
  gpus: GPUInfo[];
  primaryGPU?: GPUInfo;
  disks: DiskInfo[];
  detectedAt: number;
}

export interface SystemMetricSample {
  timestamp: number;
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  gpuUtilizationPercent?: number | null;
  gpuMemoryUsedBytes?: number | null;
  activeRequests: number;
  tokensPerSecond: number;
  latencyMs: number;
  activeConnections?: number;
  runningQueries?: number;
}

export interface StructuredLog {
  id: string;
  timestamp: number;
  level: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
  source: string;
  message: string;
  metadata?: Record<string, unknown>;
}

// --- Database Engines & Connectivity ---
export type SqlEngineType =
  | 'sqlite'
  | 'postgres'
  | 'mysql'
  | 'mariadb'
  | 'mssql'
  | 'duckdb'
  | 'loftydb';

export interface SqlSslConfig {
  enabled: boolean;
  rejectUnauthorized?: boolean;
  caPath?: string;
}

export interface SqlConnectionConfig {
  id?: string;
  name?: string;
  engine: SqlEngineType;
  host?: string;
  port?: number;
  database?: string;
  schema?: string;
  username?: string;
  password?: string;
  credentialRef?: string;
  filePath?: string;
  ssl?: SqlSslConfig;
  allowPublicKeyRetrieval?: boolean;
  readOnlyDefault?: boolean;
  timeoutMs?: number;
  maxRows?: number;
}

export interface SavedConnectionProfile {
  id: string;
  name: string;
  engine: SqlEngineType;
  host?: string;
  port?: number;
  database?: string;
  schema?: string;
  username?: string;
  credentialRef?: string;
  filePath?: string;
  ssl?: SqlSslConfig;
  allowPublicKeyRetrieval?: boolean;
  readOnlyDefault: boolean;
  timeoutMs: number;
  maxRows: number;
  lastConnectedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface DiscoveredDatabase {
  id: string;
  name: string;
  engine: SqlEngineType;
  source: string;
  status: 'online' | 'available' | 'file' | 'unavailable';
  host?: string;
  port?: number;
  filePath?: string;
  database?: string;
  defaultUser?: string;
  sizeBytes?: number;
  driverAvailable?: boolean;
  note?: string;
}

export interface DatabaseCapabilities {
  transactions: boolean;
  explain: boolean;
  cancellation: boolean;
  parameterized: boolean;
  ssl: boolean;
  ddl: boolean;
  storedProcedures: boolean;
  triggers: boolean;
  schemaSwitch: boolean;
  unsupportedNotes?: string[];
}

export interface SqlTableColumn {
  name: string;
  type: string;
  nullable?: boolean;
  primaryKey?: boolean;
  defaultValue?: string | null;
  isUnique?: boolean;
  autoIncrement?: boolean;
  comment?: string;
}

export interface SqlForeignKey {
  name?: string;
  column: string;
  referencesTable: string;
  referencesColumn: string;
  onUpdate?: string;
  onDelete?: string;
}

export interface SqlIndexInfo {
  name: string;
  unique: boolean;
  columns?: string[];
  type?: string;
}

export interface SqlConstraintInfo {
  name: string;
  type: 'PRIMARY KEY' | 'FOREIGN KEY' | 'UNIQUE' | 'CHECK' | 'NOT NULL';
  definition?: string;
  columns?: string[];
}

export interface SqlTriggerInfo {
  name: string;
  tableName: string;
  timing?: string;
  event?: string;
  statement?: string;
}

export interface SqlProcedureInfo {
  name: string;
  type: 'procedure' | 'function';
  schema?: string;
  returnType?: string;
  language?: string;
}

export interface SqlTableSchema {
  name: string;
  schema?: string;
  type: 'table' | 'view';
  columns: SqlTableColumn[];
  rowCount?: number;
  foreignKeys?: SqlForeignKey[];
  indexes?: SqlIndexInfo[];
  constraints?: SqlConstraintInfo[];
  triggers?: SqlTriggerInfo[];
}

export interface InferredRelationship {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  confidence: number;
  reason: string;
  inferred: true;
}

export interface SchemaSnapshot {
  connectionId: string;
  engine: SqlEngineType;
  targetLabel: string;
  database?: string;
  tables: SqlTableSchema[];
  procedures: SqlProcedureInfo[];
  inferredRelationships: InferredRelationship[];
  supportedFunctions: string[];
  fetchedAt: number;
}

export interface SqlConnectResult {
  connected: boolean;
  connectionId?: string;
  engine: SqlEngineType;
  targetLabel: string;
  availableDatabases?: string[];
  availableSchemas?: string[];
  tables: SqlTableSchema[];
  procedures?: SqlProcedureInfo[];
  capabilities?: DatabaseCapabilities;
  version?: string;
  error?: string;
  errorClassification?: 'auth' | 'network' | 'not_found' | 'driver_missing' | 'ssl' | 'unknown';
}

export type SqlStatementCategory =
  | 'SELECT'
  | 'CTE'
  | 'EXPLAIN'
  | 'SHOW'
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'DDL'
  | 'TRANSACTION'
  | 'OTHER';

export interface SqlQueryResult {
  success: boolean;
  columns: string[];
  columnTypes?: Record<string, string>;
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated?: boolean;
  durationMs: number;
  statementCategory?: SqlStatementCategory;
  affectedObjects?: string[];
  message?: string;
  error?: string;
  errorClassification?: 'syntax' | 'schema' | 'constraint' | 'permission' | 'timeout' | 'cancelled' | 'connection' | 'policy' | 'unknown';
  suggestedCorrection?: string;
}

export interface ExplainPlanResult {
  supported: boolean;
  engine: SqlEngineType;
  rawPlan: string;
  nodes: Array<{
    id: string;
    operation: string;
    relation?: string;
    cost?: string;
    rows?: number;
    detail?: string;
    warning?: 'full_scan' | 'expensive_sort' | 'nested_loop' | 'temp_table';
  }>;
  warnings: string[];
  durationMs: number;
  error?: string;
}

export interface OptimizationRecommendation {
  id: string;
  category: 'index' | 'join' | 'scan' | 'filter' | 'sort' | 'subquery' | 'pagination' | 'simplification';
  severity: 'high' | 'medium' | 'low';
  title: string;
  rationale: string;
  proposedSql?: string;
  requiresApproval: boolean;
}

// --- AI SQL Compiler Pipeline ---
export type CompilerIntentKind =
  | 'retrieve'
  | 'aggregate'
  | 'modify'
  | 'insert'
  | 'delete'
  | 'create_object'
  | 'modify_schema'
  | 'analyze_relationships'
  | 'compare_datasets'
  | 'optimize_query'
  | 'explain_query';

export interface QueryIntent {
  kind: CompilerIntentKind;
  operation: 'list' | 'count' | 'aggregate' | 'ranking' | 'comparison' | 'insert' | 'update' | 'delete' | 'ddl' | 'relationship' | 'optimize' | 'explain';
  entity?: string;
  targetEntities?: string[];
  unresolvedTable?: string;
  metric?: string;
  aggregation?: 'count' | 'sum' | 'avg' | 'min' | 'max';
  groupBy?: string;
  order?: 'asc' | 'desc';
  limit?: number;
  filterValues: string[];
  numericFilters: Array<{ column: string; operator: '!=' | '>' | '<' | '=' | '>=' | '<='; value: number }>;
  textFilters?: Array<{ column: string; operator: '=' | '!=' | 'LIKE'; value: string }>;
  dateFilters?: Array<{ column: string; operator: '>=' | '<=' | '>' | '<' | '='; value: string }>;
  nullFilters?: Array<{ column: string; operator: 'IS NULL' | 'IS NOT NULL' }>;
  duplicateColumn?: string;
  hasUnparsedFilterCue?: boolean;
  tieAware: boolean;
  displayField?: string;
  relatedMetricTable?: string;
  relationship?: string;
  ambiguousReason?: string;
  clarificationPrompt?: string;
}

export interface QueryIR {
  operation: CompilerIntentKind;
  targetTables: string[];
  requiredColumns: Array<{ table: string; column: string; alias?: string }>;
  joins: Array<{
    type: 'INNER' | 'LEFT';
    fromTable: string;
    fromColumn: string;
    toTable: string;
    toColumn: string;
  }>;
  filters: Array<{
    table?: string;
    column: string;
    operator: '=' | '!=' | '>' | '<' | '>=' | '<=' | 'LIKE' | 'IN' | 'IS NULL' | 'IS NOT NULL';
    value?: string | number | boolean | null;
  }>;
  grouping: Array<{ table?: string; column: string }>;
  aggregations: Array<{ fn: 'COUNT' | 'SUM' | 'AVG' | 'MIN' | 'MAX'; column: string; alias: string }>;
  sorting: Array<{ expression: string; direction: 'ASC' | 'DESC' }>;
  limit?: number;
  offset?: number;
  parameters: Array<{ name: string; type: string; value: unknown }>;
  compiledDeterministically: boolean;
}

export type CompilerStageName =
  | 'intent_analysis'
  | 'schema_retrieval'
  | 'query_planning'
  | 'sql_generation'
  | 'sql_parsing'
  | 'schema_validation'
  | 'security_validation'
  | 'dialect_optimization'
  | 'execution_approval'
  | 'database_execution'
  | 'result_interpretation';

export interface CompilerStageTrace {
  stage: CompilerStageName;
  label: string;
  status: 'passed' | 'warning' | 'failed' | 'skipped' | 'awaiting_approval';
  durationMs: number;
  summary: string;
  details?: Record<string, unknown>;
}

export interface SecurityVerdict {
  allowed: boolean;
  requiresConfirmation: boolean;
  readOnlyModeBlocked: boolean;
  statementCategory: SqlStatementCategory;
  isMultiStatement: boolean;
  destructiveKeywords: Array<'DROP' | 'DELETE' | 'TRUNCATE' | 'ALTER' | 'UPDATE'>;
  missingWhereClause: boolean;
  warnings: string[];
  reason?: string;
  previewAffectedSql?: string;
}

export interface CompilationResult {
  id: string;
  naturalLanguage: string;
  engine: SqlEngineType;
  intent: QueryIntent;
  relevantTables: SqlTableSchema[];
  ir: QueryIR;
  sql: string;
  originalSqlBeforeDialect?: string;
  modelUsed?: string;
  providerId?: string;
  validationIssues: string[];
  securityVerdict: SecurityVerdict;
  stages: CompilerStageTrace[];
  totalCompileMs: number;
  clarificationRequired?: string;
  affectedPreview?: {
    estimatedCount?: number;
    sampleRows: Array<Record<string, unknown>>;
    note: string;
  };
  result?: SqlQueryResult;
  explanation?: string;
  suggestedFollowUps: string[];
  repairAttempts: number;
}

// --- Models, Providers, Routing & Runtime ---
export type ModelFormat = 'gguf';
export type ModelQuantization = 'Q4_K_M' | 'Q4_K_S' | 'Q5_K_M' | 'Q8_0' | 'F16' | 'Q3_K_M' | 'Q6_K';
export type ModelCapabilityTag =
  | 'intent_classification'
  | 'sql_generation'
  | 'structured_json'
  | 'query_explanation'
  | 'complex_joins'
  | 'data_analysis'
  | 'query_optimization';

export interface ModelVariant {
  id: string;
  name: string;
  quantization: ModelQuantization;
  format: ModelFormat;
  sizeBytes: number;
  downloadUrl: string;
  sha256?: string;
  contextLength: number;
  estimatedRAMBytes: number;
  estimatedVRAMBytes: number;
  gpuLayers: number;
}

export interface Model {
  id: string;
  name: string;
  publisher: string;
  description: string;
  parameterCount: string;
  architecture?: string;
  license?: string;
  capabilities: ModelCapabilityTag[];
  recommendedForSql?: boolean;
  tags: string[];
  variants: ModelVariant[];
  defaultVariantId: string;
}

export interface ModelInstallation {
  id: string;
  modelId: string;
  variantId: string;
  name: string;
  publisher?: string;
  parameterCount?: string;
  architecture?: string;
  license?: string;
  localPath: string;
  sizeBytes: number;
  installedAt: number;
  isLoaded: boolean;
  format: ModelFormat;
  quantization: ModelQuantization;
  contextLength: number;
  verifiedCapabilities?: Partial<Record<ModelCapabilityTag, {
    verified: boolean;
    score?: number;
    tokensPerSec?: number;
    testedAt: number;
  }>>;
}

export interface DownloadProgress {
  id: string;
  modelId: string;
  variantId: string;
  filename: string;
  status: 'downloading' | 'paused' | 'verifying' | 'completed' | 'cancelled' | 'failed';
  downloadedBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
  estimatedSecondsRemaining?: number;
  error?: string;
  startedAt: number;
  updatedAt: number;
}

export type ServerState = 'STOPPED' | 'STARTING' | 'RUNNING' | 'STOPPING' | 'ERROR' | 'DEGRADED';

export interface RuntimeConfig {
  instanceId: string;
  modelId: string;
  modelName: string;
  modelPath: string;
  port: number;
  contextSize: number;
  gpuLayers: number;
  threads: number;
  flashAttention?: boolean;
  lowMemoryMode?: boolean;
}

export interface RuntimeInstance {
  id: string;
  runtimeId: string;
  pid?: number;
  port: number;
  state: ServerState;
  modelPath: string;
  modelName: string;
  gpuLayersOffloaded: number;
  loadedAt: number;
  memoryRssBytes?: number;
  contextLength?: number;
}

export interface RuntimeHealth {
  isHealthy: boolean;
  state: ServerState;
  modelLoaded: boolean;
  vramUsedBytes?: number;
  ramUsedBytes?: number;
  rssBytes?: number;
  uptimeSeconds?: number;
  error?: string;
}

export type InferenceProviderKind = 'local_gecko' | 'local_llama' | 'zaylo' | 'ollama' | 'openai_compatible';

export interface InferenceProviderConfig {
  id: string;
  name: string;
  kind: InferenceProviderKind;
  baseUrl?: string;
  modelName?: string;
  enabled: boolean;
  isDefault: boolean;
  allowSchemaTransmission: boolean;
  hasApiKey?: boolean;
  credentialRef?: string;
  createdAt: number;
  updatedAt: number;
}

export interface RoutingPolicy {
  mode: 'manual' | 'adaptive';
  simpleTasksModelId?: string;
  complexSqlModelId?: string;
  explanationModelId?: string;
  preferLowMemory: boolean;
  avoidUnnecessaryReloads: boolean;
  maxMemoryBudgetMb?: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  top_p?: number;
  repeat_penalty?: number;
  max_tokens?: number;
  stream?: boolean;
  stop?: string[];
  response_format?: { type: 'json_object' | 'text' };
}

export interface ChatCompletionResponse {
  id: string;
  object: 'chat.completion' | 'chat.completion.chunk';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message?: ChatMessage;
    delta?: Partial<ChatMessage>;
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  timings?: {
    promptMs?: number;
    predictedMs?: number;
    tokensPerSecond?: number;
    timeToFirstTokenMs?: number;
  };
}

// --- History, Workspaces, Scripts, Analytics & Pipelines ---
export interface QueryHistoryEntry {
  id: string;
  connectionId?: string;
  connectionLabel: string;
  engine: SqlEngineType;
  naturalLanguage?: string;
  sql: string;
  validationStatus: 'valid' | 'repaired' | 'rejected' | 'raw';
  executionStatus: 'success' | 'error' | 'cancelled' | 'blocked';
  durationMs: number;
  rowCount: number;
  modelUsed?: string;
  errorMessage?: string;
  pinned?: boolean;
  favorite?: boolean;
  collectionName?: string;
  createdAt: number;
}

export interface SavedSqlScript {
  id: string;
  title: string;
  sql: string;
  connectionId?: string;
  engine?: SqlEngineType;
  collectionName?: string;
  pinned?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CompilerSessionTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  compilation?: CompilationResult;
  createdAt: number;
}

export interface CompilerSession {
  id: string;
  title: string;
  connectionId?: string;
  connectionLabel?: string;
  engine?: SqlEngineType;
  turns: CompilerSessionTurn[];
  createdAt: number;
  updatedAt: number;
}

export interface SavedWorkspace {
  id: string;
  name: string;
  connectionId?: string;
  activeView: string;
  openSqlTabs: Array<{ id: string; title: string; sql: string }>;
  compilerSessionId?: string;
  pinned?: boolean;
  updatedAt: number;
}

export interface SavedChartConfig {
  id: string;
  title: string;
  connectionId?: string;
  sql: string;
  chartType: 'bar' | 'line' | 'area' | 'scatter' | 'histogram' | 'pie' | 'donut' | 'heatmap' | 'kpi' | 'pivot';
  xColumn?: string;
  yColumns: string[];
  aggregation?: 'none' | 'sum' | 'avg' | 'count' | 'min' | 'max';
  createdAt: number;
  updatedAt: number;
}

export type PipelineNodeType =
  | 'db_source'
  | 'csv_source'
  | 'excel_source'
  | 'json_source'
  | 'sql_transform'
  | 'filter'
  | 'join'
  | 'aggregate'
  | 'validate'
  | 'db_destination'
  | 'file_export';

export interface PipelineNodeConfig {
  id: string;
  type: PipelineNodeType;
  label: string;
  position: { x: number; y: number };
  config: Record<string, unknown>;
}

export interface PipelineEdgeConfig {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
}

export interface DataPipelineDefinition {
  id: string;
  name: string;
  description?: string;
  nodes: PipelineNodeConfig[];
  edges: PipelineEdgeConfig[];
  createdAt: number;
  updatedAt: number;
}

export interface PipelineNodeExecutionLog {
  nodeId: string;
  label: string;
  type: PipelineNodeType;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'awaiting_approval';
  inputRows: number;
  outputRows: number;
  durationMs: number;
  message?: string;
  error?: string;
  previewRows?: Array<Record<string, unknown>>;
  columns?: string[];
}

export interface PipelineRunResult {
  runId: string;
  pipelineId: string;
  dryRun: boolean;
  status: 'completed' | 'failed' | 'cancelled' | 'awaiting_approval';
  nodeLogs: PipelineNodeExecutionLog[];
  totalDurationMs: number;
  requiresApprovalNodeId?: string;
  approvalReason?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  connectionId?: string;
  engine: SqlEngineType;
  sql: string;
  statementCategory: SqlStatementCategory;
  decision: 'allowed' | 'confirmed' | 'blocked_readonly' | 'blocked_policy' | 'cancelled';
  reason?: string;
  affectedRows?: number;
}

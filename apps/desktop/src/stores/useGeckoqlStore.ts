import { create } from 'zustand';
import type {
  CompilerSession,
  DataPipelineDefinition,
  DiscoveredDatabase,
  DownloadProgress,
  HardwareProfile,
  InferenceProviderConfig,
  Model,
  ModelInstallation,
  QueryHistoryEntry,
  RoutingPolicy,
  RuntimeInstance,
  SavedChartConfig,
  SavedConnectionProfile,
  SavedSqlScript,
  SavedWorkspace,
  SchemaSnapshot,
  SqlConnectResult,
  SqlConnectionConfig,
  StructuredLog,
  SystemMetricSample,
} from '@geckoql/shared';
import { geckoqlApi } from '../api/client';

export type GeckoqlWorkspaceId =
  | 'home'
  | 'compiler'
  | 'studio'
  | 'explorer'
  | 'models'
  | 'visual'
  | 'pipelines'
  | 'history'
  | 'monitor'
  | 'validation'
  | 'guide'
  | 'objects'
  | 'settings';

export type ThemeMode = 'light' | 'dark' | 'system';

interface GeckoqlState {
  initialized: boolean;
  activeWorkspace: GeckoqlWorkspaceId;
  theme: ThemeMode;
  commandPaletteOpen: boolean;
  connectionModalOpen: boolean;

  appInfo: { version: string; homeDir: string; modelsDir: string; platform: string } | null;
  hardware: HardwareProfile | null;
  metrics: SystemMetricSample | null;
  logs: StructuredLog[];

  // Models & Inference
  catalogModels: Model[];
  installedModels: ModelInstallation[];
  activeDownloads: Record<string, DownloadProgress>;
  pausedDownloads: Record<string, DownloadProgress>;
  downloadErrors: Record<string, string>;
  runtimeBinaryInstalled: boolean;
  runtimeInstance: RuntimeInstance | null;
  providers: InferenceProviderConfig[];
  selectedProviderId: string;
  routingPolicy: RoutingPolicy;

  // Database & Schema
  discoveredDatabases: DiscoveredDatabase[];
  savedProfiles: SavedConnectionProfile[];
  activeConfig: SqlConnectionConfig | null;
  activeConnection: SqlConnectResult | null;
  schemaSnapshot: SchemaSnapshot | null;
  readOnlyMode: boolean;
  isConnecting: boolean;

  // Workspaces, Sessions, Scripts, History, Charts, Pipelines
  sessions: CompilerSession[];
  activeSessionId: string | null;
  history: QueryHistoryEntry[];
  scripts: SavedSqlScript[];
  workspaces: SavedWorkspace[];
  charts: SavedChartConfig[];
  pipelines: DataPipelineDefinition[];

  // Cross-workspace handoffs (e.g. open SQL in Studio or Chart in Visual Intelligence)
  pendingStudioSql: string | null;
  pendingChartSql: string | null;
  pendingCompilerPrompt: string | null;

  // Actions
  setActiveWorkspace: (ws: GeckoqlWorkspaceId) => void;
  setTheme: (theme: ThemeMode) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setConnectionModalOpen: (open: boolean) => void;
  setReadOnlyMode: (readOnly: boolean) => void;
  setSelectedProviderId: (id: string) => void;
  setPendingStudioSql: (sql: string | null) => void;
  setPendingChartSql: (sql: string | null) => void;
  setPendingCompilerPrompt: (prompt: string | null) => void;

  bootstrap: () => Promise<void>;
  refreshDiscovery: () => Promise<void>;
  refreshModelsAndRuntime: () => Promise<void>;
  refreshHistory: (search?: string, onlyFavorites?: boolean) => Promise<void>;
  refreshSchema: (force?: boolean) => Promise<void>;
  connectDatabase: (config: SqlConnectionConfig, saveProfile?: boolean) => Promise<SqlConnectResult>;
  disconnectDatabase: () => Promise<void>;
  loadModel: (
    installationId: string,
    opts?: {
      engine?: 'local_llama' | 'local_gecko';
      contextSize?: number;
      threads?: number;
      gpuLayers?: number;
      lowMemoryMode?: boolean;
    }
  ) => Promise<void>;
  unloadModel: () => Promise<void>;
  upsertSession: (session: CompilerSession) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  setActiveSessionId: (id: string | null) => void;
}

export const useGeckoqlStore = create<GeckoqlState>((set, get) => ({
  initialized: false,
  activeWorkspace: 'home',
  theme: 'light',
  commandPaletteOpen: false,
  connectionModalOpen: false,

  appInfo: null,
  hardware: null,
  metrics: null,
  logs: [],

  catalogModels: [],
  installedModels: [],
  activeDownloads: {},
  pausedDownloads: {},
  downloadErrors: {},
  runtimeBinaryInstalled: false,
  runtimeInstance: null,
  providers: [],
  selectedProviderId: 'local_gecko',
  routingPolicy: {
    mode: 'adaptive',
    preferLowMemory: false,
    avoidUnnecessaryReloads: true,
  },

  discoveredDatabases: [],
  savedProfiles: [],
  activeConfig: null,
  activeConnection: null,
  schemaSnapshot: null,
  readOnlyMode: true,
  isConnecting: false,

  sessions: [],
  activeSessionId: null,
  history: [],
  scripts: [],
  workspaces: [],
  charts: [],
  pipelines: [],

  pendingStudioSql: null,
  pendingChartSql: null,
  pendingCompilerPrompt: null,

  setActiveWorkspace: (ws) => set({ activeWorkspace: ws }),
  setTheme: (theme) => {
    set({ theme });
    void geckoqlApi.invoke('settings:set', { key: 'theme', value: theme }).catch(() => {});
  },
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setConnectionModalOpen: (open) => set({ connectionModalOpen: open }),
  setReadOnlyMode: (readOnly) => set({ readOnlyMode: readOnly }),
  setSelectedProviderId: (id) => set({ selectedProviderId: id }),
  setPendingStudioSql: (sql) => set({ pendingStudioSql: sql }),
  setPendingChartSql: (sql) => set({ pendingChartSql: sql }),
  setPendingCompilerPrompt: (prompt) => set({ pendingCompilerPrompt: prompt }),
  setActiveSessionId: (id) => set({ activeSessionId: id }),

  bootstrap: async () => {
    try {
      const [
        appInfo,
        hardware,
        metrics,
        logs,
        catalogModels,
        installedModels,
        activeDownloadsList,
        runtimeStatus,
        providers,
        routingPolicy,
        savedProfiles,
        discoveredDatabases,
        history,
        scripts,
        sessions,
        workspaces,
        charts,
        pipelines,
        settings,
      ] = await Promise.all([
        geckoqlApi.invoke('app:get-info', undefined),
        geckoqlApi.invoke('hardware:scan', undefined),
        geckoqlApi.invoke('metrics:current', undefined),
        geckoqlApi.invoke('logs:list', { limit: 150 }),
        geckoqlApi.invoke('models:list-catalog', undefined),
        geckoqlApi.invoke('models:list-installed', undefined),
        geckoqlApi.invoke('models:active-downloads', undefined),
        geckoqlApi.invoke('runtime:status', undefined),
        geckoqlApi.invoke('providers:list', undefined),
        geckoqlApi.invoke('routing:get', undefined),
        geckoqlApi.invoke('db:list-profiles', undefined),
        geckoqlApi.invoke('db:discover', undefined),
        geckoqlApi.invoke('history:list', { limit: 200 }),
        geckoqlApi.invoke('scripts:list', undefined),
        geckoqlApi.invoke('sessions:list', undefined),
        geckoqlApi.invoke('workspaces:list', undefined),
        geckoqlApi.invoke('charts:list', undefined),
        geckoqlApi.invoke('pipelines:list', undefined),
        geckoqlApi.invoke('settings:get-all', undefined),
      ]);

      const defaultProv = providers.find((p) => p.isDefault && p.enabled)?.id || 'local_gecko';
      const savedTheme = (settings?.theme as ThemeMode) || 'light';

      const initialActiveDownloads: Record<string, DownloadProgress> = {};
      for (const dl of activeDownloadsList) initialActiveDownloads[dl.id] = dl;

      set({
        initialized: true,
        appInfo,
        hardware,
        metrics,
        logs,
        catalogModels,
        installedModels,
        activeDownloads: initialActiveDownloads,
        runtimeBinaryInstalled: runtimeStatus.binaryInstalled,
        runtimeInstance: runtimeStatus.instance || null,
        providers,
        selectedProviderId: defaultProv,
        routingPolicy,
        savedProfiles,
        discoveredDatabases,
        history,
        scripts,
        sessions,
        activeSessionId: sessions[0]?.id || null,
        workspaces,
        charts,
        pipelines,
        theme: savedTheme,
      });

      // Subscribe to real-time IPC events
      geckoqlApi.on('metrics:update', (sample) => set({ metrics: sample }));
      geckoqlApi.on('logs:new', (entry) =>
        set((s) => ({ logs: [entry, ...s.logs].slice(0, 250) }))
      );
      geckoqlApi.on('runtime:state-changed', ({ instance }) =>
        set({ runtimeInstance: instance || null })
      );
      geckoqlApi.on('download:progress', (p) => {
        set((s) => {
          const next = { ...s.activeDownloads };
          const nextPaused = { ...s.pausedDownloads };
          const nextErrors = { ...s.downloadErrors };
          if (p.status === 'completed' || p.status === 'cancelled' || p.status === 'failed' || p.status === 'paused') {
            delete next[p.id];
          } else {
            next[p.id] = p;
          }
          if (p.status === 'paused') {
            nextPaused[p.variantId] = p;
          } else {
            delete nextPaused[p.variantId];
          }
          if (p.status === 'failed') {
            nextErrors[p.variantId] = p.error || 'Download failed';
          } else {
            delete nextErrors[p.variantId];
          }
          return { activeDownloads: next, pausedDownloads: nextPaused, downloadErrors: nextErrors };
        });
        if (p.status === 'completed') {
          void get().refreshModelsAndRuntime();
        }
      });
      geckoqlApi.on('models:updated', () => {
        void get().refreshModelsAndRuntime();
      });
    } catch (err) {
      console.error('Bootstrap failed:', err);
      set({ initialized: true });
    }
  },

  refreshDiscovery: async () => {
    const [discoveredDatabases, savedProfiles] = await Promise.all([
      geckoqlApi.invoke('db:discover', undefined),
      geckoqlApi.invoke('db:list-profiles', undefined),
    ]);
    set({ discoveredDatabases, savedProfiles });
  },

  refreshModelsAndRuntime: async () => {
    const [installedModels, runtimeStatus, activeDownloads] = await Promise.all([
      geckoqlApi.invoke('models:list-installed', undefined),
      geckoqlApi.invoke('runtime:status', undefined),
      geckoqlApi.invoke('models:active-downloads', undefined),
    ]);
    const dlMap: Record<string, DownloadProgress> = {};
    for (const d of activeDownloads) dlMap[d.id] = d;
    set({
      installedModels,
      runtimeBinaryInstalled: runtimeStatus.binaryInstalled,
      runtimeInstance: runtimeStatus.instance || null,
      activeDownloads: dlMap,
    });
  },

  refreshHistory: async (search, onlyFavorites) => {
    const history = await geckoqlApi.invoke('history:list', { search, onlyFavorites, limit: 200 });
    set({ history });
  },

  refreshSchema: async (force = true) => {
    const cfg = get().activeConfig;
    if (!cfg) return;
    const [conn, snapshot] = await Promise.all([
      geckoqlApi.invoke('db:connect', cfg),
      geckoqlApi.invoke('db:get-schema', { config: cfg, forceRefresh: force }),
    ]);
    set({ activeConnection: conn, schemaSnapshot: snapshot });
  },

  connectDatabase: async (config, saveProfile = true) => {
    set({ isConnecting: true });
    try {
      let effectiveCfg = { ...config };
      if (saveProfile) {
        const saved = await geckoqlApi.invoke('db:save-profile', { config: effectiveCfg });
        effectiveCfg = {
          ...effectiveCfg,
          id: saved.id,
          credentialRef: saved.credentialRef,
          readOnlyDefault: saved.readOnlyDefault,
        };
      }
      const res = await geckoqlApi.invoke('db:connect', effectiveCfg);
      if (res.connected) {
        const snapshot = await geckoqlApi.invoke('db:get-schema', { config: effectiveCfg, forceRefresh: true });
        const savedProfiles = await geckoqlApi.invoke('db:list-profiles', undefined);
        set({
          activeConfig: effectiveCfg,
          activeConnection: res,
          schemaSnapshot: snapshot,
          readOnlyMode: effectiveCfg.readOnlyDefault ?? true,
          savedProfiles,
        });
      }
      return res;
    } finally {
      set({ isConnecting: false });
    }
  },

  disconnectDatabase: async () => {
    const id = get().activeConnection?.connectionId;
    if (id) await geckoqlApi.invoke('db:disconnect', { connectionId: id });
    set({ activeConfig: null, activeConnection: null, schemaSnapshot: null });
  },

  loadModel: async (installationId, opts) => {
    const engine =
      opts?.engine ?? (get().selectedProviderId === 'local_gecko' ? 'local_gecko' : 'local_llama');
    const instance = await geckoqlApi.invoke('runtime:start', { installationId, ...opts, engine });
    set({ runtimeInstance: instance });
    await get().refreshModelsAndRuntime();
  },

  unloadModel: async () => {
    await geckoqlApi.invoke('runtime:stop', undefined);
    set({ runtimeInstance: null });
    await get().refreshModelsAndRuntime();
  },

  upsertSession: async (session) => {
    const saved = await geckoqlApi.invoke('sessions:save', session);
    set((s) => {
      const idx = s.sessions.findIndex((item) => item.id === saved.id);
      const next = idx >= 0
        ? s.sessions.map((item, i) => (i === idx ? saved : item))
        : [saved, ...s.sessions];
      return { sessions: next, activeSessionId: saved.id };
    });
  },

  deleteSession: async (id) => {
    await geckoqlApi.invoke('sessions:delete', { id });
    set((s) => ({
      sessions: s.sessions.filter((session) => session.id !== id),
      activeSessionId: s.activeSessionId === id ? null : s.activeSessionId,
    }));
  },
}));

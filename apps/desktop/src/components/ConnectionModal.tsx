import React, { useEffect, useState } from 'react';
import {
  Database,
  FileCode2,
  Loader2,
  Play,
  Shield,
  Trash2,
  X,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import type { SqlConnectionConfig, SqlEngineType } from '@geckoql/shared';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';

const ENGINE_DEFAULTS: Record<SqlEngineType, { label: string; port?: number; defaultDb?: string; defaultUser?: string }> = {
  sqlite: { label: 'SQLite' },
  postgres: { label: 'PostgreSQL', port: 5432, defaultDb: 'postgres', defaultUser: 'postgres' },
  mysql: { label: 'MySQL', port: 3306, defaultDb: 'mysql', defaultUser: 'root' },
  mariadb: { label: 'MariaDB', port: 3306, defaultDb: 'mysql', defaultUser: 'root' },
  mssql: { label: 'SQL Server', port: 1433, defaultDb: 'master', defaultUser: 'sa' },
  duckdb: { label: 'DuckDB' },
  loftydb: { label: 'LoftyDB', port: 8090 },
};

export const ConnectionModal: React.FC = () => {
  const {
    connectionModalOpen,
    setConnectionModalOpen,
    discoveredDatabases,
    savedProfiles,
    refreshDiscovery,
    connectDatabase,
    isConnecting,
  } = useGeckoqlStore();

  const [engine, setEngine] = useState<SqlEngineType>('sqlite');
  const [name, setName] = useState('');
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState<string>('5432');
  const [database, setDatabase] = useState('');
  const [schema, setSchema] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [filePath, setFilePath] = useState('');
  const [sslEnabled, setSslEnabled] = useState(false);
  const [rejectUnauthorized, setRejectUnauthorized] = useState(true);
  const [publicKeyOverride, setPublicKeyOverride] = useState<boolean | null>(null);
  const isLoopbackHost = ['127.0.0.1', 'localhost', '::1', ''].includes(host.trim().toLowerCase());
  const effectiveAllowPublicKeyRetrieval = publicKeyOverride ?? isLoopbackHost;
  const [readOnlyDefault, setReadOnlyDefault] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [serviceMsg, setServiceMsg] = useState<string | null>(null);
  const [startingService, setStartingService] = useState(false);
  const [stoppingServiceId, setStoppingServiceId] = useState<string | null>(null);
  const [pendingStopId, setPendingStopId] = useState<string | null>(null);

  useEffect(() => {
    if (connectionModalOpen) {
      setErrorMsg(null);
      setServiceMsg(null);
      void refreshDiscovery();
    }
  }, [connectionModalOpen, refreshDiscovery]);

  if (!connectionModalOpen) return null;

  const isFileEngine = engine === 'sqlite' || engine === 'duckdb';

  const handleEngineChange = (next: SqlEngineType) => {
    setEngine(next);
    const meta = ENGINE_DEFAULTS[next];
    if (meta.port) setPort(String(meta.port));
    if (meta.defaultDb && !database) setDatabase(meta.defaultDb);
    if (meta.defaultUser && !username) setUsername(meta.defaultUser);
    setErrorMsg(null);
  };

  const handleBrowseFile = async () => {
    const filters =
      engine === 'duckdb'
        ? [{ name: 'DuckDB Files', extensions: ['duckdb', 'ddb'] }]
        : [{ name: 'SQLite Databases', extensions: ['sqlite', 'sqlite3', 'db'] }];
    const picked = await geckoqlApi.invoke('app:select-file', {
      title: `Select ${ENGINE_DEFAULTS[engine].label} File`,
      filters,
    });
    if (picked) {
      setFilePath(picked);
      if (!name) setName(picked.split(/[/\\]/).pop() || '');
    }
  };

  const handleConnect = async (overrideConfig?: SqlConnectionConfig, save = true) => {
    setErrorMsg(null);
    const cfg: SqlConnectionConfig = overrideConfig || {
      name: name.trim() || undefined,
      engine,
      host: isFileEngine ? undefined : host.trim() || '127.0.0.1',
      port: isFileEngine ? undefined : Number(port) || ENGINE_DEFAULTS[engine].port,
      database: isFileEngine ? undefined : database.trim() || undefined,
      schema: schema.trim() || undefined,
      username: isFileEngine ? undefined : username.trim() || undefined,
      password: password || undefined,
      filePath: isFileEngine ? filePath.trim() || (engine === 'sqlite' ? 'playground' : ':memory:') : undefined,
      ssl: !isFileEngine && sslEnabled ? { enabled: true, rejectUnauthorized } : undefined,
      allowPublicKeyRetrieval:
        (engine === 'mysql' || engine === 'mariadb') && !sslEnabled
          ? effectiveAllowPublicKeyRetrieval
          : undefined,
      readOnlyDefault,
    };

    const res = await connectDatabase(cfg, save);
    if (res.connected) {
      setConnectionModalOpen(false);
    } else {
      setErrorMsg(res.error || 'Connection failed.');
    }
  };

  const handleStartLocalService = async () => {
    if (engine !== 'postgres' && engine !== 'mysql' && engine !== 'mariadb') return;
    setStartingService(true);
    setServiceMsg(null);
    try {
      const res = await geckoqlApi.invoke('db:start-local-service', { engine });
      setServiceMsg(res.message);
      await refreshDiscovery();
    } finally {
      setStartingService(false);
    }
  };

  const handleStopLocalService = async (id: string, serviceEngine: 'postgres' | 'mysql' | 'mariadb' | 'mssql') => {
    setStoppingServiceId(id);
    setServiceMsg(null);
    try {
      const result = await geckoqlApi.invoke('db:stop-local-service', { engine: serviceEngine });
      setServiceMsg(result.message);
      if (result.success && useGeckoqlStore.getState().activeConfig?.engine === serviceEngine) {
        await useGeckoqlStore.getState().disconnectDatabase();
      }
      await refreshDiscovery();
    } catch (error) {
      setServiceMsg(error instanceof Error ? error.message : 'Could not stop the service.');
    } finally {
      setStoppingServiceId(null);
      setPendingStopId(null);
    }
  };

  const handleDeleteProfile = async (id: string) => {
    await geckoqlApi.invoke('db:delete-profile', { id });
    await refreshDiscovery();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={() => setConnectionModalOpen(false)}
    >
      <div
        className="w-full max-w-3xl rounded-xl border border-[#D9D8D2] dark:border-[#2C2C28] bg-white dark:bg-[#141413] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Database className="w-4 h-4 text-[#107E57] dark:text-[#10B981]" />
            <h2 className="text-sm font-semibold text-[#141413] dark:text-[#F4F4F2]">
              Connect Database
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setConnectionModalOpen(false)}
            className="p-1 rounded hover:bg-[#F1F0EC] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-[#E5E4DF] dark:divide-[#252522]">
          {/* Left Column: Discovered & Saved */}
          <div className="md:col-span-5 p-4 space-y-4 bg-[#FAF9F6] dark:bg-[#111110]">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6E6D68]">
                  Saved Profiles
                </span>
              </div>
              {savedProfiles.length === 0 ? (
                <p className="text-xs text-[#8C8B84]">No saved connections yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {savedProfiles.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 p-2 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614]"
                    >
                      <button
                        type="button"
                        onClick={() => void handleConnect(p, false)}
                        className="min-w-0 text-left flex-1 cursor-pointer"
                      >
                        <div className="text-xs font-medium text-[#141413] dark:text-[#F4F4F2] truncate">
                          {p.name}
                        </div>
                        <div className="text-[10.5px] font-mono text-[#6E6D68] truncate">
                          {p.engine.toUpperCase()} · {p.filePath || `${p.host}:${p.port}/${p.database || ''}`}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteProfile(p.id)}
                        className="p-1 rounded text-[#8C8B84] hover:text-red-600 cursor-pointer"
                        title="Delete profile"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6E6D68]">
                  Discovered Local
                </span>
                <button
                  type="button"
                  onClick={() => void refreshDiscovery()}
                  className="text-[11px] text-[#6E6D68] hover:text-[#141413] dark:hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Scan</span>
                </button>
              </div>
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {discoveredDatabases.map((d) => (
                  <div
                    key={d.id}
                    className="rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] hover:border-[#107E57] transition-colors"
                  >
                  <button type="button" onClick={() => {
                      setEngine(d.engine);
                      setName(d.name);
                      if (d.host) setHost(d.host);
                      if (d.port) setPort(String(d.port));
                      if (d.database) setDatabase(d.database);
                      if (d.defaultUser) setUsername(d.defaultUser);
                      if (d.filePath) setFilePath(d.filePath);
                      setErrorMsg(null);
                    }}
                    className="w-full text-left p-2 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#141413] dark:text-[#F4F4F2] truncate">
                        {d.name}
                      </span>
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                          d.status === 'online'
                            ? 'bg-emerald-500/10 text-[#107E57] dark:text-[#10B981]'
                            : d.status === 'file'
                            ? 'bg-[#F1F0EC] dark:bg-[#22221F] text-[#55544F] dark:text-[#B8B6AE]'
                            : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {d.status}
                      </span>
                    </div>
                    <div className="text-[10.5px] font-mono text-[#6E6D68] truncate mt-0.5">{d.source}</div>
                  </button>
                  {d.status === 'online' && ['postgres', 'mysql', 'mariadb', 'mssql'].includes(d.engine) && (
                    <div className="border-t border-[#E5E4DF] dark:border-[#262623] px-2 py-1.5 text-[11px]">
                      {pendingStopId === d.id ? <div className="flex flex-wrap items-center gap-2"><span className="text-amber-700 dark:text-amber-300">Stop this local service?</span><button type="button" disabled={Boolean(stoppingServiceId)} onClick={() => void handleStopLocalService(d.id, d.engine as 'postgres' | 'mysql' | 'mariadb' | 'mssql')} className="font-semibold text-red-600 cursor-pointer">Confirm stop</button><button type="button" onClick={() => setPendingStopId(null)} className="text-[#6E6D68] cursor-pointer">Cancel</button></div>
                        : <button type="button" onClick={() => setPendingStopId(d.id)} className="flex items-center gap-1 text-red-600 cursor-pointer"><X className="w-3 h-3" />Stop service</button>}
                    </div>
                  )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Configuration Form */}
          <div className="md:col-span-7 p-5 space-y-3.5">
            <div className="grid grid-cols-4 gap-1.5">
              {(Object.keys(ENGINE_DEFAULTS) as SqlEngineType[]).map((eng) => (
                <button
                  key={eng}
                  type="button"
                  onClick={() => handleEngineChange(eng)}
                  className={`px-2 py-1.5 rounded-lg text-[11.5px] font-medium border transition-colors cursor-pointer ${
                    engine === eng
                      ? 'bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] border-transparent'
                      : 'bg-[#FAF9F6] dark:bg-[#1A1A18] text-[#45443F] dark:text-[#C8C6BE] border-[#E5E4DF] dark:border-[#2A2A26] hover:border-[#BDBBB3]'
                  }`}
                >
                  {ENGINE_DEFAULTS[eng].label}
                </button>
              ))}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#6E6D68] mb-1">Connection Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`My ${ENGINE_DEFAULTS[engine].label} DB`}
                className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#1A1A18] text-xs outline-none focus:border-[#107E57]"
              />
            </div>

            {isFileEngine ? (
              <div>
                <label className="block text-[11px] font-medium text-[#6E6D68] mb-1">
                  Database File Path {engine === 'sqlite' ? '(leave empty for GeckoQL Local SQLite)' : '(:memory: or .duckdb)'}
                </label>
                <div className="flex gap-2">
                  <input
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
                    placeholder={engine === 'sqlite' ? '~/.geckoql/databases/geckoql-local.sqlite' : ':memory:'}
                    className="flex-1 px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#1A1A18] text-xs font-mono outline-none focus:border-[#107E57]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleBrowseFile()}
                    className="px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#1A1A18] text-xs font-medium hover:bg-[#F1F0EC] cursor-pointer flex items-center gap-1.5"
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    <span>Browse</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-medium text-[#6E6D68] mb-1">Host</label>
                    <input
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#1A1A18] text-xs font-mono outline-none focus:border-[#107E57]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6E6D68] mb-1">Port</label>
                    <input
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#1A1A18] text-xs font-mono outline-none focus:border-[#107E57]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-[#6E6D68] mb-1">Database</label>
                    <input
                      value={database}
                      onChange={(e) => setDatabase(e.target.value)}
                      placeholder={ENGINE_DEFAULTS[engine].defaultDb || 'database'}
                      className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#1A1A18] text-xs font-mono outline-none focus:border-[#107E57]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#6E6D68] mb-1">Schema (optional)</label>
                    <input
                      value={schema}
                      onChange={(e) => setSchema(e.target.value)}
                      placeholder="public"
                      className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#1A1A18] text-xs font-mono outline-none focus:border-[#107E57]"
                    />
                  </div>
                </div>

                {engine !== 'loftydb' && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-[#6E6D68] mb-1">Username</label>
                      <input
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#1A1A18] text-xs font-mono outline-none focus:border-[#107E57]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#6E6D68] mb-1">
                        Password (stored in OS vault)
                      </label>
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#1A1A18] text-xs font-mono outline-none focus:border-[#107E57]"
                      />
                    </div>
                  </div>
                )}

                {engine !== 'loftydb' && (
                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-[#45443F] dark:text-[#C8C6BE] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sslEnabled}
                        onChange={(e) => setSslEnabled(e.target.checked)}
                        className="accent-[#107E57]"
                      />
                      <span>Use SSL/TLS</span>
                    </label>
                    {sslEnabled && (
                      <label className="inline-flex items-center gap-2 text-xs text-[#45443F] dark:text-[#C8C6BE] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rejectUnauthorized}
                          onChange={(e) => setRejectUnauthorized(e.target.checked)}
                          className="accent-[#107E57]"
                        />
                        <span>Verify certificate</span>
                      </label>
                    )}
                    {!sslEnabled && (engine === 'mysql' || engine === 'mariadb') && (
                      <label
                        className="inline-flex items-center gap-2 text-xs text-[#45443F] dark:text-[#C8C6BE] cursor-pointer"
                        title="Required for MySQL 8+ caching_sha2_password when connecting without TLS"
                      >
                        <input
                          type="checkbox"
                          checked={effectiveAllowPublicKeyRetrieval}
                          onChange={(e) => setPublicKeyOverride(e.target.checked)}
                          className="accent-[#107E57]"
                        />
                        <span>Allow public key retrieval</span>
                      </label>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="pt-1 border-t border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between">
              <label className="inline-flex items-center gap-2 text-xs text-[#45443F] dark:text-[#C8C6BE] cursor-pointer">
                <input
                  type="checkbox"
                  checked={readOnlyDefault}
                  onChange={(e) => setReadOnlyDefault(e.target.checked)}
                  className="accent-[#107E57]"
                />
                <Shield className="w-3.5 h-3.5 text-[#107E57]" />
                <span>Default to Read-Only protection</span>
              </label>

              {(engine === 'postgres' || engine === 'mysql' || engine === 'mariadb') && (
                <button
                  type="button"
                  disabled={startingService}
                  onClick={() => void handleStartLocalService()}
                  className="text-[11px] font-medium text-[#107E57] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {startingService ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                  <span>Start local service</span>
                </button>
              )}
            </div>

            {serviceMsg && (
              <div className="p-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs text-[#107E57] dark:text-[#10B981] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{serviceMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div className="p-2.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-400 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words">{errorMsg}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConnectionModalOpen(false)}
                className="px-3.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] text-xs font-medium hover:bg-[#F1F0EC] dark:hover:bg-[#1E1E1B] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isConnecting}
                onClick={() => void handleConnect()}
                className="px-4 py-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] text-xs font-medium hover:opacity-90 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
              >
                {isConnecting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Connect</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

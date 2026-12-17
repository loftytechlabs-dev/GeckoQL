import React, { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Plus, Shield, Trash2, AlertCircle } from 'lucide-react';
import type { AuditLogEntry, InferenceProviderConfig, InferenceProviderKind } from '@geckoql/shared';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore, type ThemeMode } from '../stores/useGeckoqlStore';

export const SettingsWorkspace: React.FC = () => {
  const { theme, setTheme, appInfo, providers, readOnlyMode, setReadOnlyMode } = useGeckoqlStore();

  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [newProvName, setNewProvName] = useState('');
  const [newProvKind, setNewProvKind] = useState<InferenceProviderKind>('zaylo');
  const [newProvUrl, setNewProvUrl] = useState('http://127.0.0.1:4444/v1');
  const [newProvModel, setNewProvModel] = useState('');
  const [newProvKey, setNewProvKey] = useState('');
  const [allowSchemaTx, setAllowSchemaTx] = useState(false);
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; message: string }>>({});

  useEffect(() => {
    void geckoqlApi.invoke('audit:list', { limit: 50 }).then(setAuditLogs).catch(() => {});
  }, []);

  const handleKindChange = (kind: InferenceProviderKind) => {
    setNewProvKind(kind);
    if (kind === 'local_gecko') {
      setNewProvName('gecko.cpp Engine');
      setNewProvUrl('http://127.0.0.1:11472/v1');
    } else if (kind === 'zaylo') {
      setNewProvName('Zaylo Local Server');
      setNewProvUrl('http://127.0.0.1:4444/v1');
    } else if (kind === 'ollama') {
      setNewProvName('Ollama Local');
      setNewProvUrl('http://127.0.0.1:11434/v1');
    } else if (kind === 'openai_compatible') {
      setNewProvName('OpenAI-Compatible Endpoint');
      setNewProvUrl('https://api.openai.com/v1');
    }
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    const prov: InferenceProviderConfig = {
      id: `prov_${newProvKind}_${Date.now()}`,
      name: newProvName.trim() || newProvKind,
      kind: newProvKind,
      baseUrl: newProvUrl.trim(),
      modelName: newProvModel.trim() || undefined,
      enabled: true,
      isDefault: false,
      allowSchemaTransmission: allowSchemaTx,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await geckoqlApi.invoke('providers:save', { provider: prov, apiKey: newProvKey || undefined });
    setNewProvKey('');
    await useGeckoqlStore.getState().bootstrap();
  };

  const handleToggleSchemaPermission = async (p: InferenceProviderConfig) => {
    await geckoqlApi.invoke('providers:save', {
      provider: { ...p, allowSchemaTransmission: !p.allowSchemaTransmission },
    });
    await useGeckoqlStore.getState().bootstrap();
  };

  const handleSetDefaultProvider = async (p: InferenceProviderConfig) => {
    await geckoqlApi.invoke('providers:save', {
      provider: { ...p, isDefault: true, enabled: true },
    });
    await useGeckoqlStore.getState().bootstrap();
  };

  const handleTestProvider = async (id: string) => {
    const res = await geckoqlApi.invoke('providers:test', { id });
    setTestResult((prev) => ({ ...prev, [id]: res }));
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F7F6F3] dark:bg-[#0C0C0B] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="border-b border-[#E5E4DF] dark:border-[#252522] pb-4">
          <h1 className="text-lg font-semibold">Settings &amp; Security</h1>
          <p className="text-xs text-[#6E6D68]">
            Local-first configuration, inference providers, schema transmission permissions, and execution audit logs.
          </p>
        </div>

        {/* Appearance & Storage */}
        <section className="rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] p-5 space-y-4 text-xs">
          <h2 className="text-sm font-semibold">Appearance &amp; Storage</h2>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-medium">Interface Theme</div>
              <div className="text-[#6E6D68]">Warm minimal light mode by default with full dark mode support.</div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F1F0EC] dark:bg-[#1D1D1A]">
              {(['light', 'dark', 'system'] as ThemeMode[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTheme(t)}
                  className={`px-3 py-1 rounded-md capitalize cursor-pointer ${
                    theme === t ? 'bg-white dark:bg-[#141413] font-medium shadow-xs' : 'text-[#6E6D68]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-[#EFECE6] dark:border-[#20201D] font-mono text-[11px]">
            <div className="p-3 rounded-lg bg-[#FAF9F6] dark:bg-[#181816] border border-[#E5E4DF] dark:border-[#252522]">
              <div className="text-[#6E6D68]">GeckoQL Data Home</div>
              <div className="mt-0.5 truncate">{appInfo?.homeDir || '~/.geckoql'}</div>
            </div>
            <div className="p-3 rounded-lg bg-[#FAF9F6] dark:bg-[#181816] border border-[#E5E4DF] dark:border-[#252522]">
              <div className="text-[#6E6D68]">Models Directory</div>
              <div className="mt-0.5 truncate">{appInfo?.modelsDir || '~/.geckoql/models'}</div>
            </div>
          </div>
        </section>

        {/* Inference Providers & Schema Privacy */}
        <section className="rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] p-5 space-y-4 text-xs">
          <div>
            <h2 className="text-sm font-semibold">Inference Providers &amp; Schema Privacy</h2>
            <p className="text-[#6E6D68] mt-0.5">
              GeckoQL defaults to built-in local inference. External providers (including optional Zaylo, Ollama, or OpenAI-compatible endpoints) never receive database schema metadata unless explicitly permitted below.
            </p>
          </div>

          <div className="space-y-2">
            {providers.map((p) => {
              const tr = testResult[p.id];
              return (
                <div
                  key={p.id}
                  className="p-3.5 rounded-lg border border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#181816] space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold flex items-center gap-2">
                        <span>{p.name}</span>
                        {p.isDefault && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-[#107E57]">
                            DEFAULT
                          </span>
                        )}
                        {p.hasApiKey && (
                          <span className="text-[10px] font-mono text-[#6E6D68] inline-flex items-center gap-1">
                            <KeyRound className="w-3 h-3" /> Key vaulted
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-[#6E6D68]">
                        {p.kind} {p.baseUrl ? `· ${p.baseUrl}` : '· Built-in loopback'}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleTestProvider(p.id)}
                        className="px-2.5 py-1 rounded border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] cursor-pointer"
                      >
                        Test
                      </button>
                      {!p.isDefault && (
                        <button
                          type="button"
                          onClick={() => void handleSetDefaultProvider(p)}
                          className="px-2.5 py-1 rounded border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] cursor-pointer"
                        >
                          Set Default
                        </button>
                      )}
                      {p.id !== 'local_llama' && p.id !== 'local_gecko' && (
                        <button
                          type="button"
                          onClick={() =>
                            void geckoqlApi
                              .invoke('providers:delete', { id: p.id })
                              .then(() => useGeckoqlStore.getState().bootstrap())
                          }
                          className="p-1 text-[#8C8B84] hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {p.kind !== 'local_llama' && p.kind !== 'local_gecko' && (
                    <label className="inline-flex items-center gap-2 text-[11px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={p.allowSchemaTransmission}
                        onChange={() => void handleToggleSchemaPermission(p)}
                        className="accent-[#107E57]"
                      />
                      <span>Allow transmitting database schema &amp; query context to this provider</span>
                    </label>
                  )}

                  {tr && (
                    <div
                      className={`text-[11px] flex items-center gap-1.5 ${
                        tr.ok ? 'text-[#107E57]' : 'text-red-600'
                      }`}
                    >
                      {tr.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                      <span>{tr.message}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add Provider */}
          <form onSubmit={handleSaveProvider} className="pt-3 border-t border-[#EFECE6] dark:border-[#20201D] space-y-2.5">
            <div className="font-semibold">Add External Inference Provider</div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <select
                value={newProvKind}
                onChange={(e) => handleKindChange(e.target.value as InferenceProviderKind)}
                className="px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413]"
              >
                <option value="local_gecko">gecko.cpp Engine</option>
                <option value="zaylo">Zaylo (External)</option>
                <option value="ollama">Ollama</option>
                <option value="openai_compatible">OpenAI-Compatible</option>
              </select>
              <input
                value={newProvName}
                onChange={(e) => setNewProvName(e.target.value)}
                placeholder="Display Name"
                className="px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413]"
              />
              <input
                value={newProvUrl}
                onChange={(e) => setNewProvUrl(e.target.value)}
                placeholder="Base URL (e.g. http://127.0.0.1:4444/v1)"
                className="px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] font-mono"
              />
              <input
                value={newProvModel}
                onChange={(e) => setNewProvModel(e.target.value)}
                placeholder="Model name (optional)"
                className="px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] font-mono"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <input
                  type="password"
                  value={newProvKey}
                  onChange={(e) => setNewProvKey(e.target.value)}
                  placeholder="API Key (stored in OS vault)"
                  className="px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] w-60"
                />
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowSchemaTx}
                    onChange={(e) => setAllowSchemaTx(e.target.checked)}
                    className="accent-[#107E57]"
                  />
                  <span>Allow Schema Transmission</span>
                </label>
              </div>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Provider</span>
              </button>
            </div>
          </form>
        </section>

        {/* Security Policy & Audit Log */}
        <section className="rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-sm">
              <Shield className="w-4 h-4 text-[#107E57]" />
              <span>SQL Security &amp; Audit Log</span>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={readOnlyMode}
                onChange={(e) => setReadOnlyMode(e.target.checked)}
                className="accent-[#107E57]"
              />
              <span>Active Connection Read-Only Mode</span>
            </label>
          </div>

          <div className="max-h-56 overflow-y-auto border border-[#EFECE6] dark:border-[#22221F] rounded-lg divide-y divide-[#EFECE6] dark:divide-[#20201D] font-mono text-[11px]">
            {auditLogs.length === 0 ? (
              <div className="p-3 text-[#8C8B84]">No SQL execution audit events recorded yet.</div>
            ) : (
              auditLogs.map((a) => (
                <div key={a.id} className="px-3 py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0 truncate">
                    <span className="text-[#107E57] mr-2">[{a.decision}]</span>
                    <span>{a.sql}</span>
                  </div>
                  <span className="text-[#8C8B84] shrink-0">
                    {a.engine} · {new Date(a.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

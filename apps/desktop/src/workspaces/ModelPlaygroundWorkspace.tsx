import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  FlaskConical,
  FolderCog,
  HardDrive,
  Loader2,
  Pause,
  Play,
  Plus,
  Search,
  Sliders,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { Model, ModelCapabilityTag, RoutingPolicy } from '@geckoql/shared';
import { analyzeDeviceHardware, evaluateModelForDevice, rankModelsForDevice } from '@geckoql/shared';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Unknown';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

export const ModelPlaygroundWorkspace: React.FC = () => {
  const {
    appInfo,
    hardware,
    catalogModels,
    installedModels,
    activeDownloads,
    pausedDownloads,
    downloadErrors,
    runtimeBinaryInstalled,
    runtimeInstance,
    routingPolicy,
    activeConnection,
    loadModel,
    unloadModel,
    refreshModelsAndRuntime,
  } = useGeckoqlStore();

  const [tab, setTab] = useState<'marketplace' | 'installed' | 'lab' | 'routing'>('marketplace');
  const [marketplaceFilter, setMarketplaceFilter] = useState<'all' | 'recommended'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hfResults, setHfResults] = useState<Model[]>([]);
  const [searchingHf, setSearchingHf] = useState(false);
  const [startingVariantIds, setStartingVariantIds] = useState<Record<string, boolean>>({});
  const [installingRuntime, setInstallingRuntime] = useState(false);
  const [runtimeMsg, setRuntimeMsg] = useState<string | null>(null);

  // Runtime configuration
  const [contextSize, setContextSize] = useState(8192);
  const [threads, setThreads] = useState(6);
  const [gpuLayers, setGpuLayers] = useState(99);
  const [temperature, setTemperature] = useState(0.1);
  const [maxTokens, setMaxTokens] = useState(512);
  const [lowMemoryMode, setLowMemoryMode] = useState(false);

  // Testing Lab state
  const [testMode, setTestMode] = useState<'text' | 'nl2sql' | 'schema_sql' | 'json'>('nl2sql');
  const [testPrompt, setTestPrompt] = useState('Find the top 5 customers by total order amount.');
  const [testOutput, setTestOutput] = useState<string>('');
  const [testMetrics, setTestMetrics] = useState<{ ttftMs?: number; tokPerSec?: number; jsonValid?: boolean; latencyMs?: number } | null>(null);
  const [runningTest, setRunningTest] = useState(false);
  const [compareOutputs, setCompareOutputs] = useState<Array<{ model: string; output: string; tokPerSec?: number; ttftMs?: number }>>([]);

  // Routing policy local draft
  const [policyDraft, setPolicyDraft] = useState<RoutingPolicy>(routingPolicy);

  const hardwareSummary = useMemo(
    () => (hardware ? analyzeDeviceHardware(hardware) : null),
    [hardware]
  );

  const rankedRecommendations = useMemo(
    () => (hardware ? rankModelsForDevice(catalogModels, hardware, { lowMemoryMode }) : []),
    [catalogModels, hardware, lowMemoryMode]
  );

  const topDeviceSuggestions = useMemo(
    () =>
      rankedRecommendations
        .filter((r) => r.compatibility.rating === 'Excellent' || r.compatibility.rating === 'Good')
        .slice(0, 3),
    [rankedRecommendations]
  );

  const compatibilityByModelId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateModelForDevice>>();
    for (const item of rankedRecommendations) {
      map.set(item.model.id, item.compatibility);
    }
    return map;
  }, [rankedRecommendations]);

  const displayedCatalog = useMemo(() => {
    if (hfResults.length > 0 && searchQuery.trim()) return hfResults;

    let base = catalogModels;
    if (marketplaceFilter === 'recommended' && rankedRecommendations.length > 0) {
      base = rankedRecommendations
        .filter((r) => r.compatibility.isRecommendedForDevice)
        .map((r) => r.model);
    } else if (!searchQuery.trim() && rankedRecommendations.length > 0) {
      base = rankedRecommendations.map((r) => r.model);
    }

    if (!searchQuery.trim()) return base;
    const q = searchQuery.toLowerCase();
    return base.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.publisher.toLowerCase().includes(q) ||
        m.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [catalogModels, hfResults, marketplaceFilter, rankedRecommendations, searchQuery]);

  const handleSearchHf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      setHfResults([]);
      return;
    }
    setSearchingHf(true);
    try {
      const results = await geckoqlApi.invoke('models:search-hf', { query: searchQuery, limit: 12 });
      setHfResults(results);
    } finally {
      setSearchingHf(false);
    }
  };

  const handleDownload = async (model: Model, variantId: string) => {
    const v = model.variants.find((item) => item.id === variantId) || model.variants[0];
    if (!v) return;
    if (startingVariantIds[v.id]) return;
    const alreadyDownloading = Object.values(activeDownloads).some(
      (d) => d.variantId === v.id || d.modelId === model.id
    );
    if (alreadyDownloading) return;

    setStartingVariantIds((prev) => ({ ...prev, [v.id]: true }));
    try {
      await geckoqlApi.invoke('models:download', {
        modelId: model.id,
        variantId: v.id,
        downloadUrl: v.downloadUrl,
        name: model.name,
        sizeBytes: v.sizeBytes,
      });
      await refreshModelsAndRuntime();
    } finally {
      setStartingVariantIds((prev) => {
        const next = { ...prev };
        delete next[v.id];
        return next;
      });
    }
  };

  const handleInstallRuntime = async () => {
    setInstallingRuntime(true);
    setRuntimeMsg(null);
    try {
      const res = await geckoqlApi.invoke('runtime:install', undefined);
      setRuntimeMsg(res.success ? `Installed gecko.cpp runtime at ${res.path}` : res.error || 'Install failed');
      await refreshModelsAndRuntime();
    } finally {
      setInstallingRuntime(false);
    }
  };

  const handleChangeModelsDir = async () => {
    const dir = await geckoqlApi.invoke('app:select-directory', { defaultPath: appInfo?.modelsDir });
    if (dir) {
      await geckoqlApi.invoke('models:set-storage-dir', { dir });
      await useGeckoqlStore.getState().bootstrap();
    }
  };

  const handleRunTest = async (recordComparison = false) => {
    if (runtimeInstance?.state !== 'RUNNING') {
      setRuntimeMsg('Load a model first before running a playground test.');
      return;
    }
    setRunningTest(true);
    const start = performance.now();
    try {
      const schemaSnippet =
        activeConnection?.connected && activeConnection.tables.length > 0
          ? activeConnection.tables
              .slice(0, 8)
              .map((t) => `${t.name}(${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')})`)
              .join('\n')
          : 'customers(id INT PK, name TEXT, city TEXT)\norders(id INT PK, customer_id INT, amount REAL, order_date DATE)';

      const systemMsg =
        testMode === 'json'
          ? 'Respond ONLY with valid JSON matching {"intent": string, "tables": string[], "sql": string}.'
          : testMode === 'nl2sql' || testMode === 'schema_sql'
          ? `Convert the request into valid SQL using ONLY this schema (do not execute):\n${schemaSnippet}`
          : 'You are a concise database engineering assistant.';

      const res = await geckoqlApi.invoke('inference:chat', {
        containsSchemaContext: testMode === 'schema_sql',
        request: {
          model: runtimeInstance.modelName,
          messages: [
            { role: 'system', content: systemMsg },
            { role: 'user', content: testPrompt },
          ],
          temperature,
          max_tokens: maxTokens,
          stream: false,
          ...(testMode === 'json' ? { response_format: { type: 'json_object' } } : {}),
        },
      });

      const content = res.choices[0]?.message?.content || '';
      const latencyMs = Math.round(performance.now() - start);
      let jsonValid: boolean | undefined;
      if (testMode === 'json') {
        try {
          JSON.parse(content.replace(/^```(?:json)?|```$/gi, '').trim());
          jsonValid = true;
        } catch {
          jsonValid = false;
        }
      }

      setTestOutput(content);
      setTestMetrics({
        ttftMs: res.timings?.timeToFirstTokenMs,
        tokPerSec: res.timings?.tokensPerSecond,
        jsonValid,
        latencyMs,
      });

      if (recordComparison) {
        setCompareOutputs((prev) => [
          {
            model: runtimeInstance.modelName,
            output: content,
            tokPerSec: res.timings?.tokensPerSecond,
            ttftMs: res.timings?.timeToFirstTokenMs,
          },
          ...prev.slice(0, 3),
        ]);
      }

      // Record actual verified capability for the active model
      const activeInst = installedModels.find((m) => m.name === runtimeInstance.modelName);
      if (activeInst) {
        const cap: ModelCapabilityTag =
          testMode === 'json'
            ? 'structured_json'
            : testMode === 'nl2sql' || testMode === 'schema_sql'
            ? 'sql_generation'
            : 'query_explanation';
        const passed = testMode === 'json' ? Boolean(jsonValid) : content.trim().length > 0;
        await geckoqlApi.invoke('models:record-capability', {
          installationId: activeInst.id,
          capability: cap,
          verified: passed,
          tokensPerSec: res.timings?.tokensPerSecond,
        });
        await refreshModelsAndRuntime();
      }
    } finally {
      setRunningTest(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#F7F6F3] dark:bg-[#0C0C0B]">
      {/* Header */}
      <header className="px-6 py-3.5 border-b border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-base font-semibold tracking-tight">Model Playground</h1>
          <div className="text-[11px] text-[#6E6D68] flex flex-wrap items-center gap-3 mt-0.5">
            <span>
              Runtime:{' '}
              <strong className={runtimeBinaryInstalled ? 'text-[#107E57]' : 'text-amber-600'}>
                {runtimeBinaryInstalled ? 'llama.cpp ready' : 'Not installed'}
              </strong>
            </span>
            {hardware?.primaryGPU && (
              <span>
                Accelerator: {hardware.primaryGPU.model} ({hardware.primaryGPU.backend.toUpperCase()})
              </span>
            )}
            {hardware && <span>Host RAM: {formatBytes(hardware.memory.totalBytes)}</span>}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!runtimeBinaryInstalled && (
            <button
              type="button"
              disabled={installingRuntime}
              onClick={() => void handleInstallRuntime()}
              className="px-3 py-1.5 rounded-lg bg-[#107E57] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              {installingRuntime ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Install gecko.cpp</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void geckoqlApi.invoke('models:import-gguf', undefined).then(() => refreshModelsAndRuntime())}
            className="px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#1A1A18] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Import Local GGUF</span>
          </button>
          <button
            type="button"
            onClick={() => void handleChangeModelsDir()}
            className="px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] text-xs inline-flex items-center gap-1.5 cursor-pointer"
            title={appInfo?.modelsDir}
          >
            <FolderCog className="w-3.5 h-3.5" />
            <span>Storage Dir</span>
          </button>
        </div>
      </header>

      {runtimeMsg && (
        <div className="px-6 py-2 bg-[#FAF9F6] dark:bg-[#181816] border-b border-[#E5E4DF] dark:border-[#252522] text-xs flex items-center justify-between">
          <span>{runtimeMsg}</span>
          <button type="button" onClick={() => setRuntimeMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="px-6 border-b border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] flex items-center gap-5 text-xs shrink-0">
        {[
          { id: 'marketplace', label: 'Model Marketplace' },
          { id: 'installed', label: `Installed & Runtime (${installedModels.length})` },
          { id: 'lab', label: 'SQL Testing & Benchmark Lab' },
          { id: 'routing', label: 'Adaptive Routing Policy' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as any)}
            className={`py-2.5 border-b-2 font-medium cursor-pointer ${
              tab === t.id
                ? 'border-[#107E57] text-[#141413] dark:text-[#F4F4F2]'
                : 'border-transparent text-[#6E6D68]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Active Downloads Bar */}
      {Object.values(activeDownloads).length > 0 && (
        <div className="px-6 py-2.5 bg-emerald-500/[0.06] border-b border-emerald-500/20 space-y-2">
          {Object.values(activeDownloads).map((dl) => {
            const pct = dl.totalBytes > 0 ? Math.min(100, Math.round((dl.downloadedBytes / dl.totalBytes) * 100)) : 0;
            const speedMb = (dl.bytesPerSecond / 1024 ** 2).toFixed(1);
            return (
              <div key={dl.id} className="flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-medium truncate">{dl.filename}</span>
                    <span className="font-mono text-[11px] text-[#6E6D68]">
                      {pct}% · {formatBytes(dl.downloadedBytes)} / {formatBytes(dl.totalBytes)} · {speedMb} MB/s
                      {dl.estimatedSecondsRemaining !== undefined ? ` · ${dl.estimatedSecondsRemaining}s left` : ''}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#E5E4DF] dark:bg-[#2A2A26] overflow-hidden">
                    <div className="h-full bg-[#107E57]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void geckoqlApi.invoke('models:pause-download', { downloadId: dl.id })}
                    className="p-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413] cursor-pointer"
                    title="Pause (preserves partial file)"
                  >
                    <Pause className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void geckoqlApi.invoke('models:cancel-download', { downloadId: dl.id })}
                    className="p-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413] text-red-600 cursor-pointer"
                    title="Cancel download"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-6xl mx-auto">
          {tab === 'marketplace' && (
            <div className="space-y-4">
              {hardware && hardwareSummary && topDeviceSuggestions.length > 0 && (
                <section className="p-4 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] uppercase tracking-[0.14em] text-[#107E57] font-semibold">
                        Suggested for Your Device
                      </div>
                      <p className="text-xs text-[#6E6D68] mt-0.5">
                        {hardwareSummary.cpuLabel} ({hardwareSummary.cpuCores} cores / {hardwareSummary.cpuThreads} threads)
                        {' · '}
                        {formatBytes(hardwareSummary.availableRamBytes)} free / {formatBytes(hardwareSummary.totalRamBytes)} RAM
                        {' · '}Safe model budget: {formatBytes(hardwareSummary.memoryBudgetBytes)}
                        {' · '}
                        Backend: {hardwareSummary.hasHardwareAcceleration ? `${hardwareSummary.primaryBackend.toUpperCase()} (${hardwareSummary.primaryGpuLabel})` : 'CPU'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button type="button" onClick={() => void geckoqlApi.invoke('hardware:scan', undefined).then((next) => useGeckoqlStore.setState({ hardware: next }))} className="px-2.5 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-[#6E6D68] cursor-pointer">Refresh device fit</button>
                      <button
                        type="button"
                        onClick={() => setMarketplaceFilter('all')}
                        className={`px-2.5 py-1 rounded-md border cursor-pointer ${
                          marketplaceFilter === 'all'
                            ? 'border-[#141413] dark:border-[#F4F4F2] bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] font-medium'
                            : 'border-[#E5E4DF] dark:border-[#2A2A26] text-[#6E6D68]'
                        }`}
                      >
                        All Curated ({catalogModels.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setMarketplaceFilter('recommended')}
                        className={`px-2.5 py-1 rounded-md border cursor-pointer ${
                          marketplaceFilter === 'recommended'
                            ? 'border-[#107E57] bg-emerald-500/10 text-[#107E57] font-medium'
                            : 'border-[#E5E4DF] dark:border-[#2A2A26] text-[#6E6D68]'
                        }`}
                      >
                        Efficient on Device
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {topDeviceSuggestions.map(({ model, variant, compatibility }) => {
                      const activeDl = Object.values(activeDownloads).find(
                        (d) => d.variantId === variant.id || d.modelId === model.id
                      );
                      const pausedDl = !activeDl ? pausedDownloads[variant.id] : undefined;
                      const isStarting = Boolean(startingVariantIds[variant.id]);
                      const isInstalled = installedModels.some(
                        (inst) => inst.modelId === model.id || inst.variantId === variant.id
                      );
                      const pct =
                        activeDl && activeDl.totalBytes > 0
                          ? Math.min(100, Math.round((activeDl.downloadedBytes / activeDl.totalBytes) * 100))
                          : 0;

                      return (
                        <div
                          key={model.id}
                          className={`p-3 rounded-lg border flex flex-col justify-between gap-2 ${
                            compatibility.isTopDevicePick
                              ? 'border-[#107E57]/40 bg-emerald-500/[0.04]'
                              : 'border-[#EFECE6] dark:border-[#242420] bg-[#FAF9F6] dark:bg-[#191917]'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-[10.5px] font-semibold text-[#107E57]">
                                {compatibility.tierLabel}
                              </span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[#E5E4DF] dark:border-[#2E2E29] text-[#6E6D68]">
                                {compatibility.rating} · {compatibility.executionModeLabel}
                              </span>
                            </div>
                            <div className="text-xs font-semibold mt-1 truncate" title={model.name}>
                              {model.name}
                            </div>
                            <div className="text-[11px] text-[#6E6D68] mt-1 line-clamp-2">
                              {compatibility.reason}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#EAE8E1] dark:border-[#272723] text-[11px]">
                            <span className="font-mono text-[#6E6D68]">
                              {model.parameterCount} · {formatBytes(variant.sizeBytes)}
                            </span>
                            {isInstalled ? (
                              <button
                                type="button"
                                onClick={() => setTab('installed')}
                                className="inline-flex items-center gap-1 text-[#107E57] font-medium cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Installed</span>
                              </button>
                            ) : activeDl ? (
                              <span className="inline-flex items-center gap-1 font-mono text-[#107E57]">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>{activeDl.status === 'verifying' ? 'Verifying' : `${pct}%`}</span>
                              </span>
                            ) : isStarting ? (
                              <span className="inline-flex items-center gap-1 text-[#6E6D68]">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Starting...</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleDownload(model, variant.id)}
                                className="px-2.5 py-1 rounded bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                <span>{pausedDl ? 'Resume' : 'Download'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              <form onSubmit={handleSearchHf} className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#8C8B84] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      if (!e.target.value.trim()) setHfResults([]);
                    }}
                    placeholder="Filter curated models or press Enter to search Hugging Face GGUF repositories..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-xs outline-none focus:border-[#107E57]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searchingHf}
                  className="px-4 py-2 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] text-xs font-medium cursor-pointer inline-flex items-center gap-1.5"
                >
                  {searchingHf && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Search Hugging Face</span>
                </button>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {displayedCatalog.map((m) => {
                  const v = m.variants.find((x) => x.id === m.defaultVariantId) || m.variants[0];
                  const isInstalled = installedModels.some(
                    (inst) => inst.modelId === m.id || inst.variantId === v?.id
                  );
                  const activeDl = v
                    ? Object.values(activeDownloads).find(
                        (d) => d.variantId === v.id || d.modelId === m.id
                      )
                    : undefined;
                  const pausedDl = v && !activeDl ? pausedDownloads[v.id] : undefined;
                  const dlError = v && !activeDl ? downloadErrors[v.id] : undefined;
                  const isStarting = v ? Boolean(startingVariantIds[v.id]) : false;
                  const compatibility =
                    v && hardware
                      ? compatibilityByModelId.get(m.id) ||
                        evaluateModelForDevice(m, v, hardware, { lowMemoryMode })
                      : null;
                  const pct =
                    activeDl && activeDl.totalBytes > 0
                      ? Math.min(100, Math.round((activeDl.downloadedBytes / activeDl.totalBytes) * 100))
                      : 0;
                  const pausedPct =
                    pausedDl && pausedDl.totalBytes > 0
                      ? Math.min(100, Math.round((pausedDl.downloadedBytes / pausedDl.totalBytes) * 100))
                      : 0;
                  return (
                    <div
                      key={m.id}
                      className="p-4 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                              <span>{m.name}</span>
                              {compatibility?.isTopDevicePick && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[#107E57] text-[10px] font-semibold">
                                  Best for Device
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#6E6D68]">
                              {m.publisher} · {m.parameterCount}
                              {m.architecture ? ` · ${m.architecture}` : ''}
                              {m.license ? ` · ${m.license}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {m.recommendedForSql && (
                              <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-[#107E57] dark:text-[#10B981] text-[10px] font-medium">
                                SQL Recommended
                              </span>
                            )}
                            {compatibility && (
                              <span
                                className={`px-2 py-0.5 rounded border text-[10px] font-medium ${
                                  compatibility.rating === 'Excellent'
                                    ? 'bg-emerald-500/10 border-emerald-500/30 text-[#107E57]'
                                    : compatibility.rating === 'Good'
                                      ? 'bg-[#FAF9F6] dark:bg-[#1E1E1B] border-[#E5E4DF] dark:border-[#2E2E29] text-[#141413] dark:text-[#F4F4F2]'
                                      : compatibility.rating === 'Limited'
                                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
                                        : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                                }`}
                              >
                                {compatibility.rating}
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-xs text-[#55544F] dark:text-[#A3A199] m-0 leading-relaxed">
                          {m.description}
                        </p>
                        {compatibility && (
                          <div className="p-2 rounded-lg bg-[#FAF9F6] dark:bg-[#1A1A18] border border-[#EFECE6] dark:border-[#252522] text-[11px] space-y-0.5">
                            <div className="text-[#141413] dark:text-[#F4F4F2] font-medium">
                              {compatibility.tierLabel}: {compatibility.reason}
                            </div>
                            <div className="font-mono text-[10px] text-[#8C8B84]">
                              Mode: {compatibility.executionModeLabel} · Est. {formatBytes(compatibility.estimatedMemoryBytes)} · Context {compatibility.recommendedContextLimit.toLocaleString()}
                              {compatibility.recommendedGpuLayers > 0 ? ` · GPU Offload: ${compatibility.recommendedGpuLayers} layers` : ''}
                            </div>
                          </div>
                        )}
                      </div>

                      {v && (
                        <div className="pt-2 border-t border-[#EFECE6] dark:border-[#20201D] space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <div className="font-mono text-[#6E6D68] space-x-2">
                              <span>{v.quantization}</span>
                              <span>· {formatBytes(v.sizeBytes)}</span>
                              <span>· {v.contextLength.toLocaleString()} ctx</span>
                              <span>· Est. RAM {formatBytes(v.estimatedRAMBytes)}</span>
                            </div>
                            {isInstalled ? (
                              <button
                                type="button"
                                onClick={() => setTab('installed')}
                                className="inline-flex items-center gap-1 text-[#107E57] font-medium cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Installed</span>
                              </button>
                            ) : activeDl ? (
                              <div className="inline-flex items-center gap-1.5">
                                <span className="px-2.5 py-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 text-[#107E57] font-mono font-medium inline-flex items-center gap-1.5">
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  <span>
                                    {activeDl.status === 'verifying'
                                      ? 'Verifying...'
                                      : `Downloading ${pct}%`}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void geckoqlApi.invoke('models:pause-download', { downloadId: activeDl.id })}
                                  className="p-1.5 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] cursor-pointer"
                                  title="Pause download"
                                >
                                  <Pause className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void geckoqlApi.invoke('models:cancel-download', { downloadId: activeDl.id })}
                                  className="p-1.5 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-red-600 cursor-pointer"
                                  title="Cancel download"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : isStarting ? (
                              <button
                                type="button"
                                disabled
                                className="px-3 py-1 rounded-md bg-[#E5E4DF] dark:bg-[#262623] text-[#6E6D68] font-medium inline-flex items-center gap-1.5 cursor-not-allowed"
                              >
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Starting...</span>
                              </button>
                            ) : pausedDl ? (
                              <div className="inline-flex items-center gap-1.5">
                                <span className="font-mono text-[10.5px] text-[#6E6D68]">Paused {pausedPct}%</span>
                                <button
                                  type="button"
                                  onClick={() => void handleDownload(m, v.id)}
                                  className="px-3 py-1 rounded-md bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] font-medium inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Play className="w-3 h-3" />
                                  <span>Resume</span>
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleDownload(m, v.id)}
                                className="px-3 py-1 rounded-md bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                <span>Download</span>
                              </button>
                            )}
                          </div>

                          {activeDl && (
                            <div className="space-y-1">
                              <div className="w-full h-1.5 rounded-full bg-[#EFECE6] dark:bg-[#252522] overflow-hidden">
                                <div className="h-full bg-[#107E57] transition-all duration-200" style={{ width: `${pct}%` }} />
                              </div>
                              <div className="flex items-center justify-between font-mono text-[10px] text-[#8C8B84]">
                                <span>
                                  {formatBytes(activeDl.downloadedBytes)} / {formatBytes(activeDl.totalBytes)}
                                  {activeDl.bytesPerSecond > 0
                                    ? ` · ${(activeDl.bytesPerSecond / 1024 ** 2).toFixed(1)} MB/s`
                                    : ''}
                                </span>
                                {activeDl.estimatedSecondsRemaining !== undefined && (
                                  <span>{activeDl.estimatedSecondsRemaining}s left</span>
                                )}
                              </div>
                            </div>
                          )}

                          {dlError && (
                            <div className="text-[11px] text-red-600 dark:text-red-400 font-medium">
                              {dlError}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'installed' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-8 space-y-3">
                {installedModels.length === 0 ? (
                  <div className="p-8 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] text-center text-xs text-[#8C8B84]">
                    No local GGUF models installed. Download a model from Marketplace or import a .gguf file.
                  </div>
                ) : (
                  installedModels.map((inst) => {
                    const isLoaded = runtimeInstance?.state === 'RUNNING' && runtimeInstance.modelName === inst.name;
                    return (
                      <div
                        key={inst.id}
                        className="p-4 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <div className="text-sm font-semibold flex items-center gap-2">
                              <span>{inst.name}</span>
                              {isLoaded && (
                                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-[#107E57]">
                                  Loaded · RSS {formatBytes(runtimeInstance.memoryRssBytes || 0)}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-[#6E6D68] mt-0.5">
                              {inst.quantization} · {formatBytes(inst.sizeBytes)} · {inst.contextLength.toLocaleString()} ctx · {inst.localPath}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {isLoaded ? (
                              <button
                                type="button"
                                onClick={() => void unloadModel()}
                                className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Square className="w-3 h-3" />
                                <span>Unload</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void loadModel(inst.id, { contextSize, threads, gpuLayers, lowMemoryMode })
                                }
                                className="px-3 py-1.5 rounded-lg bg-[#107E57] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Play className="w-3 h-3" />
                                <span>Load Model</span>
                              </button>
                            )}
                            {!isLoaded && (
                              <button
                                type="button"
                                onClick={() =>
                                  void geckoqlApi.invoke('models:delete', { installationId: inst.id }).then(() => refreshModelsAndRuntime())
                                }
                                className="p-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] text-[#8C8B84] hover:text-red-600 cursor-pointer"
                                title="Delete installation"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {inst.verifiedCapabilities && Object.keys(inst.verifiedCapabilities).length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {Object.entries(inst.verifiedCapabilities).map(([cap, info]) => (
                              <span
                                key={cap}
                                className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                                  info?.verified
                                    ? 'border-emerald-500/30 bg-emerald-500/10 text-[#107E57]'
                                    : 'border-red-500/30 bg-red-500/10 text-red-600'
                                }`}
                              >
                                {cap}: {info?.verified ? 'verified' : 'failed'}
                                {info?.tokensPerSec ? ` (${info.tokensPerSec} tok/s)` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Runtime Parameters */}
              <aside className="lg:col-span-4 p-4 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] space-y-3 h-fit text-xs">
                <div className="flex items-center gap-2 font-semibold">
                  <Sliders className="w-4 h-4 text-[#107E57]" />
                  <span>Runtime Parameters</span>
                </div>
                <div>
                  <label className="flex justify-between text-[#6E6D68] mb-1">
                    <span>Context Size</span>
                    <span className="font-mono">{contextSize}</span>
                  </label>
                  <input
                    type="range"
                    min={2048}
                    max={32768}
                    step={2048}
                    value={contextSize}
                    onChange={(e) => setContextSize(Number(e.target.value))}
                    className="w-full accent-[#107E57]"
                  />
                </div>
                <div>
                  <label className="flex justify-between text-[#6E6D68] mb-1">
                    <span>CPU Threads</span>
                    <span className="font-mono">{threads}</span>
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={16}
                    value={threads}
                    onChange={(e) => setThreads(Number(e.target.value))}
                    className="w-full accent-[#107E57]"
                  />
                </div>
                <div>
                  <label className="flex justify-between text-[#6E6D68] mb-1">
                    <span>GPU Offload Layers (-ngl)</span>
                    <span className="font-mono">{gpuLayers}</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={99}
                    value={gpuLayers}
                    onChange={(e) => setGpuLayers(Number(e.target.value))}
                    className="w-full accent-[#107E57]"
                  />
                </div>
                <div>
                  <label className="flex justify-between text-[#6E6D68] mb-1">
                    <span>Temperature</span>
                    <span className="font-mono">{temperature}</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={temperature}
                    onChange={(e) => setTemperature(Number(e.target.value))}
                    className="w-full accent-[#107E57]"
                  />
                </div>
                <div>
                  <label className="flex justify-between text-[#6E6D68] mb-1">
                    <span>Token Limit</span>
                    <span className="font-mono">{maxTokens}</span>
                  </label>
                  <input
                    type="range"
                    min={128}
                    max={4096}
                    step={128}
                    value={maxTokens}
                    onChange={(e) => setMaxTokens(Number(e.target.value))}
                    className="w-full accent-[#107E57]"
                  />
                </div>
                <label className="flex items-center gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={lowMemoryMode}
                    onChange={(e) => setLowMemoryMode(e.target.checked)}
                    className="accent-[#107E57]"
                  />
                  <span>Low-memory mode (KV q8_0, 2K context cap)</span>
                </label>
              </aside>
            </div>
          )}

          {tab === 'lab' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <FlaskConical className="w-4 h-4 text-[#107E57]" />
                    <span>Model Benchmark &amp; Verification Lab (Non-Executing Validation)</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs">
                    {(['text', 'nl2sql', 'schema_sql', 'json'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setTestMode(mode)}
                        className={`px-2.5 py-1 rounded-md border cursor-pointer ${
                          testMode === mode
                            ? 'bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] border-transparent'
                            : 'border-[#E5E4DF] dark:border-[#2A2A26]'
                        }`}
                      >
                        {mode === 'text'
                          ? 'Text Prompt'
                          : mode === 'nl2sql'
                          ? 'NL → SQL'
                          : mode === 'schema_sql'
                          ? 'Schema SQL'
                          : 'JSON Output'}
                      </button>
                    ))}
                  </div>
                </div>

                <textarea
                  value={testPrompt}
                  onChange={(e) => setTestPrompt(e.target.value)}
                  rows={3}
                  className="w-full p-3 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#181816] text-xs font-mono outline-none"
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={runningTest}
                    onClick={() => void handleRunTest(false)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#107E57] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {runningTest && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Run Benchmark</span>
                  </button>
                  <button
                    type="button"
                    disabled={runningTest}
                    onClick={() => void handleRunTest(true)}
                    className="px-3.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] text-xs font-medium cursor-pointer"
                  >
                    Run &amp; Save for Model Comparison
                  </button>
                </div>

                {testMetrics && (
                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono pt-1 text-[#6E6D68]">
                    <span>Latency: {testMetrics.latencyMs} ms</span>
                    {testMetrics.ttftMs !== undefined && <span>TTFT: {testMetrics.ttftMs} ms</span>}
                    {testMetrics.tokPerSec !== undefined && <span>Speed: {testMetrics.tokPerSec} tok/s</span>}
                    {testMetrics.jsonValid !== undefined && (
                      <span className={testMetrics.jsonValid ? 'text-[#107E57]' : 'text-red-600'}>
                        JSON Valid: {testMetrics.jsonValid ? 'Yes' : 'No'}
                      </span>
                    )}
                  </div>
                )}

                {testOutput && (
                  <pre className="p-3 rounded-lg border border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#181816] text-xs font-mono whitespace-pre-wrap">
                    {testOutput}
                  </pre>
                )}
              </div>

              {compareOutputs.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {compareOutputs.map((c, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] space-y-2 text-xs"
                    >
                      <div className="flex justify-between font-semibold">
                        <span>{c.model}</span>
                        <span className="font-mono text-[#107E57]">
                          {c.tokPerSec ? `${c.tokPerSec} tok/s` : ''} {c.ttftMs ? `· TTFT ${c.ttftMs}ms` : ''}
                        </span>
                      </div>
                      <pre className="m-0 p-2 rounded bg-[#FAF9F6] dark:bg-[#181816] font-mono text-[11px] whitespace-pre-wrap">
                        {c.output}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'routing' && (
            <div className="max-w-2xl p-5 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] space-y-4 text-xs">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <Cpu className="w-4 h-4 text-[#107E57]" />
                <span>Adaptive Task-Aware Model Routing</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['adaptive', 'manual'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPolicyDraft({ ...policyDraft, mode: m })}
                    className={`p-3 rounded-lg border text-left cursor-pointer ${
                      policyDraft.mode === m
                        ? 'border-[#107E57] bg-emerald-500/[0.06]'
                        : 'border-[#E5E4DF] dark:border-[#2A2A26]'
                    }`}
                  >
                    <div className="font-semibold capitalize">{m} Routing</div>
                    <div className="text-[11px] text-[#6E6D68] mt-0.5">
                      {m === 'adaptive'
                        ? 'Routes simple queries to lightweight models and complex joins to larger coding models.'
                        : 'Always uses the currently loaded model without automatic switching.'}
                    </div>
                  </button>
                ))}
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-[#6E6D68] mb-1">Simple Intent &amp; Single-Table SQL Model</label>
                  <select
                    value={policyDraft.simpleTasksModelId || ''}
                    onChange={(e) => setPolicyDraft({ ...policyDraft, simpleTasksModelId: e.target.value || undefined })}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413]"
                  >
                    <option value="">Auto-select smallest verified model</option>
                    {installedModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.quantization})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[#6E6D68] mb-1">Complex Joins, Subqueries &amp; Optimization Model</label>
                  <select
                    value={policyDraft.complexSqlModelId || ''}
                    onChange={(e) => setPolicyDraft({ ...policyDraft, complexSqlModelId: e.target.value || undefined })}
                    className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413]"
                  >
                    <option value="">Auto-select highest verified SQL model</option>
                    {installedModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.quantization})
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={policyDraft.avoidUnnecessaryReloads}
                    onChange={(e) => setPolicyDraft({ ...policyDraft, avoidUnnecessaryReloads: e.target.checked })}
                    className="accent-[#107E57]"
                  />
                  <span>Avoid unnecessary model reloads when loaded model is capable</span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={policyDraft.preferLowMemory}
                    onChange={(e) => setPolicyDraft({ ...policyDraft, preferLowMemory: e.target.checked })}
                    className="accent-[#107E57]"
                  />
                  <HardDrive className="w-3.5 h-3.5 text-[#6E6D68]" />
                  <span>Prefer lower memory footprint models</span>
                </label>
              </div>

              <button
                type="button"
                onClick={() => void geckoqlApi.invoke('routing:set', policyDraft)}
                className="px-4 py-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] font-medium cursor-pointer"
              >
                Save Routing Policy
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

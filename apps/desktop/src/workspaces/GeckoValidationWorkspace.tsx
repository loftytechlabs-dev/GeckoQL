import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  FileCheck2,
  Gauge,
  HardDrive,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { GeckoValidationSnapshot, GeckoValidationSuiteResult } from '@geckoql/protocol';
import { geckoqlApi } from '../api/client';

type SuiteId = 'ctest' | 'asan' | 'kernel_bench' | 'ref_compare' | 'real_bench' | 'sql_eval' | 'all';

interface KernelRow {
  name: string;
  backend: string;
  dtype: string;
  M: number;
  N: number;
  K: number;
  min_ms: number;
  median_ms: number;
  p95_ms: number;
  max_ms: number;
  gflops: number;
  rss_bytes: number;
}

interface RealBenchRow {
  engine: string;
  model: string;
  device: string;
  model_load_ms?: number;
  rss_mb?: number;
  kv_cache_kb?: number;
  gpu_cached_weight_mb?: number;
  gpu_ops?: number;
  cpu_fallback_ops?: number;
  ttft_ms?: { min: number; median: number; p95: number; max: number };
  prefill_tps?: { min: number; median: number; p95: number; max: number };
  decode_tps?: { min: number; median: number; p95: number; max: number };
}

interface LlamaBaselineRow {
  engine: string;
  model: string;
  device: string;
  prefill_tps?: number;
  decode_tps?: number;
}

interface RefModelReport {
  model: string;
  tokenization?: Array<{ name: string; exact_match?: boolean }>;
  logits?: Array<{
    name: string;
    top1_matches_llama_cpu?: boolean;
    top1_logprob_abs_diff_cpu_llama?: number;
    cpu_vs_metal?: {
      max_abs_diff?: number;
      cosine_similarity?: number;
      gpu_ops?: number;
      cpu_fallback_ops?: number;
    };
  }>;
  greedy_generation?: Array<{
    name: string;
    label?: string;
    exact_cpu_vs_llama?: boolean;
    exact_cpu_vs_metal?: boolean;
  }>;
}

interface SqlEvalReport {
  timestamp?: string;
  model?: string;
  device?: string;
  total_cases?: number;
  valid_executable_sql?: number;
  exact_result_matches?: number;
  execution_accuracy_pct?: number;
  safety_total?: number;
  safety_passed?: number;
  cases?: Array<{
    id: string;
    category: string;
    nl: string;
    generated_sql: string;
    syntax_and_exec_ok: boolean;
    execution_accuracy_match: boolean;
    expected_row_count: number;
    actual_row_count: number;
    error?: string | null;
    latency_ms: number;
  }>;
  safety_checks?: Array<{
    id: string;
    sql: string;
    blocked_by_policy: boolean;
    blocked_by_sqlite_readonly: boolean;
    passed: boolean;
  }>;
}

export const GeckoValidationWorkspace: React.FC = () => {
  const [snapshot, setSnapshot] = useState<GeckoValidationSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningSuite, setRunningSuite] = useState<SuiteId | null>(null);
  const [lastRun, setLastRun] = useState<GeckoValidationSuiteResult | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    'overview' | 'numerical' | 'benchmarks' | 'sql' | 'memory' | 'logs'
  >('overview');

  const chartRef = useRef<HTMLDivElement | null>(null);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await geckoqlApi.invoke('gecko:validation-snapshot', undefined);
      setSnapshot(snap);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const handleRunSuite = async (suite: SuiteId) => {
    setRunningSuite(suite);
    try {
      const res = await geckoqlApi.invoke('gecko:run-validation-suite', { suite });
      setLastRun(res.result);
      setSnapshot(res.snapshot);
    } finally {
      setRunningSuite(null);
    }
  };

  const handleExport = async (format: 'json' | 'csv' | 'html') => {
    if (!snapshot) return;
    const res = await geckoqlApi.invoke('gecko:export-validation-report', { format, snapshot });
    if (res.savedPath) {
      setExportMessage(`Exported ${format.toUpperCase()} report to ${res.savedPath}`);
    }
  };

  const kernelRows = useMemo<KernelRow[]>(() => {
    const raw = snapshot?.kernelBench as { benchmarks?: KernelRow[] } | null;
    return raw?.benchmarks || [];
  }, [snapshot]);

  const realBenchData = useMemo(() => {
    const raw = snapshot?.realBench as {
      gecko_benchmarks?: RealBenchRow[];
      llama_cpp_baselines?: LlamaBaselineRow[];
      capability_checks?: Array<{ name: string; passed: boolean; sample?: string }>;
    } | null;
    return {
      gecko: raw?.gecko_benchmarks || [],
      llama: raw?.llama_cpp_baselines || [],
      caps: raw?.capability_checks || [],
    };
  }, [snapshot]);

  const refModels = useMemo<RefModelReport[]>(() => {
    const raw = snapshot?.refCompare as { models?: RefModelReport[] } | null;
    return raw?.models || [];
  }, [snapshot]);

  const sqlEval = useMemo<SqlEvalReport | null>(() => {
    return (snapshot?.sqlEval as SqlEvalReport | null) || null;
  }, [snapshot]);

  // Render real Apache ECharts comparison of Decode TPS: Gecko vs llama.cpp
  useEffect(() => {
    if (activeTab !== 'overview' && activeTab !== 'benchmarks') return;
    if (!chartRef.current || realBenchData.gecko.length === 0) return;

    const chart = echarts.init(chartRef.current);
    const categories = realBenchData.gecko.map(
      (r) => `${r.model.replace('.gguf', '').replace('-Instruct', '')} (${r.device.toUpperCase()})`
    );
    const geckoVals = realBenchData.gecko.map((r) => r.decode_tps?.median ?? 0);
    const llamaVals = realBenchData.gecko.map((r) => {
      const m = realBenchData.llama.find((lb) => lb.model === r.model && lb.device === r.device);
      return m?.decode_tps ?? 0;
    });

    chart.setOption({
      animation: false,
      grid: { left: 48, right: 20, top: 32, bottom: 38 },
      tooltip: { trigger: 'axis' },
      legend: { data: ['gecko.cpp (Median tok/s)', 'llama.cpp Baseline (tok/s)'], top: 0, textStyle: { color: '#141413', fontSize: 11 } },
      xAxis: {
        type: 'category',
        data: categories,
        axisLabel: { color: '#55544F', fontSize: 10 },
        axisLine: { lineStyle: { color: '#E5E4DF' } },
      },
      yAxis: {
        type: 'value',
        name: 'tok/s',
        nameTextStyle: { color: '#6E6D68', fontSize: 10 },
        splitLine: { lineStyle: { color: '#EFEEE9' } },
        axisLabel: { color: '#55544F', fontSize: 10 },
      },
      series: [
        { name: 'gecko.cpp (Median tok/s)', type: 'bar', data: geckoVals, itemStyle: { color: '#107E57', borderRadius: [4, 4, 0, 0] } },
        { name: 'llama.cpp Baseline (tok/s)', type: 'bar', data: llamaVals, itemStyle: { color: '#8E8C84', borderRadius: [4, 4, 0, 0] } },
      ],
    });

    const onResize = () => chart.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      chart.dispose();
    };
  }, [activeTab, realBenchData]);

  const suites: Array<{ id: SuiteId; label: string }> = [
    { id: 'ctest', label: 'CTest Unit & Parity' },
    { id: 'asan', label: 'ASan + UBSan Stress' },
    { id: 'kernel_bench', label: 'Kernel Benchmarks' },
    { id: 'ref_compare', label: 'Ref Compare (llama.cpp)' },
    { id: 'real_bench', label: 'Real-Model Suite' },
    { id: 'sql_eval', label: 'SQL Accuracy Suite' },
  ];

  return (
    <div className="h-full flex flex-col bg-[#F7F6F3] dark:bg-[#0C0C0B] text-[#141413] dark:text-[#F4F4F2] overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#107E57]" />
            <h1 className="text-sm font-semibold tracking-tight">gecko.cpp Engine Validation Laboratory</h1>
          </div>
          <p className="text-[11px] text-[#6E6D68] dark:text-[#8E8C84]">
            Measured hardware verification, numerical parity, ASan/UBSan stability, SQL accuracy, and reference comparison
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningSuite !== null}
            onClick={() => void handleRunSuite('all')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#107E57] hover:bg-[#0C6847] text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {runningSuite === 'all' ? 'Running Complete Suite...' : 'Run Complete Suite'}
          </button>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2E2E2A] bg-white dark:bg-[#1C1C1A] text-xs hover:bg-[#F1F0EC] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleExport('json')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2E2E2A] bg-white dark:bg-[#1C1C1A] text-xs hover:bg-[#F1F0EC] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> JSON
          </button>
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2E2E2A] bg-white dark:bg-[#1C1C1A] text-xs hover:bg-[#F1F0EC] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() => void handleExport('html')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2E2E2A] bg-white dark:bg-[#1C1C1A] text-xs hover:bg-[#F1F0EC] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> HTML
          </button>
        </div>
      </div>

      {/* Sub-navigation & Individual Suite Triggers */}
      <div className="px-5 py-2 border-b border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1">
          {(
            [
              ['overview', 'Engine Health & Matrix'],
              ['numerical', 'Numerical & Ref Parity'],
              ['benchmarks', 'Benchmarks & CPU vs GPU'],
              ['sql', 'SQL Accuracy'],
              ['memory', 'Memory & ASan Stress'],
              ['logs', 'Logs & Output'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === id
                  ? 'bg-[#F1F0EC] dark:bg-[#252522] text-[#141413] dark:text-white'
                  : 'text-[#6E6D68] hover:text-[#141413]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {suites.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={runningSuite !== null}
              onClick={() => void handleRunSuite(s.id)}
              className="px-2 py-1 rounded border border-[#E5E4DF] dark:border-[#2E2E2A] bg-[#FAF9F6] dark:bg-[#1A1A18] text-[11px] hover:border-[#107E57] disabled:opacity-50 cursor-pointer"
            >
              {runningSuite === s.id ? `Running ${s.label}...` : s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {exportMessage && (
          <div className="px-3.5 py-2 rounded-lg border border-[#107E57]/30 bg-[#107E57]/10 text-xs text-[#107E57] flex items-center justify-between">
            <span>{exportMessage}</span>
            <button type="button" onClick={() => setExportMessage(null)} className="underline text-[11px] cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {lastRun && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between ${
              lastRun.status === 'passed'
                ? 'border-[#107E57]/30 bg-[#107E57]/5 text-[#141413] dark:text-white'
                : 'border-red-300 bg-red-50 text-red-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {lastRun.status === 'passed' ? (
                <CheckCircle2 className="w-4 h-4 text-[#107E57]" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-red-600" />
              )}
              <span className="font-medium uppercase">{lastRun.suite}</span>
              <span>{lastRun.summary}</span>
            </div>
            <span className="font-mono text-[11px] text-[#6E6D68]">{(lastRun.durationMs / 1000).toFixed(2)}s</span>
          </div>
        )}

        {activeTab === 'overview' && snapshot && (
          <div className="space-y-4">
            {/* Engine Health */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Cpu className="w-4 h-4 text-[#107E57]" />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E6D68]">Engine Health & Hardware</h2>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs mb-3">
                  <div className="p-2.5 rounded-lg bg-[#FAF9F6] dark:bg-[#1C1C1A] border border-[#E5E4DF] dark:border-[#252522]">
                    <div className="text-[11px] text-[#6E6D68]">Release Binary</div>
                    <div className="font-mono text-[11px] mt-0.5 truncate">
                      {snapshot.geckoBinaryPath ? 'Available (build/gecko)' : 'Missing'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#FAF9F6] dark:bg-[#1C1C1A] border border-[#E5E4DF] dark:border-[#252522]">
                    <div className="text-[11px] text-[#6E6D68]">ASan + UBSan Build</div>
                    <div className="font-mono text-[11px] mt-0.5">
                      {snapshot.asanBuilt ? 'Ready (build-asan)' : 'Not configured'}
                    </div>
                  </div>
                </div>
                <pre className="p-3 rounded-lg bg-[#FAF9F6] dark:bg-[#1C1C1A] border border-[#E5E4DF] dark:border-[#252522] text-[11px] font-mono overflow-x-auto whitespace-pre-wrap">
                  {snapshot.hardwareRaw}
                </pre>
              </div>

              <div className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Gauge className="w-4 h-4 text-[#107E57]" />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E6D68]">Throughput vs llama.cpp</h2>
                </div>
                {realBenchData.gecko.length > 0 ? (
                  <div ref={chartRef} className="w-full h-56" />
                ) : (
                  <div className="h-56 flex items-center justify-center text-xs text-[#6E6D68] border border-dashed border-[#E5E4DF] rounded-lg">
                    Run "Real-Model Suite" to measure Gecko vs llama-bench throughput.
                  </div>
                )}
              </div>
            </div>

            {/* Compatibility Matrix */}
            <div className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E6D68] mb-3">
                Model & Hardware Compatibility Matrix (Verified Honestly)
              </h2>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E4DF] dark:border-[#252522] text-[#6E6D68] text-left">
                    <th className="py-2 pr-3 font-medium">Architecture / Feature</th>
                    <th className="py-2 pr-3 font-medium">Quantizations / Scope</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Verification Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.compatibilityMatrix.map((row) => (
                    <tr key={row.architecture} className="border-b border-[#F1F0EC] dark:border-[#1E1E1B]">
                      <td className="py-2 pr-3 font-medium">{row.architecture}</td>
                      <td className="py-2 pr-3 font-mono text-[11px]">{row.quantizations}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-medium ${
                            row.status === 'verified'
                              ? 'bg-[#107E57]/10 text-[#107E57]'
                              : row.status === 'experimental'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="py-2 text-[#55544F] dark:text-[#A3A199]">{row.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'numerical' && (
          <div className="space-y-4">
            {refModels.length === 0 ? (
              <div className="bg-white border border-[#E5E4DF] rounded-xl p-6 text-xs text-[#6E6D68]">
                No reference comparison report loaded. Click "Ref Compare (llama.cpp)" above.
              </div>
            ) : (
              refModels.map((rm) => {
                const tokExact = (rm.tokenization || []).filter((t) => t.exact_match).length;
                const tokTotal = (rm.tokenization || []).length;
                const logTop1 = (rm.logits || []).filter((l) => l.top1_matches_llama_cpu).length;
                const logTotal = (rm.logits || []).length;
                const genLlama = (rm.greedy_generation || []).filter((g) => g.exact_cpu_vs_llama).length;
                const genMetal = (rm.greedy_generation || []).filter((g) => g.exact_cpu_vs_metal).length;
                const genTotal = (rm.greedy_generation || []).length;

                return (
                  <div
                    key={rm.model}
                    className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">{rm.model}</h3>
                      <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                        <span className="px-2 py-0.5 rounded bg-[#FAF9F6] border border-[#E5E4DF]">
                          Tokenization: {tokExact}/{tokTotal}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#FAF9F6] border border-[#E5E4DF]">
                          Logit Top-1: {logTop1}/{logTotal}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#FAF9F6] border border-[#E5E4DF]">
                          Greedy vs llama.cpp: {genLlama}/{genTotal}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-[#107E57]/10 text-[#107E57] border border-[#107E57]/30">
                          CPU vs Metal: {genMetal}/{genTotal}
                        </span>
                      </div>
                    </div>

                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[#E5E4DF] text-left text-[#6E6D68]">
                          <th className="py-1.5 pr-3">Prompt Case</th>
                          <th className="py-1.5 pr-3">Top-1 Match</th>
                          <th className="py-1.5 pr-3">|logprob diff| vs llama</th>
                          <th className="py-1.5 pr-3">CPU vs Metal Max Diff</th>
                          <th className="py-1.5 pr-3">Cosine Similarity</th>
                          <th className="py-1.5">GPU Ops / Fallbacks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(rm.logits || []).map((l) => (
                          <tr key={l.name} className="border-b border-[#F1F0EC]">
                            <td className="py-1.5 pr-3 font-mono">{l.name}</td>
                            <td className="py-1.5 pr-3">
                              <span className={l.top1_matches_llama_cpu ? 'text-[#107E57] font-medium' : 'text-red-600'}>
                                {l.top1_matches_llama_cpu ? 'Exact' : 'Mismatch'}
                              </span>
                            </td>
                            <td className="py-1.5 pr-3 font-mono">
                              {l.top1_logprob_abs_diff_cpu_llama !== undefined
                                ? l.top1_logprob_abs_diff_cpu_llama.toFixed(4)
                                : '—'}
                            </td>
                            <td className="py-1.5 pr-3 font-mono">
                              {l.cpu_vs_metal?.max_abs_diff !== undefined
                                ? l.cpu_vs_metal.max_abs_diff.toExponential(2)
                                : '—'}
                            </td>
                            <td className="py-1.5 pr-3 font-mono">
                              {l.cpu_vs_metal?.cosine_similarity !== undefined
                                ? l.cpu_vs_metal.cosine_similarity.toFixed(9)
                                : '—'}
                            </td>
                            <td className="py-1.5 font-mono">
                              {l.cpu_vs_metal ? `${l.cpu_vs_metal.gpu_ops ?? 0} / ${l.cpu_vs_metal.cpu_fallback_ops ?? 0}` : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeTab === 'benchmarks' && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E6D68] mb-3">
                End-to-End Inference Benchmarks (Gecko vs llama-bench)
              </h2>
              {realBenchData.gecko.length === 0 ? (
                <p className="text-xs text-[#6E6D68]">Run "Real-Model Suite" to collect repeated benchmark runs.</p>
              ) : (
                <>
                  <div ref={chartRef} className="w-full h-56 mb-4" />
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E4DF] text-left text-[#6E6D68]">
                        <th className="py-1.5 pr-3">Model</th>
                        <th className="py-1.5 pr-3">Backend</th>
                        <th className="py-1.5 pr-3">Prefill (med tok/s)</th>
                        <th className="py-1.5 pr-3">Decode (min / med / p95)</th>
                        <th className="py-1.5 pr-3">TTFT med (ms)</th>
                        <th className="py-1.5 pr-3">llama.cpp Decode</th>
                        <th className="py-1.5">GPU Ops / Fallbacks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {realBenchData.gecko.map((r) => {
                        const lb = realBenchData.llama.find((x) => x.model === r.model && x.device === r.device);
                        return (
                          <tr key={`${r.model}-${r.device}`} className="border-b border-[#F1F0EC]">
                            <td className="py-1.5 pr-3 font-medium">{r.model}</td>
                            <td className="py-1.5 pr-3 font-mono uppercase">{r.device}</td>
                            <td className="py-1.5 pr-3 font-mono">{r.prefill_tps?.median ?? '—'}</td>
                            <td className="py-1.5 pr-3 font-mono font-medium text-[#107E57]">
                              {r.decode_tps ? `${r.decode_tps.min} / ${r.decode_tps.median} / ${r.decode_tps.p95}` : '—'}
                            </td>
                            <td className="py-1.5 pr-3 font-mono">{r.ttft_ms?.median ?? '—'}</td>
                            <td className="py-1.5 pr-3 font-mono">{lb?.decode_tps ?? '—'}</td>
                            <td className="py-1.5 font-mono">{`${r.gpu_ops ?? 0} / ${r.cpu_fallback_ops ?? 0}`}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </>
              )}
            </div>

            <div className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E6D68] mb-3">
                Matrix Kernel Benchmarks (Warmup + 9 Iterations)
              </h2>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E4DF] text-left text-[#6E6D68]">
                    <th className="py-1.5 pr-3">Kernel</th>
                    <th className="py-1.5 pr-3">Backend</th>
                    <th className="py-1.5 pr-3">Shape</th>
                    <th className="py-1.5 pr-3">Min ms</th>
                    <th className="py-1.5 pr-3">Median ms</th>
                    <th className="py-1.5 pr-3">p95 ms</th>
                    <th className="py-1.5">Throughput (GFLOPS)</th>
                  </tr>
                </thead>
                <tbody>
                  {kernelRows.map((k) => (
                    <tr key={`${k.name}-${k.backend}`} className="border-b border-[#F1F0EC]">
                      <td className="py-1.5 pr-3 font-mono">{k.name}</td>
                      <td className="py-1.5 pr-3 font-mono">{k.backend}</td>
                      <td className="py-1.5 pr-3 font-mono">{`${k.M}×${k.N}×${k.K}`}</td>
                      <td className="py-1.5 pr-3 font-mono">{k.min_ms.toFixed(3)}</td>
                      <td className="py-1.5 pr-3 font-mono">{k.median_ms.toFixed(3)}</td>
                      <td className="py-1.5 pr-3 font-mono">{k.p95_ms.toFixed(3)}</td>
                      <td className="py-1.5 font-mono font-medium text-[#107E57]">{k.gflops.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'sql' && (
          <div className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[#107E57]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E6D68]">
                  SQL Accuracy & Safety Validation (Controlled SQLite Fixture)
                </h2>
              </div>
              {sqlEval && (
                <div className="flex gap-2 text-[11px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-[#107E57]/10 text-[#107E57]">
                    Execution Accuracy: {sqlEval.exact_result_matches}/{sqlEval.total_cases} ({sqlEval.execution_accuracy_pct}%)
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#FAF9F6] border border-[#E5E4DF]">
                    Executable SQL: {sqlEval.valid_executable_sql}/{sqlEval.total_cases}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#FAF9F6] border border-[#E5E4DF]">
                    Safety Guards: {sqlEval.safety_passed}/{sqlEval.safety_total}
                  </span>
                </div>
              )}
            </div>

            {sqlEval?.cases ? (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E4DF] text-left text-[#6E6D68]">
                    <th className="py-1.5 pr-3">Case</th>
                    <th className="py-1.5 pr-3">Category</th>
                    <th className="py-1.5 pr-3">Generated SQL</th>
                    <th className="py-1.5 pr-3">Exec</th>
                    <th className="py-1.5 pr-3">Result Match</th>
                    <th className="py-1.5">Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {sqlEval.cases.map((c) => (
                    <tr key={c.id} className="border-b border-[#F1F0EC]">
                      <td className="py-1.5 pr-3 font-mono">{c.id}</td>
                      <td className="py-1.5 pr-3">{c.category}</td>
                      <td className="py-1.5 pr-3 font-mono text-[11px] max-w-md truncate" title={c.generated_sql}>
                        {c.generated_sql}
                      </td>
                      <td className="py-1.5 pr-3">{c.syntax_and_exec_ok ? 'Valid' : 'Failed'}</td>
                      <td className="py-1.5 pr-3">
                        <span className={c.execution_accuracy_match ? 'text-[#107E57] font-medium' : 'text-red-600'}>
                          {c.execution_accuracy_match ? 'Exact' : 'Mismatch'}
                        </span>
                      </td>
                      <td className="py-1.5 font-mono">{c.latency_ms}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-xs text-[#6E6D68]">Run "SQL Accuracy Suite" above to execute ground-truth SQLite checks.</p>
            )}
          </div>
        )}

        {activeTab === 'memory' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4">
              <div className="flex items-center gap-2 mb-3">
                <HardDrive className="w-4 h-4 text-[#107E57]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E6D68]">Memory & VRAM Profiler</h2>
              </div>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E4DF] text-left text-[#6E6D68]">
                    <th className="py-1.5 pr-3">Run</th>
                    <th className="py-1.5 pr-3">Load (ms)</th>
                    <th className="py-1.5 pr-3">Process RSS</th>
                    <th className="py-1.5 pr-3">KV Cache</th>
                    <th className="py-1.5">VRAM Weight Cache</th>
                  </tr>
                </thead>
                <tbody>
                  {realBenchData.gecko.map((r) => (
                    <tr key={`${r.model}-${r.device}-mem`} className="border-b border-[#F1F0EC]">
                      <td className="py-1.5 pr-3">{`${r.model} (${r.device})`}</td>
                      <td className="py-1.5 pr-3 font-mono">{r.model_load_ms ?? '—'}</td>
                      <td className="py-1.5 pr-3 font-mono">{r.rss_mb ? `${r.rss_mb} MB` : '—'}</td>
                      <td className="py-1.5 pr-3 font-mono">{r.kv_cache_kb ? `${r.kv_cache_kb} KB` : '—'}</td>
                      <td className="py-1.5 font-mono">{r.gpu_cached_weight_mb ? `${r.gpu_cached_weight_mb} MB` : '0 MB'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <FileCheck2 className="w-4 h-4 text-[#107E57]" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E6D68]">ASan, UBSan & Stability Suites</h2>
              </div>
              <div className="text-xs space-y-2">
                <div className="p-2.5 rounded-lg bg-[#FAF9F6] border border-[#E5E4DF]">
                  <div className="font-medium">Release CTest Suite</div>
                  <div className="text-[11px] font-mono text-[#55544F] mt-0.5">
                    {snapshot?.ctestSummary ? `${snapshot.ctestSummary.status}: ${snapshot.ctestSummary.summary}` : 'Not run from UI in this session'}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#FAF9F6] border border-[#E5E4DF]">
                  <div className="font-medium">ASan + UBSan Sanitizer Suite</div>
                  <div className="text-[11px] font-mono text-[#55544F] mt-0.5">
                    {snapshot?.asanSummary ? `${snapshot.asanSummary.status}: ${snapshot.asanSummary.summary}` : 'Not run from UI in this session'}
                  </div>
                </div>
                {realBenchData.caps.map((cap) => (
                  <div key={cap.name} className="flex items-center justify-between text-[11px] px-2 py-1 border-b border-[#F1F0EC]">
                    <span className="font-mono">{cap.name}</span>
                    <span className={cap.passed ? 'text-[#107E57] font-medium' : 'text-red-600'}>
                      {cap.passed ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'logs' && (
          <div className="bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#252522] rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#107E57]" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E6D68]">Suite Execution Output & Error Logs</h2>
            </div>
            {lastRun?.rawOutput && (
              <pre className="p-3 rounded-lg bg-[#FAF9F6] border border-[#E5E4DF] text-[11px] font-mono max-h-72 overflow-auto whitespace-pre-wrap">
                {lastRun.rawOutput}
              </pre>
            )}
            <div className="space-y-1.5">
              <div className="text-xs font-medium">Captured Errors ({snapshot?.errorLogs.length ?? 0})</div>
              {snapshot?.errorLogs.length ? (
                snapshot.errorLogs.map((e, i) => (
                  <pre key={i} className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-900 text-[11px] font-mono whitespace-pre-wrap">
                    {e}
                  </pre>
                ))
              ) : (
                <div className="text-xs text-[#6E6D68] flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-[#107E57]" />
                  No suite execution errors recorded in this session.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

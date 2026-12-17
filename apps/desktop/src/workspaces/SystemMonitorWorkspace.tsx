import React, { useEffect, useMemo, useState } from 'react';
import { Activity, CheckCircle2, Cpu, Database, Download, HardDrive, MemoryStick, Radio, Search, Server, Square, TerminalSquare, Trash2, Zap } from 'lucide-react';
import type { SystemMetricSample } from '@geckoql/shared';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';

const panel = 'rounded-[22px] border border-[#E0E8E0] dark:border-[#2B3930] bg-white dark:bg-[#171D19] shadow-[0_12px_34px_rgba(19,55,33,.04)]';

function bytes(value?: number | null): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(0)} MB`;
  return `${(value / 1024).toFixed(0)} KB`;
}

function Sparkline({ values, color, max = 100 }: { values: number[]; color: string; max?: number }) {
  const width = 300, height = 80;
  const path = values.map((value, index) => {
    const x = values.length > 1 ? index / (values.length - 1) * width : width;
    return `${index ? 'L' : 'M'}${x.toFixed(1)},${(height - Math.min(1, Math.max(0, value / max)) * height).toFixed(1)}`;
  }).join(' ');
  return <svg viewBox="0 0 300 80" preserveAspectRatio="none" className="w-full h-full overflow-visible" aria-hidden="true">
    {values.length > 1 && <><path d={`${path} L300,80 L0,80 Z`} fill={color} opacity=".10" /><path d={path} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" /></>}
  </svg>;
}

function Meter({ value, color = '#25825A' }: { value: number; color?: string }) {
  return <div className="h-1.5 rounded-full bg-[#E7EFE7] dark:bg-[#2C392E] overflow-hidden"><div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(100, value))}%`, backgroundColor: color }} /></div>;
}

function MetricCard({ label, value, detail, icon: Icon, values, color, max = 100 }: {
  label: string; value: string; detail: string; icon: React.ComponentType<{ className?: string }>;
  values: number[]; color: string; max?: number;
}) {
  return <div className={`${panel} p-4 min-w-0`}>
    <div className="flex justify-between items-center gap-2 text-[#6D7E71] dark:text-[#A5B4A7]"><span className="text-[10px] font-semibold uppercase tracking-[.15em]">{label}</span><Icon className="w-4 h-4" /></div>
    <div className="mt-4 text-[29px] leading-none font-semibold tracking-[-.055em] tabular-nums">{value}</div>
    <div className="mt-2 text-[11px] text-[#7D8D80] dark:text-[#A5B4A7] truncate" title={detail}>{detail}</div>
    <div className="mt-4 h-[38px]"><Sparkline values={values} color={color} max={max} /></div>
  </div>;
}

export const SystemMonitorWorkspace: React.FC = () => {
  const { hardware, metrics, logs, runtimeInstance, activeDownloads, activeConnection } = useGeckoqlStore();
  const [samples, setSamples] = useState<SystemMetricSample[]>([]);
  const [runningQueries, setRunningQueries] = useState<Array<{ queryId: string; connectionLabel: string; sql: string; startedAt: number }>>([]);
  const [logLevel, setLogLevel] = useState<'ALL' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG'>('ALL');
  const [logSearch, setLogSearch] = useState('');
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!metrics) return;
    setSamples((previous) => previous.at(-1)?.timestamp === metrics.timestamp ? previous : [...previous, metrics].slice(-60));
  }, [metrics]);
  useEffect(() => {
    let mounted = true;
    const refresh = () => { void geckoqlApi.invoke('db:running-queries', undefined).then((queries) => { if (mounted) setRunningQueries(queries); }).catch(() => {}); };
    refresh();
    const queryTimer = setInterval(refresh, 1500);
    const clockTimer = setInterval(() => setNow(Date.now()), 1000);
    return () => { mounted = false; clearInterval(queryTimer); clearInterval(clockTimer); };
  }, []);

  const memoryPct = metrics?.memoryTotalBytes ? metrics.memoryUsedBytes / metrics.memoryTotalBytes * 100 : 0;
  const cpuValues = samples.map((sample) => sample.cpuPercent);
  const memoryValues = samples.map((sample) => sample.memoryTotalBytes ? sample.memoryUsedBytes / sample.memoryTotalBytes * 100 : 0);
  const gpuValues = samples.filter((sample) => sample.gpuUtilizationPercent != null).map((sample) => sample.gpuUtilizationPercent || 0);
  const speedValues = samples.map((sample) => sample.tokensPerSecond);
  const downloads = Object.values(activeDownloads);
  const modelRunning = runtimeInstance?.state === 'RUNNING';
  const filteredLogs = useMemo(() => logs.filter((entry) => (logLevel === 'ALL' || entry.level === logLevel) && (!logSearch.trim() || `${entry.source} ${entry.message}`.toLowerCase().includes(logSearch.trim().toLowerCase()))), [logs, logLevel, logSearch]);

  return <div className="flex-1 overflow-y-auto bg-[#F4F7F2] dark:bg-[#101612] text-[#183326] dark:text-[#ECF4ED]">
    <div className="max-w-[1500px] mx-auto px-5 lg:px-8 py-7 space-y-5">
      <section className="relative overflow-hidden rounded-[26px] bg-[#10291E] text-white shadow-[0_24px_55px_rgba(11,52,31,.16)]">
        <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(circle at 80% -25%, rgba(102,196,137,.23), transparent 44%), radial-gradient(circle at 5% 120%, rgba(52,135,91,.20), transparent 34%)' }} />
        <div className="relative px-6 lg:px-8 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.2em] text-[#A6DDB7]"><span className="w-1.5 h-1.5 rounded-full bg-[#8ED5A6]" /> GeckoQL / Operations</div>
          <div className="flex items-center gap-2 text-[11px] text-white/55"><Radio className="w-3.5 h-3.5 text-[#9DE2B6]" /> Live · 1.5s updates <span className="text-white/25">/</span> {metrics ? new Date(metrics.timestamp).toLocaleTimeString() : 'Waiting for telemetry'}</div>
        </div>
        <div className="relative px-6 lg:px-8 py-7 grid lg:grid-cols-[minmax(0,1fr)_auto] gap-5 items-end">
          <div><div className="text-[11px] uppercase tracking-[.2em] text-[#8ABF9A]">Your system at a glance</div><h1 className="mt-2 text-[clamp(32px,3.3vw,48px)] leading-none font-semibold tracking-[-.055em]">System monitor<span className="text-[#9BDBAE]">.</span></h1><p className="mt-3 max-w-xl text-sm text-white/55">Performance, local inference, database work, downloads, and runtime events in one place.</p></div>
          <div className="flex flex-wrap gap-2 lg:justify-end">
            <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px]"><Database className="inline w-3.5 h-3.5 mr-1.5" />Database {activeConnection?.connected ? 'connected' : 'offline'}</span>
            <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px]"><Cpu className="inline w-3.5 h-3.5 mr-1.5" />Gecko {modelRunning ? 'running' : 'idle'}</span>
          </div>
        </div>
        <div className="relative grid grid-cols-2 md:grid-cols-4 border-t border-white/10">{[
          ['Active queries', runningQueries.length], ['Model requests', metrics?.activeRequests ?? 0], ['Downloads', downloads.length], ['Logged errors', logs.filter((entry) => entry.level === 'ERROR').length],
        ].map(([label, value]) => <div key={label} className="px-6 lg:px-8 py-3 border-r border-white/10 last:border-0"><div className="text-[10px] uppercase tracking-[.12em] text-white/40">{label}</div><div className="mt-1 text-lg font-semibold tabular-nums">{value}</div></div>)}</div>
      </section>

      <section className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <MetricCard label="CPU load" value={metrics ? `${metrics.cpuPercent.toFixed(1)}%` : '—'} detail={`${hardware?.cpu.physicalCores ?? '—'} cores · ${hardware?.cpu.logicalThreads ?? '—'} threads`} icon={Activity} values={cpuValues} color="#25825A" />
        <MetricCard label="System memory" value={metrics ? `${Math.round(memoryPct)}%` : '—'} detail={`${bytes(metrics?.memoryUsedBytes)} of ${bytes(metrics?.memoryTotalBytes)} used`} icon={MemoryStick} values={memoryValues} color="#5B8ED5" />
        <MetricCard label="GPU load" value={metrics?.gpuUtilizationPercent == null ? '—' : `${metrics.gpuUtilizationPercent.toFixed(1)}%`} detail={metrics?.gpuUtilizationPercent == null ? 'Utilization telemetry unavailable' : hardware?.primaryGPU?.model || 'GPU'} icon={HardDrive} values={gpuValues} color="#A177D2" />
        <MetricCard label="Inference speed" value={metrics?.tokensPerSecond ? `${metrics.tokensPerSecond.toFixed(1)}` : '—'} detail={modelRunning ? `tokens/s · ${metrics?.activeRequests ?? 0} requests` : 'No active local inference'} icon={Zap} values={speedValues} max={Math.max(1, ...speedValues)} color="#D28D4D" />
      </section>

      <section className="grid xl:grid-cols-[minmax(0,1.55fr)_minmax(310px,.85fr)] gap-4">
        <div className={`${panel} p-5 min-w-0`}><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2 text-sm font-semibold"><Activity className="w-4 h-4 text-[#25825A]" /> Performance timeline</div><p className="mt-1 text-[11px] text-[#829184]">{samples.length} live samples · last {samples.length > 1 ? Math.round((samples.at(-1)!.timestamp - samples[0].timestamp) / 1000) : 0} seconds</p></div><div className="flex gap-3 text-[10px] text-[#738375]"><span>● <span className="text-[#25825A]">CPU</span></span><span>● <span className="text-[#5B8ED5]">Memory</span></span></div></div>
          <div className="relative h-[190px] mt-5"><div className="absolute inset-0 flex flex-col justify-between">{[100, 75, 50, 25, 0].map((n) => <div key={n} className="flex items-center gap-3 text-[10px] text-[#9AAA9B]"><span className="w-7 text-right">{n}%</span><span className="flex-1 border-t border-[#E8EEE8] dark:border-[#2C392E]" /></div>)}</div><div className="absolute top-0 bottom-0 left-10 right-0"><Sparkline values={cpuValues} color="#25825A" /><div className="absolute inset-0"><Sparkline values={memoryValues} color="#5B8ED5" /></div></div></div>
          <div className="mt-3 pl-10 flex justify-between text-[10px] text-[#9AAA9B]"><span>Earlier</span><span>Now</span></div>
        </div>
        <div className={`${panel} p-5 min-w-0`}><div className="flex items-center justify-between"><div className="flex items-center gap-2 text-sm font-semibold"><Cpu className="w-4 h-4 text-[#25825A]" /> Local inference</div><span className="rounded-full bg-[#EDF4ED] dark:bg-[#263A2B] px-2 py-1 text-[10px] font-semibold text-[#368259]">{runtimeInstance?.state || 'IDLE'}</span></div>
          <div className="mt-5 rounded-2xl border border-[#E4ECE4] dark:border-[#304034] bg-[#F5F9F4] dark:bg-[#1B2920] p-4"><div className="text-[10px] uppercase tracking-[.14em] text-[#7B8A7D]">Loaded model</div><div className="mt-1 font-semibold text-sm truncate" title={runtimeInstance?.modelName}>{runtimeInstance?.modelName || 'No local model loaded'}</div>{[['Process memory', bytes(runtimeInstance?.memoryRssBytes)], ['Context window', runtimeInstance?.contextLength?.toLocaleString() || '—'], ['GPU layers', runtimeInstance?.gpuLayersOffloaded ?? '—']].map(([label, value]) => <div key={label} className="mt-3 flex justify-between text-[11px]"><span className="text-[#77877A]">{label}</span><span className="font-mono text-[#2C6441] dark:text-[#A8DCB4]">{value}</span></div>)}</div>
          <div className="mt-4 flex justify-between text-[11px] text-[#7B8A7D]"><span>Average latency</span><span className="font-mono">{metrics?.latencyMs ? `${Math.round(metrics.latencyMs)} ms` : '—'}</span></div><div className="mt-2 flex justify-between text-[11px] text-[#7B8A7D]"><span>GPU memory used</span><span className="font-mono">{bytes(metrics?.gpuMemoryUsedBytes)}</span></div>
        </div>
      </section>

      <section className="grid xl:grid-cols-2 gap-4">
        <div className={`${panel} overflow-hidden min-w-0`}><div className="px-5 py-4 border-b border-[#E8EEE7] dark:border-[#2C382E] flex items-center justify-between gap-3"><div className="flex items-center gap-2 text-sm font-semibold"><Database className="w-4 h-4 text-[#25825A]" /> Database activity</div><span className="text-[10px] text-[#829184]">{metrics?.activeConnections ?? (activeConnection?.connected ? 1 : 0)} connections</span></div><div className="p-5"><div className="text-[11px] font-medium">Running queries · {runningQueries.length}</div>{runningQueries.length ? <div className="mt-3 space-y-2">{runningQueries.map((query) => <div key={query.queryId} className="rounded-xl border border-[#E7EDE5] dark:border-[#2E3B30] p-3 flex items-center gap-3"><div className="min-w-0 flex-1"><div className="text-[11px] font-medium">{query.connectionLabel} <span className="font-mono text-[#8B9A8D]">· {Math.max(0, Math.floor((now - query.startedAt) / 1000))}s</span></div><div className="mt-1 truncate font-mono text-[10px] text-[#718075]" title={query.sql}>{query.sql}</div></div><button type="button" onClick={() => void geckoqlApi.invoke('db:cancel', { queryId: query.queryId })} title="Cancel query" aria-label="Cancel query" className="p-2 rounded-lg text-[#B4524C] hover:bg-[#FFF0ED] cursor-pointer"><Square className="w-3.5 h-3.5" /></button></div>)}</div> : <div className="mt-4 rounded-xl border border-dashed border-[#DCE6DC] dark:border-[#364539] py-6 text-center"><CheckCircle2 className="mx-auto w-5 h-5 text-[#83B998]" /><div className="mt-2 text-xs font-medium">Queue is clear</div><div className="mt-1 text-[11px] text-[#8B9A8D]">No SQL queries are running right now.</div></div>}</div></div>
        <div className={`${panel} overflow-hidden min-w-0`}><div className="px-5 py-4 border-b border-[#E8EEE7] dark:border-[#2C382E] flex items-center justify-between"><div className="flex items-center gap-2 text-sm font-semibold"><Download className="w-4 h-4 text-[#25825A]" /> Model downloads</div><span className="text-[10px] text-[#829184]">{downloads.length} active</span></div><div className="p-5">{downloads.length ? <div className="space-y-4">{downloads.map((download) => { const percent = download.totalBytes ? download.downloadedBytes / download.totalBytes * 100 : 0; return <div key={download.id}><div className="flex justify-between gap-2 text-[11px]"><span className="truncate font-medium" title={download.filename}>{download.filename}</span><span className="font-mono text-[#25825A]">{Math.round(percent)}%</span></div><div className="mt-2"><Meter value={percent} /></div><div className="mt-2 flex justify-between text-[10px] text-[#879587]"><span>{bytes(download.downloadedBytes)} / {bytes(download.totalBytes)}</span><span>{download.bytesPerSecond ? `${bytes(download.bytesPerSecond)}/s` : download.status}</span></div></div>; })}</div> : <div className="rounded-xl border border-dashed border-[#DCE6DC] dark:border-[#364539] py-6 text-center"><Download className="mx-auto w-5 h-5 text-[#9BB4A1]" /><div className="mt-2 text-xs font-medium">Nothing downloading</div><div className="mt-1 text-[11px] text-[#8B9A8D]">Model transfers will appear here.</div></div>}</div></div>
      </section>

      <section className="grid xl:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] gap-4">
        <div className={`${panel} p-5 min-w-0`}><div className="flex items-center gap-2 text-sm font-semibold"><Server className="w-4 h-4 text-[#25825A]" /> Host hardware</div><div className="mt-4 space-y-4 text-[11px]"><div><div className="text-[10px] uppercase tracking-[.13em] text-[#8B9A8D]">Processor</div><div className="mt-1 font-medium leading-5">{hardware?.cpu.model || 'Hardware information unavailable'}</div></div><div><div className="text-[10px] uppercase tracking-[.13em] text-[#8B9A8D]">Graphics</div><div className="mt-1 font-medium">{hardware?.primaryGPU?.model || 'No GPU detected'}</div><div className="mt-1 text-[#829184]">{hardware?.primaryGPU?.backend?.toUpperCase() || '—'}{hardware?.primaryGPU?.vramBytes ? ` · ${bytes(hardware.primaryGPU.vramBytes)} VRAM` : ''}</div></div><div><div className="text-[10px] uppercase tracking-[.13em] text-[#8B9A8D]">Storage</div>{hardware?.disks.length ? hardware.disks.slice(0, 3).map((disk) => <div key={disk.mount} className="mt-2"><div className="flex justify-between gap-2"><span className="font-mono truncate" title={disk.mount}>{disk.mount}</span><span className="text-[#839185] shrink-0">{bytes(disk.availableBytes)} free</span></div><div className="mt-1.5"><Meter value={disk.totalBytes ? disk.usedBytes / disk.totalBytes * 100 : 0} color={disk.totalBytes && disk.usedBytes / disk.totalBytes > .9 ? '#D66A56' : '#25825A'} /></div></div>) : <div className="mt-1 text-[#8B9A8D]">Storage data unavailable</div>}</div><div className="pt-3 border-t border-[#E7EEE7] dark:border-[#2C392E] flex justify-between gap-2 text-[#809082]"><span className="truncate">{hardware?.hostname || 'Local host'}</span><span className="shrink-0">{hardware?.platform || '—'} · {hardware?.cpu.architecture || '—'}</span></div></div></div>
        <div className={`${panel} overflow-hidden min-w-0 flex flex-col`}><div className="px-5 py-4 border-b border-[#E8EEE7] dark:border-[#2C382E] flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2 text-sm font-semibold"><TerminalSquare className="w-4 h-4 text-[#25825A]" /> Runtime events</div><div className="mt-1 text-[10px] text-[#8B9A8D]">{filteredLogs.length} shown · {logs.length} total</div></div><button type="button" onClick={() => void geckoqlApi.invoke('logs:clear', undefined).then(() => useGeckoqlStore.setState({ logs: [] }))} disabled={!logs.length} className="inline-flex items-center gap-1.5 text-[11px] text-[#8A9189] hover:text-[#B4524C] disabled:opacity-40 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /> Clear logs</button></div><div className="p-4 border-b border-[#E8EEE7] dark:border-[#2C382E] flex flex-wrap gap-2"><label className="relative min-w-[150px] flex-1"><Search className="absolute top-2.5 left-3 w-3.5 h-3.5 text-[#8D9A8D]" /><input value={logSearch} onChange={(event) => setLogSearch(event.target.value)} placeholder="Search events" aria-label="Search runtime events" className="w-full rounded-lg border border-[#E0E9DF] dark:border-[#334237] bg-[#F8FAF7] dark:bg-[#1B271F] pl-9 pr-3 py-2 text-[11px] outline-none focus:border-[#25825A]" /></label><select value={logLevel} onChange={(event) => setLogLevel(event.target.value as typeof logLevel)} aria-label="Filter runtime events by level" className="rounded-lg border border-[#E0E9DF] dark:border-[#334237] bg-[#F8FAF7] dark:bg-[#1B271F] px-3 py-2 text-[11px]"><option value="ALL">All levels</option><option value="ERROR">Errors</option><option value="WARN">Warnings</option><option value="INFO">Info</option><option value="DEBUG">Debug</option></select></div><div className="min-h-[220px] max-h-[310px] overflow-y-auto divide-y divide-[#EDF1EB] dark:divide-[#29372C]">{filteredLogs.length ? filteredLogs.map((entry) => <div key={entry.id} className="px-5 py-3 flex gap-3 text-[11px]"><span className="font-mono text-[#9AAA9B] shrink-0">{new Date(entry.timestamp).toLocaleTimeString()}</span><span className={`font-semibold shrink-0 ${entry.level === 'ERROR' ? 'text-[#C4524B]' : entry.level === 'WARN' ? 'text-[#BD8736]' : entry.level === 'INFO' ? 'text-[#25825A]' : 'text-[#8B9A8D]'}`}>{entry.level}</span><span className="min-w-0 break-words"><span className="text-[#78877A]">{entry.source} · </span>{entry.message}</span></div>) : <div className="h-[220px] flex flex-col items-center justify-center text-center"><CheckCircle2 className="w-6 h-6 text-[#8DBB9A]" /><div className="mt-2 text-xs font-medium">{logs.length ? 'No matching events' : 'All quiet'}</div><div className="mt-1 text-[11px] text-[#8B9A8D]">{logs.length ? 'Try another search or level.' : 'Runtime events will appear here.'}</div></div>}</div></div>
      </section>
      <div className="pb-2 flex justify-between text-[10px] text-[#98A69A]"><span>Local telemetry</span><span>Unavailable readings are shown as —</span></div>
    </div>
  </div>;
};

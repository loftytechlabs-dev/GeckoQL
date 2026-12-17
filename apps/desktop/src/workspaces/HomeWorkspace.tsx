import React, { useState } from 'react';
import {
  ArrowRight, BarChart3, Check, ChevronRight, CircleDot, Clock3,
  Cpu, Database, FileUp, FolderOpen, History, Layers3, Plus, Sparkles,
  TerminalSquare, Zap,
} from 'lucide-react';
import { rankModelsForDevice } from '@geckoql/shared';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';

const card = 'rounded-2xl border border-[#E7E7E2] dark:border-[#30322E] bg-white dark:bg-[#181B19] shadow-[0_8px_30px_rgba(20,33,27,0.035)]';

export const HomeWorkspace: React.FC = () => {
  const {
    savedProfiles, discoveredDatabases, history, sessions, installedModels, charts,
    hardware, catalogModels,
    runtimeInstance, workspaces, activeConnection, setActiveWorkspace,
    setConnectionModalOpen, connectDatabase, setPendingStudioSql,
    setActiveSessionId,
    setPendingCompilerPrompt,
  } = useGeckoqlStore();

  const [question, setQuestion] = useState('');

  const connected = Boolean(activeConnection?.connected);
  const modelRunning = runtimeInstance?.state === 'RUNNING';
  const topDevicePick =
    installedModels.length === 0 && hardware && catalogModels.length > 0
      ? rankModelsForDevice(catalogModels, hardware).find((r) => r.compatibility.isTopDevicePick)
      : undefined;
  const recentQueries = history.slice(0, 5);
  const recentChats = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4);
  const recentDurations = history.filter((item) => item.executionStatus === 'success' && item.durationMs > 0).slice(0, 14).reverse();
  const maxDuration = Math.max(1, ...recentDurations.map((item) => item.durationMs));
  const successCount = history.filter((item) => item.executionStatus === 'success').length;
  const firstTable = activeConnection?.tables[0]?.name;

  const askQuestion = (value = question) => {
    const prompt = value.trim();
    if (!prompt) return;
    setActiveSessionId(null);
    setPendingCompilerPrompt(prompt);
    setActiveWorkspace('compiler');
    setQuestion('');
  };

  const openSqlFile = async () => {
    const filePath = await geckoqlApi.invoke('app:select-file', {
      title: 'Open SQL Script',
      filters: [{ name: 'SQL Files', extensions: ['sql'] }],
    });
    if (!filePath) return;
    const preview = await geckoqlApi.invoke('data:import-preview', { filePath });
    if (preview.sqlText !== undefined) {
      setPendingStudioSql(preview.sqlText);
      setActiveWorkspace('studio');
    }
  };

  const importData = async () => {
    const filePath = await geckoqlApi.invoke('app:select-file', {
      title: 'Import Data File',
      filters: [{ name: 'Data Files', extensions: ['csv', 'xlsx', 'xls', 'json', 'sql'] }],
    });
    if (filePath) setActiveWorkspace('pipelines');
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F5F7F4] dark:bg-[#101310] text-[#18241E] dark:text-[#F0F5EF]">
      <div className="max-w-[1440px] mx-auto px-6 lg:px-10 py-8 space-y-7">
        <section className="relative overflow-hidden rounded-[28px] bg-[#10231D] text-white shadow-[0_24px_60px_rgba(7,48,32,0.16)]">
          <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(circle at 83% -25%, rgba(77,169,122,.25), transparent 42%), linear-gradient(120deg, #10231D, #153329)' }} />
          <div className="relative border-b border-white/10 px-7 lg:px-10 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-[10px] font-semibold uppercase tracking-[.22em] text-[#A5DEB6]"><span className="w-1.5 h-1.5 rounded-full bg-[#A5DEB6]" /> GeckoQL workspace <span className="text-white/25">/</span> Home</div>
            <button type="button" onClick={() => connected ? setActiveWorkspace('explorer') : setConnectionModalOpen(true)} className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[.06] px-3 py-1.5 text-[11px] text-white/75 hover:bg-white/10 cursor-pointer">
              <span className={'w-1.5 h-1.5 rounded-full ' + (connected ? 'bg-[#A5DEB6]' : 'bg-amber-300')} />
              {connected ? activeConnection?.targetLabel : 'Connect a database'} <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          <div className="relative grid lg:grid-cols-[minmax(0,1.05fr)_minmax(350px,.85fr)] gap-8 lg:gap-12 px-7 lg:px-10 py-8 lg:py-10">
            <div className="min-w-0 flex flex-col justify-center">
              <div className="text-[11px] uppercase tracking-[.24em] text-[#91C6A3]">An intelligence studio for your data</div>
              <h1 className="mt-4 text-[clamp(38px,4vw,62px)] leading-[1.02] font-semibold tracking-[-.055em]">From question<br />to <span className="font-serif italic font-normal text-[#B7F2C8]">clarity.</span></h1>
              <p className="mt-4 max-w-[460px] text-sm leading-6 text-white/60">Ask, explore, and build with the data already in your workspace.</p>
              <form onSubmit={(event) => { event.preventDefault(); askQuestion(); }} className="mt-7 max-w-[570px] flex items-center gap-2 rounded-2xl bg-[#F5F7F1] p-1.5 pl-4 shadow-[0_14px_35px_rgba(0,0,0,.14)] focus-within:ring-2 focus-within:ring-[#B7F2C8]">
                <Sparkles className="w-4 h-4 text-[#24714C] shrink-0" />
                <input value={question} onChange={(event) => setQuestion(event.target.value)} aria-label="Ask your database" placeholder="Ask your database a question..." className="min-w-0 flex-1 bg-transparent px-2 py-2 text-sm text-[#183326] placeholder:text-[#8C9B90] outline-none" />
                <button type="submit" disabled={!question.trim()} aria-label="Open question in AI Compiler" className="w-10 h-10 shrink-0 rounded-xl bg-[#1D6B47] text-white hover:bg-[#145537] disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center cursor-pointer transition-colors"><ArrowRight className="w-4 h-4" /></button>
              </form>
              <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-[#A5C9AE]">
                {firstTable && <button type="button" onClick={() => askQuestion('Show data from ' + firstTable)} className="hover:text-white cursor-pointer">Try “Show {firstTable}”</button>}
                <button type="button" onClick={() => setActiveWorkspace('compiler')} className="inline-flex items-center gap-1 hover:text-white cursor-pointer">Open AI Compiler <ArrowRight className="w-3 h-3" /></button>
              </div>
            </div>
            <div className="min-w-0 self-center rounded-[22px] border border-[#B7F2C8]/15 bg-[#0C1A15] shadow-[0_18px_50px_rgba(0,0,0,.16)] overflow-hidden">
              <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-3">
                <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.18em] text-[#A5C9AE]"><TerminalSquare className="w-3.5 h-3.5" /> Latest execution</div>
                <span className="inline-flex items-center gap-1.5 text-[10px] text-white/45"><span className="w-1.5 h-1.5 rounded-full bg-[#85D9A5]" /> Live history</span>
              </div>
              <div className="px-5 pt-4 pb-4">
                {recentQueries.length ? <>
                  <div className="flex items-center gap-3"><span className="text-[10px] font-mono text-[#83B995]">01</span><span className="text-[10px] uppercase tracking-[.14em] text-white/40">Question</span></div>
                  <div className="mt-1 pl-7 text-xs text-white/75 truncate">{recentQueries[0].naturalLanguage || 'SQL query'}</div>
                  <div className="mt-4 flex items-center gap-3"><span className="text-[10px] font-mono text-[#83B995]">02</span><span className="text-[10px] uppercase tracking-[.14em] text-white/40">Compiled SQL</span></div>
                  <pre className="mt-1 ml-7 min-h-[72px] max-h-[100px] overflow-hidden whitespace-pre-wrap break-words font-mono text-[12px] leading-6 text-[#D9F7DE]">{recentQueries[0].sql}</pre>
                </> : <>
                  <div className="text-[10px] uppercase tracking-[.14em] text-white/40">01 / Question</div>
                  <div className="mt-2 text-xs text-white/75">Your next query starts here</div>
                  <div className="mt-5 text-[10px] uppercase tracking-[.14em] text-white/40">02 / Compiled SQL</div>
                  <div className="mt-2 min-h-[72px] font-mono text-[12px] leading-6 text-[#D9F7DE]">SELECT insight<br />FROM your_database;</div>
                </>}
              </div>
              <div className="border-t border-white/10 grid grid-cols-3">
                <div className="px-4 py-3 border-r border-white/10"><div className="text-[10px] uppercase tracking-[.12em] text-white/40">03 / Result</div><div className="mt-1 text-xs font-medium text-[#B7F2C8]">{recentQueries.length ? (recentQueries[0].executionStatus === 'success' ? 'Success' : 'Error') : 'Ready'}</div></div>
                <div className="px-4 py-3 border-r border-white/10"><div className="text-[10px] uppercase tracking-[.12em] text-white/40">Queries</div><div className="mt-1 text-xs font-medium">{successCount}</div></div>
                <div className="px-4 py-3"><div className="text-[10px] uppercase tracking-[.12em] text-white/40">Duration</div><div className="mt-1 text-xs font-medium">{recentQueries.length ? recentQueries[0].durationMs + ' ms' : '—'}</div></div>
              </div>
              <button type="button" onClick={() => setActiveWorkspace('history')} className="w-full flex items-center justify-between border-t border-white/10 px-5 py-3 text-[11px] text-[#B7F2C8] hover:bg-white/[.05] cursor-pointer">Explore query history <ArrowRight className="w-3.5 h-3.5" /></button>
            </div>
          </div>
          <div className="relative grid grid-cols-2 md:grid-cols-4 border-t border-white/10">
            {[
              { title: 'Explore schema', detail: (activeConnection?.tables.length ?? 0) + ' tables', icon: Database, action: () => connected ? setActiveWorkspace('explorer') : setConnectionModalOpen(true) },
              { title: 'Write SQL', detail: 'Open studio', icon: TerminalSquare, action: () => setActiveWorkspace('studio') },
              { title: 'Create a visual', detail: charts.length + ' saved', icon: BarChart3, action: () => setActiveWorkspace('visual') },
              { title: 'Local models', detail: modelRunning ? 'Running' : installedModels.length > 0 ? installedModels.length + ' installed' : topDevicePick ? `Best: ${topDevicePick.model.name}` : '0 installed', icon: Cpu, action: () => setActiveWorkspace('models') },
            ].map((item) => <button key={item.title} type="button" onClick={item.action} className="group min-w-0 flex items-center gap-3 border-r border-b md:border-b-0 border-white/10 px-5 lg:px-7 py-4 text-left hover:bg-white/[.06] cursor-pointer transition-colors"><item.icon className="w-4 h-4 shrink-0 text-[#9DDBB0]" /><span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium">{item.title}</span><span className="block truncate mt-0.5 text-[10px] text-white/40">{item.detail}</span></span><ArrowRight className="w-3 h-3 shrink-0 text-white/30 group-hover:text-[#B7F2C8]" /></button>)}
          </div>
        </section>

        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)] gap-5">
          <div className="space-y-5 min-w-0">
            <section className={`${card} overflow-hidden`}>
              <div className="px-5 py-4 flex items-center justify-between border-b border-[#EEF0EB] dark:border-[#30322E]"><div><div className="text-[10px] uppercase tracking-[.16em] text-[#7F8C83]">Workspace pulse</div><h2 className="text-base font-semibold mt-0.5">Recent queries</h2></div><button type="button" onClick={() => setActiveWorkspace('history')} className="text-xs text-[#14734A] dark:text-[#7BD9A5] inline-flex items-center gap-1 cursor-pointer">View history <ArrowRight className="w-3.5 h-3.5" /></button></div>
              {recentQueries.length ? <div className="divide-y divide-[#F0F1ED] dark:divide-[#2A302B]">{recentQueries.map((query) => <button key={query.id} type="button" onClick={() => { setPendingStudioSql(query.sql); setActiveWorkspace('studio'); }} className="w-full px-5 py-3.5 flex items-center gap-3 text-left hover:bg-[#F8FAF7] dark:hover:bg-[#1D241F] cursor-pointer"><span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${query.executionStatus === 'success' ? 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40' : 'text-amber-700 bg-amber-50 dark:bg-amber-950/40'}`}>{query.executionStatus === 'success' ? <Check className="w-4 h-4" /> : <CircleDot className="w-4 h-4" />}</span><span className="min-w-0 flex-1"><span className="block text-xs font-medium truncate">{query.naturalLanguage || 'SQL query'}</span><span className="block mt-0.5 text-[11px] font-mono text-[#839087] truncate">{query.sql}</span></span><span className="text-[10px] text-[#839087] shrink-0">{query.durationMs} ms</span><ChevronRight className="w-3.5 h-3.5 text-[#AAB4AD]" /></button>)}</div> : <div className="px-5 py-10 text-center"><History className="w-6 h-6 mx-auto text-[#91AA98]" /><p className="text-xs text-[#7F8C83] mt-2">Your queries will appear here after the first run.</p></div>}
            </section>

            <section className={`${card} p-5`}><div className="flex items-center justify-between"><div><div className="text-[10px] uppercase tracking-[.16em] text-[#7F8C83]">Execution</div><h2 className="text-base font-semibold mt-0.5">Query activity</h2></div><span className="text-xs text-[#819087]">Last {recentDurations.length} successful runs</span></div><div className="h-24 flex items-end gap-1.5 mt-5 rounded-xl bg-[#F7F9F6] dark:bg-[#141A16] px-3 pt-3 pb-2">{recentDurations.length ? recentDurations.map((item) => <div key={item.id} title={`${item.durationMs} ms`} style={{ height: `${Math.max(14, Math.round(item.durationMs / maxDuration * 100))}%` }} className="flex-1 rounded-t bg-gradient-to-t from-[#176F4A] to-[#67C897] opacity-90" />) : <span className="m-auto text-xs text-[#8C9990]">Run a query to see activity</span>}</div><div className="flex items-center gap-2 mt-3 text-[11px] text-[#849187]"><Zap className="w-3.5 h-3.5 text-emerald-600" /> Each bar shows execution time in milliseconds</div></section>
          </div>

          <div className="space-y-5 min-w-0">
            <section className={`${card} overflow-hidden`}><div className="px-5 py-4 flex items-center justify-between border-b border-[#EEF0EB] dark:border-[#30322E]"><div><div className="text-[10px] uppercase tracking-[.16em] text-[#7F8C83]">Pick up where you left off</div><h2 className="text-base font-semibold mt-0.5">Recent chats</h2></div><History className="w-4 h-4 text-emerald-600" /></div><div className="p-2">{recentChats.length ? recentChats.map((session) => <button key={session.id} type="button" onClick={() => { setActiveSessionId(session.id); setActiveWorkspace('compiler'); }} className="w-full text-left rounded-xl px-3 py-2.5 flex items-center gap-3 hover:bg-[#F5F9F5] dark:hover:bg-[#1D241F] cursor-pointer"><span className="w-8 h-8 rounded-lg bg-[#EAF5EC] dark:bg-[#203429] text-emerald-700 flex items-center justify-center"><TerminalSquare className="w-4 h-4" /></span><span className="flex-1 min-w-0"><span className="block text-xs font-medium truncate">{session.title}</span><span className="block text-[10px] text-[#8A988C] mt-0.5 truncate">{session.connectionLabel} · {Math.ceil(session.turns.length / 2)} turns</span></span><ArrowRight className="w-3.5 h-3.5 text-[#9DADA1]" /></button>) : <p className="text-xs text-[#8A988C] px-3 py-6 text-center">No chats yet. Start in AI Compiler.</p>}</div></section>

            <section className={`${card} p-5`}><div className="flex items-center justify-between"><div><div className="text-[10px] uppercase tracking-[.16em] text-[#7F8C83]">Connections</div><h2 className="text-base font-semibold mt-0.5">Data sources</h2></div><button type="button" onClick={() => setConnectionModalOpen(true)} className="w-7 h-7 rounded-lg bg-[#EAF5EC] dark:bg-[#203429] text-emerald-700 flex items-center justify-center cursor-pointer" aria-label="Add database"><Plus className="w-4 h-4" /></button></div><div className="mt-3 space-y-2">{(savedProfiles.length ? savedProfiles : discoveredDatabases).slice(0, 3).map((source: any) => <div key={source.id} className="flex items-center gap-3 rounded-xl border border-[#EEF0EB] dark:border-[#30322E] px-3 py-2.5"><Database className="w-4 h-4 text-emerald-600 shrink-0" /><span className="min-w-0 flex-1"><span className="block text-xs font-medium truncate">{source.name}</span><span className="block text-[10px] text-[#8A988C]">{source.engine?.toUpperCase()}</span></span><button type="button" onClick={() => 'createdAt' in source ? void connectDatabase(source, false) : setConnectionModalOpen(true)} className="text-[11px] text-[#14734A] cursor-pointer">Connect</button></div>)}{savedProfiles.length === 0 && discoveredDatabases.length === 0 && <p className="text-xs text-[#8A988C] py-3">Add a database to get started.</p>}</div></section>

            <section className={`${card} px-5 py-4`}><div className="flex items-center gap-2 text-sm font-semibold"><Layers3 className="w-4 h-4 text-emerald-600" /> Quick tools</div><div className="grid grid-cols-2 gap-2 mt-3"><button type="button" onClick={() => void openSqlFile()} className="px-3 py-2 rounded-lg bg-[#F5F8F4] dark:bg-[#202620] text-xs inline-flex items-center gap-2 cursor-pointer"><FolderOpen className="w-3.5 h-3.5" /> Open SQL file</button><button type="button" onClick={() => void importData()} className="px-3 py-2 rounded-lg bg-[#F5F8F4] dark:bg-[#202620] text-xs inline-flex items-center gap-2 cursor-pointer"><FileUp className="w-3.5 h-3.5" /> Import data</button><button type="button" onClick={() => setActiveWorkspace('models')} className="px-3 py-2 rounded-lg bg-[#F5F8F4] dark:bg-[#202620] text-xs inline-flex items-center gap-2 cursor-pointer"><Cpu className="w-3.5 h-3.5" /> Models</button><button type="button" onClick={() => setActiveWorkspace('studio')} className="px-3 py-2 rounded-lg bg-[#F5F8F4] dark:bg-[#202620] text-xs inline-flex items-center gap-2 cursor-pointer"><Clock3 className="w-3.5 h-3.5" /> {workspaces.length} workspaces</button></div></section>
          </div>
        </div>
      </div>
    </div>
  );
};

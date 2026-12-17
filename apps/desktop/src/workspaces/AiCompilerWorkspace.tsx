import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Cpu,
  Database,
  KeyRound,
  Layers,
  History,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Table2,
  AlertCircle,
  Trash2,
} from 'lucide-react';
import type { CompilationResult, CompilerSession, CompilerSessionTurn, SqlTableSchema } from '@geckoql/shared';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';
import { SqlResultGrid } from '../components/SqlResultGrid';
import { GeckoLogo } from '../components/GeckoLogo';

export const AiCompilerWorkspace: React.FC = () => {
  const {
    activeConfig,
    activeConnection,
    schemaSnapshot,
    readOnlyMode,
    runtimeInstance,
    installedModels,
    providers,
    selectedProviderId,
    setSelectedProviderId,
    metrics,
    sessions,
    activeSessionId,
    upsertSession,
    deleteSession,
    setActiveSessionId,
    setConnectionModalOpen,
    refreshSchema,
    setActiveWorkspace,
    setPendingStudioSql,
    setPendingChartSql,
    pendingCompilerPrompt,
    setPendingCompilerPrompt,
    refreshHistory,
    loadModel,
  } = useGeckoqlStore();

  const [showSchemaSidebar, setShowSchemaSidebar] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<'chats' | 'schema'>('chats');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [showInspector, setShowInspector] = useState(true);
  const [schemaSearch, setSchemaSearch] = useState('');
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});
  const [inputText, setInputText] = useState('');
  const [isCompiling, setIsCompiling] = useState(false);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [selectedCompilationId, setSelectedCompilationId] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<{
    naturalLanguage: string;
    compilation: CompilationResult;
  } | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pendingCompilerPrompt) return;
    setInputText(pendingCompilerPrompt);
    setPendingCompilerPrompt(null);
  }, [pendingCompilerPrompt, setPendingCompilerPrompt]);

  const activeSession: CompilerSession | null = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const selectedCompilation: CompilationResult | null = useMemo(() => {
    if (!activeSession) return null;
    if (selectedCompilationId) {
      const match = activeSession.turns.find((t) => t.compilation?.id === selectedCompilationId)?.compilation;
      if (match) return match;
    }
    for (let i = activeSession.turns.length - 1; i >= 0; i--) {
      if (activeSession.turns[i].compilation) return activeSession.turns[i].compilation!;
    }
    return null;
  }, [activeSession, selectedCompilationId]);

  const filteredTables = useMemo(() => {
    const tables = activeConnection?.tables || [];
    if (!schemaSearch.trim()) return tables;
    const q = schemaSearch.toLowerCase();
    return tables.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.columns.some((c) => c.name.toLowerCase().includes(q))
    );
  }, [activeConnection?.tables, schemaSearch]);

  const toggleTable = (name: string) => {
    setExpandedTables((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const handleNewSession = () => {
    setActiveSessionId(null);
    setSelectedCompilationId(null);
    setPendingApproval(null);
  };

  const runCompileTurn = async (promptText: string, confirmedDestructive = false) => {
    const text = promptText.trim();
    if (!text || !activeConfig || !activeConnection?.connected) return;

    setIsCompiling(true);
    setPendingApproval(null);
    const now = Date.now();

    const baseSession: CompilerSession = activeSession || {
      id: `sess_${now}`,
      title: text.slice(0, 42),
      connectionId: activeConnection.connectionId,
      connectionLabel: activeConnection.targetLabel,
      engine: activeConfig.engine,
      turns: [],
      createdAt: now,
      updatedAt: now,
    };

    const userTurn: CompilerSessionTurn = {
      id: `turn_u_${now}`,
      role: 'user',
      text,
      createdAt: now,
    };

    const previousTurns = baseSession.turns
      .filter((t) => t.compilation?.sql)
      .map((t) => ({
        userText: t.compilation!.naturalLanguage,
        sql: t.compilation!.sql,
        tableName: t.compilation!.intent.entity || t.compilation!.ir.targetTables[0],
        rowCount: t.compilation!.result?.rowCount,
      }));

    try {
      const compilation = await geckoqlApi.invoke('compiler:compile', {
        naturalLanguage: text,
        config: activeConfig,
        previousTurns,
        previousSql: previousTurns[previousTurns.length - 1]?.sql,
        providerId: selectedProviderId,
        readOnly: readOnlyMode,
        autoExecute: confirmedDestructive ? true : true,
        ...(confirmedDestructive ? { confirmedDestructive: true } : {}),
      } as any);

      if (
        compilation.securityVerdict.requiresConfirmation &&
        !compilation.result &&
        compilation.validationIssues.length === 0 &&
        !confirmedDestructive
      ) {
        setPendingApproval({ naturalLanguage: text, compilation });
      }

      const assistantTurn: CompilerSessionTurn = {
        id: `turn_a_${Date.now()}`,
        role: 'assistant',
        text: compilation.explanation || 'Compilation finished.',
        compilation,
        createdAt: Date.now(),
      };

      const updated: CompilerSession = {
        ...baseSession,
        turns: [...baseSession.turns, userTurn, assistantTurn],
        updatedAt: Date.now(),
      };

      await upsertSession(updated);
      setSelectedCompilationId(compilation.id);
      if (compilation.result?.success && ['DDL', 'INSERT', 'UPDATE', 'DELETE'].includes(compilation.securityVerdict.statementCategory)) {
        await refreshSchema(true);
      }
      await refreshHistory();
      setTimeout(() => scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    } catch (err: any) {
      const errTurn: CompilerSessionTurn = {
        id: `turn_e_${Date.now()}`,
        role: 'assistant',
        text: err?.message || 'Compilation failed.',
        createdAt: Date.now(),
      };
      await upsertSession({
        ...baseSession,
        turns: [...baseSession.turns, userTurn, errTurn],
        updatedAt: Date.now(),
      });
    } finally {
      setIsCompiling(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || isCompiling) return;
    const text = inputText;
    setInputText('');
    void runCompileTurn(text);
  };

  const handleInspectTable = async (table: SqlTableSchema) => {
    if (!activeConfig) return;
    const q = activeConfig.engine === 'mysql' || activeConfig.engine === 'mariadb'
      ? `\`${table.name}\``
      : activeConfig.engine === 'mssql'
      ? `[${table.name}]`
      : `"${table.name}"`;
    const previewSql = activeConfig.engine === 'mssql'
      ? `SELECT TOP 25 * FROM ${q};`
      : `SELECT * FROM ${q} LIMIT 25;`;
    setPendingStudioSql(previewSql);
    setActiveWorkspace('studio');
  };

  const handleFixSql = async (failedSql: string, errorMessage: string) => {
    if (!activeConfig) return;
    const fixed = await geckoqlApi.invoke('compiler:fix-sql', {
      config: activeConfig,
      question: selectedCompilation?.naturalLanguage || failedSql,
      failedSql,
      errorMessage,
      providerId: selectedProviderId,
    });
    if (fixed.fixedSql) {
      setPendingStudioSql(fixed.fixedSql);
      setActiveWorkspace('studio');
    }
  };

  const activeProvider = providers.find((p) => p.id === selectedProviderId);
  const rssGb = runtimeInstance?.memoryRssBytes
    ? `${(runtimeInstance.memoryRssBytes / 1024 ** 3).toFixed(2)} GB`
    : '—';

  return (
    <div className="flex-1 flex min-h-0 bg-[#F7F6F3] dark:bg-[#0C0C0B]">
      {/* Left Schema Sidebar */}
      {showSchemaSidebar && (
        <aside className="w-[248px] shrink-0 border-r border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex flex-col min-h-0">
          <div className="px-3 py-2 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1" role="tablist" aria-label="Compiler sidebar">
              <button type="button" role="tab" aria-selected={sidebarTab === 'chats'} onClick={() => setSidebarTab('chats')} className={`px-2 py-1 rounded-md text-xs font-medium cursor-pointer ${sidebarTab === 'chats' ? 'bg-white dark:bg-[#22221F] text-[#107E57] shadow-sm' : 'text-[#6E6D68]'}`}>Chats</button>
              <button type="button" role="tab" aria-selected={sidebarTab === 'schema'} onClick={() => setSidebarTab('schema')} className={`px-2 py-1 rounded-md text-xs font-medium cursor-pointer ${sidebarTab === 'schema' ? 'bg-white dark:bg-[#22221F] text-[#107E57] shadow-sm' : 'text-[#6E6D68]'}`}>Schema</button>
            </div>
            {sidebarTab === 'schema' && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setConnectionModalOpen(true)}
                className="p-1 rounded hover:bg-[#EFECE6] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
                title="Connect / Switch Database"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void refreshSchema(true)}
                className="p-1 rounded hover:bg-[#EFECE6] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
                title="Refresh Schema"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
            )}
          </div>

          {sidebarTab === 'chats' ? (
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              <button type="button" onClick={handleNewSession} className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#1A1A18] text-xs font-medium text-[#107E57] cursor-pointer">
                <Plus className="w-3.5 h-3.5" /> New chat
              </button>
              <div className="px-2 pt-3 pb-1 text-[10px] uppercase tracking-wide text-[#8C8B84]">Previous chats</div>
              {[...sessions].sort((a, b) => b.updatedAt - a.updatedAt).map((session) => (
                <div key={session.id} className={`group rounded-lg ${session.id === activeSessionId ? 'bg-[#E9F4ED] dark:bg-[#173226] text-[#155C43]' : 'hover:bg-[#EFECE6] dark:hover:bg-[#22221F]'}`}>
                  <div className="flex items-center min-w-0">
                    <button type="button" onClick={() => { setActiveSessionId(session.id); setSelectedCompilationId(null); setPendingApproval(null); }} className="min-w-0 flex-1 text-left px-2.5 py-2 text-xs cursor-pointer">
                      <span className="flex items-center gap-2 min-w-0"><History className="w-3.5 h-3.5 shrink-0" /><span className="truncate font-medium">{session.title || 'Untitled chat'}</span></span>
                      <span className="block pl-[22px] mt-0.5 truncate text-[10px] text-[#8C8B84]">{session.connectionLabel} · {Math.ceil(session.turns.length / 2)} turns</span>
                    </button>
                    <button type="button" title={`Delete ${session.title || 'chat'}`} aria-label={`Delete ${session.title || 'chat'}`} onClick={() => setPendingDeleteId(session.id)} className="p-1.5 mr-1 text-[#8C8B84] hover:text-red-600 opacity-60 group-hover:opacity-100 focus:opacity-100 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                  {pendingDeleteId === session.id && (
                    <div className="px-2.5 pb-2 text-[11px]">
                      <p className="mb-1.5 text-[#6E6D68]">Delete this chat permanently?</p>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setPendingDeleteId(null)} className="px-2 py-1 rounded border border-[#D3D1C9] cursor-pointer">Cancel</button>
                        <button type="button" onClick={() => { void deleteSession(session.id).then(() => { setPendingDeleteId(null); setSelectedCompilationId(null); }); }} className="px-2 py-1 rounded bg-red-600 text-white cursor-pointer">Delete</button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {sessions.length === 0 && <p className="px-2 py-3 text-xs text-[#8C8B84]">Your conversations will appear here.</p>}
            </div>
          ) : (
          <>
          <div className="p-2.5 border-b border-[#E5E4DF] dark:border-[#252522]">
            {activeConnection?.connected ? (
              <button
                type="button"
                onClick={() => setConnectionModalOpen(true)}
                className="w-full p-2 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] text-left cursor-pointer hover:border-[#107E57]"
              >
                <div className="text-xs font-semibold truncate">{activeConnection.targetLabel}</div>
                <div className="flex items-center gap-1.5 text-[11px] text-[#107E57] dark:text-[#10B981] mt-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                  <span>Connected · {activeConnection.engine.toUpperCase()}</span>
                </div>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConnectionModalOpen(true)}
                className="w-full p-2.5 rounded-lg border border-dashed border-[#D3D1C9] dark:border-[#2E2E2A] text-xs text-[#6E6D68] hover:border-[#107E57] cursor-pointer"
              >
                + Connect database
              </button>
            )}

            <div className="relative mt-2">
              <Search className="w-3.5 h-3.5 text-[#8C8B84] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={schemaSearch}
                onChange={(e) => setSchemaSearch(e.target.value)}
                placeholder="Search schema..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] text-xs outline-none focus:border-[#107E57]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
            {activeConnection?.connected ? (
              <>
                <div className="px-2 py-1 text-[11px] font-medium text-[#6E6D68]">
                  Tables ({filteredTables.length})
                </div>
                {filteredTables.map((t) => {
                  const isOpen = Boolean(expandedTables[t.name]);
                  return (
                    <div key={`${t.schema || ''}.${t.name}`}>
                      <div className="flex items-center justify-between group rounded-md hover:bg-[#EFECE6] dark:hover:bg-[#1D1D1A] pr-1">
                        <button
                          type="button"
                          onClick={() => toggleTable(t.name)}
                          className="flex-1 flex items-center gap-1.5 px-1.5 py-1.5 text-left text-xs min-w-0 cursor-pointer"
                        >
                          {isOpen ? (
                            <ChevronDown className="w-3 h-3 text-[#8C8B84] shrink-0" />
                          ) : (
                            <ChevronRight className="w-3 h-3 text-[#8C8B84] shrink-0" />
                          )}
                          <Table2 className="w-3.5 h-3.5 text-[#6E6D68] shrink-0" />
                          <span className="font-medium truncate">{t.name}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleInspectTable(t)}
                          className="opacity-0 group-hover:opacity-100 text-[10px] font-mono px-1.5 py-0.5 rounded bg-white dark:bg-[#22221F] border border-[#E5E4DF] dark:border-[#2E2E2A] cursor-pointer"
                          title="Open in SQL Studio"
                        >
                          SQL
                        </button>
                      </div>

                      {isOpen && (
                        <div className="pl-6 pr-2 py-1 space-y-1">
                          {t.columns.map((c) => (
                            <div
                              key={c.name}
                              className="flex items-center justify-between gap-2 text-[11px] py-0.5"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                {c.primaryKey ? (
                                  <KeyRound className="w-3 h-3 text-[#107E57] shrink-0" />
                                ) : (
                                  <span className="w-3 text-center text-[10px] text-[#8C8B84] font-mono shrink-0">
                                    #
                                  </span>
                                )}
                                <span className="truncate text-[#2B2B28] dark:text-[#D9D7CE]">{c.name}</span>
                              </div>
                              <span className="font-mono text-[10px] text-[#8C8B84] uppercase shrink-0">
                                {c.type}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            ) : (
              <div className="p-3 text-xs text-[#8C8B84]">
                Connect a database to inspect tables, columns, and relationships.
              </div>
            )}
          </div>
          </>
          )}
        </aside>
      )}

      {/* Center Compiler & Conversation Area */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-white dark:bg-[#141413]">
        {/* Top Compiler Header */}
        <header className="h-12 px-4 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between gap-3 shrink-0 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setShowSchemaSidebar(!showSchemaSidebar)}
              className="p-1.5 rounded-md hover:bg-[#F1F0EC] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
              title="Toggle Schema Panel"
            >
              {showSchemaSidebar ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
            </button>
            <h1 className="text-sm font-semibold tracking-tight">AI Compiler</h1>
            <button
              type="button"
              onClick={handleNewSession}
              className="px-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-[11px] hover:bg-[#FAF9F6] dark:hover:bg-[#1D1D1A] cursor-pointer"
            >
              <span className="hidden xl:inline">New Session</span><span className="xl:hidden">New</span>
            </button>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setConnectionModalOpen(true)}
              className="px-2.5 py-1 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#1A1A18] text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5 text-[#107E57]" />
              <span className="max-w-[155px] truncate">{activeConnection?.targetLabel || 'Select DB'}</span>
            </button>

            <select
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#1A1A18] text-xs outline-none cursor-pointer"
              title="Select Inference Runtime / Provider"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.kind === 'local_llama'
                    ? 'Engine: llama.cpp'
                    : p.kind === 'local_gecko'
                    ? 'Engine: gecko.cpp'
                    : `Provider: ${p.name}`}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowInspector(!showInspector)}
              className="p-1.5 rounded-md hover:bg-[#F1F0EC] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
              title="Toggle Compiler Inspector"
            >
              {showInspector ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Stream */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {!activeConnection?.connected ? (
            <div className="max-w-lg mx-auto my-12 text-center space-y-4">
              <div className="w-11 h-11 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1C1A] border border-[#E5E4DF] dark:border-[#2A2A26] flex items-center justify-center mx-auto">
                <Database className="w-5 h-5 text-[#107E57]" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold">Connect a Database to Compile SQL</h2>
                <p className="text-xs text-[#6E6D68]">
                  GeckoQL compiles natural language using real introspected schema metadata, foreign keys, and engine-specific SQL dialect rules.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConnectionModalOpen(true)}
                className="px-4 py-2 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] text-xs font-medium cursor-pointer"
              >
                Connect Database
              </button>
            </div>
          ) : !activeSession || activeSession.turns.length === 0 ? (
            <div className="max-w-2xl mx-auto my-8 space-y-5">
              <div className="space-y-1">
                <div className="text-xs font-mono text-[#107E57] dark:text-[#10B981]">
                  {activeConnection.engine.toUpperCase()} · {activeConnection.targetLabel} · {activeConnection.tables.length} tables
                </div>
                <h2 className="text-lg font-semibold tracking-tight">
                  Ask your database in plain language
                </h2>
                <p className="text-xs text-[#6E6D68]">
                  Requests pass through Intent Analysis, Schema Context Retrieval, QueryIR Planning, Validation, Dialect Optimization, and Security Policy before execution.
                </p>
              </div>

              {installedModels.length === 0 && activeProvider?.kind === 'local_llama' && (
                <div className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs flex items-center justify-between gap-3">
                  <span>
                    Simple queries compile deterministically, while complex analytical SQL requires a loaded GGUF model or external provider.
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveWorkspace('models')}
                    className="px-2.5 py-1 rounded-md bg-white dark:bg-[#1C1C1A] border border-amber-500/30 font-medium shrink-0 cursor-pointer"
                  >
                    Open Models
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  activeConnection.tables[0]
                    ? `Show the top 10 rows from ${activeConnection.tables[0].name}`
                    : 'Show all tables in this database',
                  activeConnection.tables[0]
                    ? `Count records in ${activeConnection.tables[0].name}`
                    : 'Explain the database relationships',
                  'Find duplicate values or anomalies',
                  'Compare totals across categories',
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void runCompileTurn(prompt)}
                    className="p-3 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-[#FAF9F6] dark:bg-[#181816] hover:border-[#107E57] text-left text-xs font-medium transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto space-y-5">
              {activeSession.turns.map((turn) => {
                if (turn.role === 'user') {
                  return (
                    <div
                      key={turn.id}
                      className="rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-[#FAF9F6] dark:bg-[#181816] px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="text-sm font-medium text-[#141413] dark:text-[#F4F4F2]">
                        {turn.text}
                      </div>
                      <span className="text-[11px] font-mono text-[#8C8B84] shrink-0">
                        {new Date(turn.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  );
                }

                const cmp = turn.compilation;
                if (!cmp) {
                  return (
                    <div
                      key={turn.id}
                      className="rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-xs text-red-700 dark:text-red-400"
                    >
                      {turn.text}
                    </div>
                  );
                }

                const badgeStages = [
                  { label: 'Intent', ok: !cmp.clarificationRequired },
                  { label: 'Schema', ok: cmp.relevantTables.length > 0 },
                  { label: 'Compile', ok: Boolean(cmp.sql) },
                  { label: 'Validate', ok: cmp.validationIssues.length === 0 && cmp.securityVerdict.allowed },
                  { label: 'Execute', ok: Boolean(cmp.result?.success) },
                ];

                return (
                  <div
                    key={turn.id}
                    onClick={() => setSelectedCompilationId(cmp.id)}
                    className="space-y-3"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-7 h-7 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] flex items-center justify-center shrink-0 mt-0.5">
                        <GeckoLogo className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0 space-y-2.5">
                        <p className="text-sm text-[#2B2B28] dark:text-[#E8E6DF] m-0 leading-relaxed">
                          {turn.text}
                        </p>

                        {/* Pipeline Stage Chips (matching mockup!) */}
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {badgeStages.map((s, idx) => (
                            <React.Fragment key={s.label}>
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
                                  s.ok
                                    ? 'border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#191917] text-[#141413] dark:text-[#F4F4F2]'
                                    : 'border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-[#8C8B84]'
                                }`}
                              >
                                <span>{s.label}</span>
                                {s.ok && <Check className="w-3 h-3 text-[#107E57] dark:text-[#10B981]" />}
                              </span>
                              {idx < badgeStages.length - 1 && (
                                <span className="text-[#BDBBB3]">→</span>
                              )}
                            </React.Fragment>
                          ))}
                        </div>

                        {/* Compiled SQL Block */}
                        {cmp.sql && (
                          <div className="rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-[#FAF9F6] dark:bg-[#181816] overflow-hidden">
                            <div className="px-3.5 py-2 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between text-xs">
                              <span className="font-semibold text-[#141413] dark:text-[#F4F4F2]">
                                SQL (compiled){' '}
                                <span className="font-normal font-mono text-[10.5px] text-[#6E6D68]">
                                  · {cmp.modelUsed || 'compiler'}
                                </span>
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPendingStudioSql(cmp.sql);
                                    setActiveWorkspace('studio');
                                  }}
                                  className="text-[11px] font-medium text-[#6E6D68] hover:text-[#141413] dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Code2 className="w-3 h-3" />
                                  <span>Open in Studio</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard.writeText(cmp.sql);
                                    setCopiedTurnId(turn.id);
                                    setTimeout(() => setCopiedTurnId(null), 1500);
                                  }}
                                  className="text-[11px] font-medium text-[#6E6D68] hover:text-[#141413] dark:hover:text-white inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {copiedTurnId === turn.id ? (
                                    <Check className="w-3 h-3 text-[#107E57]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>{copiedTurnId === turn.id ? 'Copied' : 'Copy'}</span>
                                </button>
                              </div>
                            </div>
                            <pre className="m-0 p-3.5 text-xs font-mono text-[#141413] dark:text-[#E8E6DF] overflow-x-auto leading-relaxed">
                              {cmp.sql}
                            </pre>
                          </div>
                        )}

                        {/* Validation Errors */}
                        {cmp.validationIssues.length > 0 && (
                          <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/[0.05] text-xs text-red-700 dark:text-red-400 space-y-1">
                            <div className="font-semibold flex items-center gap-1.5">
                              <AlertCircle className="w-3.5 h-3.5" />
                              <span>Validation Blocked Execution</span>
                            </div>
                            <ul className="list-disc pl-5 m-0 space-y-0.5">
                              {cmp.validationIssues.map((iss, i) => (
                                <li key={i}>{iss}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Native Result Component */}
                        {cmp.result && (
                          <SqlResultGrid
                            sql={cmp.sql}
                            result={cmp.result}
                            onFixWithAi={handleFixSql}
                            onVisualize={(s) => {
                              setPendingChartSql(s);
                              setActiveWorkspace('visual');
                            }}
                          />
                        )}

                        {/* Follow-up Suggestion Chips */}
                        {cmp.suggestedFollowUps.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {cmp.suggestedFollowUps.map((sug) => (
                              <button
                                key={sug}
                                type="button"
                                onClick={() => {
                                  if (sug.toLowerCase().includes('chart')) {
                                    setPendingChartSql(cmp.sql);
                                    setActiveWorkspace('visual');
                                  } else {
                                    void runCompileTurn(sug);
                                  }
                                }}
                                className="px-2.5 py-1 rounded-full border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#181816] hover:border-[#107E57] text-[11px] text-[#45443F] dark:text-[#C8C6BE] cursor-pointer"
                              >
                                {sug}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Pending Destructive / Write Confirmation Card */}
              {pendingApproval && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/[0.06] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <ShieldAlert className="w-4 h-4 text-red-600" />
                    <span>
                      Approval Required: {pendingApproval.compilation.securityVerdict.statementCategory} Operation
                    </span>
                  </div>
                  {pendingApproval.compilation.securityVerdict.warnings.map((w, i) => (
                    <p key={i} className="text-xs text-amber-900 dark:text-amber-200 m-0">
                      {w}
                    </p>
                  ))}
                  {pendingApproval.compilation.affectedPreview && (
                    <div className="p-2.5 rounded-lg bg-white dark:bg-[#141413] border border-[#E5E4DF] dark:border-[#2A2A26] text-xs space-y-1">
                      <div className="font-medium">
                        Potentially affected rows (sample): {pendingApproval.compilation.affectedPreview.estimatedCount ?? 0}
                      </div>
                      <div className="text-[11px] text-[#6E6D68]">
                        {pendingApproval.compilation.affectedPreview.note}
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingApproval(null)}
                      className="px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#161614] text-xs font-medium cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void runCompileTurn(pendingApproval.naturalLanguage, true)}
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium cursor-pointer"
                    >
                      Confirm &amp; Execute
                    </button>
                  </div>
                </div>
              )}

              <div ref={scrollEndRef} />
            </div>
          )}
        </div>

        {/* Bottom Composer */}
        <form
          onSubmit={handleSubmit}
          className="px-5 pb-4 pt-2 border-t border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] shrink-0"
        >
          <div className="max-w-4xl mx-auto rounded-xl border border-[#DCDAD3] dark:border-[#2C2C28] bg-[#FAF9F6] dark:bg-[#181816] p-2.5 focus-within:border-[#107E57]">
            <textarea
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
              rows={2}
              disabled={!activeConnection?.connected || isCompiling}
              placeholder={
                activeConnection?.connected
                  ? 'Ask your database...'
                  : 'Connect a database first...'
              }
              className="w-full resize-none bg-transparent text-sm text-[#141413] dark:text-[#F4F4F2] placeholder:text-[#8C8B84] outline-none"
            />
            <div className="flex items-center justify-between pt-1.5">
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setConnectionModalOpen(true)}
                  className="px-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Database className="w-3 h-3 text-[#107E57]" />
                  <span>{activeConnection?.targetLabel || 'No DB'}</span>
                </button>
                {(selectedProviderId === 'local_llama' || selectedProviderId === 'local_gecko') && installedModels.length > 0 && (
                  <select
                    aria-label="Load local model"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) void loadModel(e.target.value, { engine: selectedProviderId });
                    }}
                    className="max-w-[230px] px-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-[11px] cursor-pointer"
                  >
                    <option value="">{runtimeInstance?.state === 'RUNNING' ? runtimeInstance.modelName : 'Load local model…'}</option>
                    {installedModels.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}
                  </select>
                )}
              </div>

              <button
                type="submit"
                disabled={!activeConnection?.connected || !inputText.trim() || isCompiling}
                className="w-8 h-8 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] flex items-center justify-center disabled:opacity-40 cursor-pointer"
                title="Compile & Run"
              >
                {isCompiling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </form>
      </main>

      {/* Right Expandable Compiler Inspector */}
      {showInspector && (
        <aside className="w-[300px] shrink-0 border-l border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex flex-col min-h-0">
          <div className="px-4 py-2.5 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between">
            <span className="text-xs font-semibold">Compiler inspector</span>
            <span className="text-[10.5px] font-mono text-[#6E6D68]">
              {selectedCompilation ? `${selectedCompilation.totalCompileMs} ms` : 'Idle'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Query Plan / IR */}
            <section className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Layers className="w-3.5 h-3.5 text-[#107E57]" />
                <span>Query plan</span>
              </div>

              {selectedCompilation ? (
                <div className="space-y-2.5 pl-1">
                  {selectedCompilation.ir.targetTables.map((tbl) => (
                    <div key={tbl} className="flex items-start gap-2.5 text-xs">
                      <span className="w-2 h-2 rounded-full bg-[#10B981] mt-1.5 shrink-0" />
                      <div>
                        <div className="font-medium">Scan {tbl}</div>
                        <div className="text-[11px] font-mono text-[#6E6D68]">
                          {selectedCompilation.ir.filters.length > 0
                            ? `Filter: ${selectedCompilation.ir.filters.map((f) => `${f.column} ${f.operator} ${f.value ?? ''}`).join(' AND ')}`
                            : `Target operation: ${selectedCompilation.intent.kind}`}
                        </div>
                      </div>
                    </div>
                  ))}
                  {selectedCompilation.ir.joins.map((j, i) => (
                    <div key={i} className="flex items-start gap-2.5 text-xs">
                      <span className="w-2 h-2 rounded-full bg-[#10B981] mt-1.5 shrink-0" />
                      <div>
                        <div className="font-medium">Join {j.toTable}</div>
                        <div className="text-[11px] font-mono text-[#6E6D68]">
                          {j.fromTable}.{j.fromColumn} → {j.toTable}.{j.toColumn}
                        </div>
                      </div>
                    </div>
                  ))}
                  {selectedCompilation.ir.aggregations.map((a, i) => (
                    <div key={i} className="flex items-start gap-2.5 text-xs">
                      <span className="w-2 h-2 rounded-full bg-[#10B981] mt-1.5 shrink-0" />
                      <div>
                        <div className="font-medium">Aggregate {a.alias}</div>
                        <div className="text-[11px] font-mono text-[#6E6D68]">
                          {a.fn}({a.column})
                          {selectedCompilation.ir.grouping.length > 0
                            ? ` GROUP BY ${selectedCompilation.ir.grouping.map((g) => g.column).join(', ')}`
                            : ''}
                        </div>
                      </div>
                    </div>
                  ))}
                  {selectedCompilation.ir.sorting.length > 0 && (
                    <div className="flex items-start gap-2.5 text-xs">
                      <span className="w-2 h-2 rounded-full bg-[#10B981] mt-1.5 shrink-0" />
                      <div>
                        <div className="font-medium">Sort</div>
                        <div className="text-[11px] font-mono text-[#6E6D68]">
                          ORDER BY {selectedCompilation.ir.sorting.map((s) => `${s.expression} ${s.direction}`).join(', ')}
                        </div>
                      </div>
                    </div>
                  )}
                  {selectedCompilation.ir.limit !== undefined && (
                    <div className="flex items-start gap-2.5 text-xs">
                      <span className="w-2 h-2 rounded-full bg-[#10B981] mt-1.5 shrink-0" />
                      <div>
                        <div className="font-medium">Limit</div>
                        <div className="text-[11px] font-mono text-[#6E6D68]">
                          LIMIT {selectedCompilation.ir.limit}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-xs text-[#8C8B84]">
                  Run a natural-language query to inspect the structured IR plan and stage timings.
                </div>
              )}
            </section>

            {/* Stage Timings */}
            {selectedCompilation && (
              <section className="space-y-2 border-t border-[#E5E4DF] dark:border-[#252522] pt-4">
                <div className="text-xs font-semibold">Pipeline Diagnostics</div>
                <div className="space-y-1.5">
                  {selectedCompilation.stages.map((st) => (
                    <div
                      key={st.stage}
                      className="flex items-center justify-between gap-2 text-[11px] py-0.5"
                      title={st.summary}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <CheckCircle2
                          className={`w-3 h-3 shrink-0 ${
                            st.status === 'passed'
                              ? 'text-[#107E57]'
                              : st.status === 'failed'
                              ? 'text-red-600'
                              : st.status === 'warning' || st.status === 'awaiting_approval'
                              ? 'text-amber-500'
                              : 'text-[#A1A09A]'
                          }`}
                        />
                        <span className="truncate">{st.label}</span>
                      </div>
                      <span className="font-mono text-[#6E6D68] shrink-0">{st.durationMs}ms</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Local Inference Diagnostics */}
            <section className="space-y-2 border-t border-[#E5E4DF] dark:border-[#252522] pt-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Cpu className="w-3.5 h-3.5 text-[#107E57]" />
                <span>Local inference</span>
              </div>
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#6E6D68]">Model</span>
                  <span className="font-medium truncate max-w-[160px]">
                    {runtimeInstance?.modelName || activeProvider?.name || 'None'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6E6D68]">Status</span>
                  <span className="font-mono">{runtimeInstance?.state || 'STOPPED'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6E6D68]">Memory (RSS)</span>
                  <span className="font-mono">{rssGb}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6E6D68]">Throughput</span>
                  <span className="font-mono">
                    {metrics?.tokensPerSecond ? `${metrics.tokensPerSecond} tokens/s` : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6E6D68]">Context window</span>
                  <span className="font-mono">
                    {runtimeInstance?.contextLength ? runtimeInstance.contextLength.toLocaleString() : '—'}
                  </span>
                </div>
                {schemaSnapshot && (
                  <div className="flex justify-between">
                    <span className="text-[#6E6D68]">Inferred FKs</span>
                    <span className="font-mono">{schemaSnapshot.inferredRelationships.length}</span>
                  </div>
                )}
              </div>
            </section>
          </div>
        </aside>
      )}
    </div>
  );
};

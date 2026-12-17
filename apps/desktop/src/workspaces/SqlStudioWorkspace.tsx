import React, { useEffect, useMemo, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import {
  Check,
  Columns2,
  Database,
  FileCode2,
  GitCommitHorizontal,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import type {
  ExplainPlanResult,
  OptimizationRecommendation,
  SqlQueryResult,
} from '@geckoql/shared';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';
import { SqlResultGrid } from '../components/SqlResultGrid';

interface EditorTab {
  id: string;
  title: string;
  sql: string;
  scriptId?: string;
}

function formatSqlBasic(sql: string): string {
  return sql
    .replace(/\s+/g, ' ')
    .replace(/\b(SELECT|FROM|WHERE|INNER JOIN|LEFT JOIN|RIGHT JOIN|JOIN|GROUP BY|HAVING|ORDER BY|LIMIT|UNION|INSERT INTO|VALUES|UPDATE|SET|DELETE FROM)\b/gi, (m) => `\n${m.toUpperCase()}`)
    .trim();
}

export const SqlStudioWorkspace: React.FC = () => {
  const {
    theme,
    activeConfig,
    activeConnection,
    readOnlyMode,
    scripts,
    pendingStudioSql,
    setPendingStudioSql,
    setConnectionModalOpen,
    refreshSchema,
    refreshHistory,
    setActiveWorkspace,
    setPendingChartSql,
    selectedProviderId,
    runtimeInstance,
  } = useGeckoqlStore();

  const [tabs, setTabs] = useState<EditorTab[]>([
    { id: 'tab_1', title: 'Query 1.sql', sql: '-- Write SQL or use AI Assistant (⌘Enter to run)\nSELECT 1 AS status;\n' },
  ]);
  const [activeTabId, setActiveTabId] = useState('tab_1');
  const [splitTabId, setSplitTabId] = useState<string | null>(null);
  const [runningQueryId, setRunningQueryId] = useState<string | null>(null);
  const [result, setResult] = useState<SqlQueryResult | null>(null);
  const [explainPlan, setExplainPlan] = useState<ExplainPlanResult | null>(null);
  const [optimizations, setOptimizations] = useState<OptimizationRecommendation[]>([]);
  const [bottomPanel, setBottomPanel] = useState<'results' | 'explain' | 'optimize'>('results');
  const [activeTxId, setActiveTxId] = useState<string | null>(null);
  const [showScriptsSidebar, setShowScriptsSidebar] = useState(true);
  const [showAiPane, setShowAiPane] = useState(true);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiProposedSql, setAiProposedSql] = useState<string | null>(null);
  const [aiWorking, setAiWorking] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{ sql: string; reason: string; previewCount?: number } | null>(null);

  const editorRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);

  const activeTab = useMemo(() => tabs.find((t) => t.id === activeTabId) || tabs[0], [tabs, activeTabId]);
  const splitTab = useMemo(() => tabs.find((t) => t.id === splitTabId) || null, [tabs, splitTabId]);

  useEffect(() => {
    if (pendingStudioSql) {
      const id = `tab_${Date.now()}`;
      setTabs((prev) => [...prev, { id, title: `Query ${prev.length + 1}.sql`, sql: pendingStudioSql }]);
      setActiveTabId(id);
      setPendingStudioSql(null);
    }
  }, [pendingStudioSql, setPendingStudioSql]);

  // Register schema-aware autocomplete in Monaco
  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco || !activeConnection?.tables) return;
    const disposable = monaco.languages.registerCompletionItemProvider('sql', {
      provideCompletionItems: () => {
        const suggestions: any[] = [];
        for (const t of activeConnection.tables) {
          suggestions.push({
            label: t.name,
            kind: monaco.languages.CompletionItemKind.Class,
            insertText: t.name,
            detail: `${t.type} (${t.columns.length} cols)`,
          });
          for (const c of t.columns) {
            suggestions.push({
              label: `${t.name}.${c.name}`,
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: c.name,
              detail: `${c.type}${c.primaryKey ? ' PK' : ''}`,
            });
          }
        }
        return { suggestions };
      },
    });
    return () => disposable.dispose();
  }, [activeConnection?.tables]);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      void handleRunQuery();
    });
  };

  const updateTabSql = (id: string, sql: string) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, sql } : t)));
  };

  const getSelectedOrAllSql = (): string => {
    const editor = editorRef.current;
    if (editor) {
      const sel = editor.getSelection();
      const model = editor.getModel();
      if (sel && model && !sel.isEmpty()) {
        const selected = model.getValueInRange(sel).trim();
        if (selected) return selected;
      }
    }
    return activeTab.sql.trim();
  };

  const handleRunQuery = async (overrideSql?: string, confirmedDestructive = false) => {
    if (!activeConfig || !activeConnection?.connected) {
      setConnectionModalOpen(true);
      return;
    }
    const sqlToRun = (overrideSql ?? getSelectedOrAllSql()).trim();
    if (!sqlToRun) return;

    if (!confirmedDestructive) {
      const verdict = await geckoqlApi.invoke('db:inspect-sql', {
        sql: sqlToRun,
        engine: activeConfig.engine,
        readOnly: readOnlyMode,
      });
      if (!verdict.allowed) {
        setResult({
          success: false,
          columns: [],
          rows: [],
          rowCount: 0,
          durationMs: 0,
          error: verdict.reason || 'Blocked by read-only policy.',
          errorClassification: 'policy',
        });
        setBottomPanel('results');
        return;
      }
      if (verdict.requiresConfirmation) {
        const preview = await geckoqlApi.invoke('db:preview-affected', { config: activeConfig, sql: sqlToRun });
        setConfirmDialog({
          sql: sqlToRun,
          reason: verdict.warnings.join(' ') || `Confirm ${verdict.statementCategory} execution.`,
          previewCount: preview.estimatedCount,
        });
        return;
      }
    }

    setConfirmDialog(null);
    const queryId = `studio_${Date.now()}`;
    setRunningQueryId(queryId);
    setBottomPanel('results');
    try {
      const res = await geckoqlApi.invoke('db:execute', {
        config: activeConfig,
        query: sqlToRun,
        readOnly: readOnlyMode,
        confirmedDestructive,
        queryId,
      });
      setResult(res);
      await geckoqlApi.invoke('history:add', {
        id: `hist_${Date.now()}`,
        connectionId: activeConfig.id,
        connectionLabel: activeConnection.targetLabel,
        engine: activeConfig.engine,
        sql: sqlToRun,
        validationStatus: 'raw',
        executionStatus: res.success ? 'success' : 'error',
        durationMs: res.durationMs,
        rowCount: res.rowCount,
        errorMessage: res.error,
        createdAt: Date.now(),
      });
      await refreshHistory();
      if (res.success && ['DDL', 'INSERT', 'UPDATE', 'DELETE'].includes(res.statementCategory || '')) {
        await refreshSchema(true);
      }
    } finally {
      setRunningQueryId(null);
    }
  };

  const handleCancelQuery = async () => {
    if (!runningQueryId) return;
    await geckoqlApi.invoke('db:cancel', { queryId: runningQueryId });
    setRunningQueryId(null);
  };

  const handleExplainAndOptimize = async (mode: 'explain' | 'optimize') => {
    if (!activeConfig || !activeConnection?.connected) {
      setConnectionModalOpen(true);
      return;
    }
    const sql = getSelectedOrAllSql();
    if (!sql) return;
    setBottomPanel(mode);
    const res = await geckoqlApi.invoke('compiler:optimize-sql', {
      config: activeConfig,
      sql,
      providerId: selectedProviderId,
    });
    setExplainPlan(res.explain);
    setOptimizations(res.recommendations);
  };

  const handleBeginTx = async () => {
    if (!activeConfig) return;
    try {
      const { txId } = await geckoqlApi.invoke('db:begin-tx', { config: activeConfig });
      setActiveTxId(txId);
    } catch (err: any) {
      setResult({
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: 0,
        error: err?.message || 'Transactions are not supported for this connection.',
      });
    }
  };

  const handleCommitTx = async () => {
    if (!activeTxId) return;
    await geckoqlApi.invoke('db:commit-tx', { txId: activeTxId });
    setActiveTxId(null);
  };

  const handleRollbackTx = async () => {
    if (!activeTxId) return;
    await geckoqlApi.invoke('db:rollback-tx', { txId: activeTxId });
    setActiveTxId(null);
  };

  const handleSaveScript = async () => {
    const title = activeTab.title || `Script ${scripts.length + 1}.sql`;
    const saved = await geckoqlApi.invoke('scripts:save', {
      id: activeTab.scriptId || `scr_${Date.now()}`,
      title,
      sql: activeTab.sql,
      connectionId: activeConfig?.id,
      engine: activeConfig?.engine,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, scriptId: saved.id } : t)));
    await useGeckoqlStore.getState().bootstrap();
  };

  const handleAskAiAssist = async () => {
    if (!aiPrompt.trim() || !activeConfig || !activeConnection) return;
    setAiWorking(true);
    setAiError(null);
    setAiProposedSql('');
    try {
      const compiled = await geckoqlApi.invoke('compiler:compile', {
        naturalLanguage: aiPrompt.trim(),
        config: activeConfig,
        previousSql: getSelectedOrAllSql(),
        providerId: selectedProviderId,
        readOnly: readOnlyMode,
        autoExecute: false,
      });
      if (compiled.validationIssues.length > 0) {
        setAiError(`SQL validation blocked draft: ${compiled.validationIssues.join(' ')}`);
        if (compiled.sql) setAiProposedSql(compiled.sql);
      } else if (compiled.sql) {
        setAiProposedSql(compiled.sql);
      } else {
        setAiError(compiled.clarificationRequired || 'No SQL could be drafted. Try naming a table or column.');
      }
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Draft SQL failed. Check the database connection and model.');
    } finally {
      setAiWorking(false);
    }
  };

  const isDark =
    theme === 'dark' ||
    (theme === 'system' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);

  return (
    <div className="flex-1 flex min-h-0 bg-[#F7F6F3] dark:bg-[#0C0C0B]">
      {/* Saved Scripts Left Sidebar */}
      {showScriptsSidebar && (
        <aside className="w-56 shrink-0 border-r border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex flex-col min-h-0">
          <div className="px-3 py-2.5 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between">
            <span className="text-xs font-semibold">Saved Scripts</span>
            <button
              type="button"
              onClick={() => void handleSaveScript()}
              className="p-1 rounded hover:bg-[#EFECE6] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
              title="Save active tab"
            >
              <Save className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {scripts.length === 0 ? (
              <div className="p-2 text-[11px] text-[#8C8B84]">
                Save SQL tabs here for quick reuse across sessions.
              </div>
            ) : (
              scripts.map((scr) => (
                <div
                  key={scr.id}
                  className="flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg hover:bg-[#EFECE6] dark:hover:bg-[#1D1D1A] text-xs group"
                >
                  <button
                    type="button"
                    onClick={() => {
                      const id = `tab_${Date.now()}`;
                      setTabs((prev) => [...prev, { id, title: scr.title, sql: scr.sql, scriptId: scr.id }]);
                      setActiveTabId(id);
                    }}
                    className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-[#107E57] shrink-0" />
                    <span className="truncate">{scr.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void geckoqlApi.invoke('scripts:delete', { id: scr.id }).then(() => useGeckoqlStore.getState().bootstrap());
                    }}
                    className="opacity-0 group-hover:opacity-100 text-[#8C8B84] hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Center Editor & Results */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white dark:bg-[#141413]">
        {/* Toolbar */}
        <header className="h-11 px-3 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowScriptsSidebar(!showScriptsSidebar)}
              className="p-1.5 rounded hover:bg-[#F1F0EC] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
              title="Toggle Scripts"
            >
              <FileCode2 className="w-3.5 h-3.5" />
            </button>

            {runningQueryId ? (
              <button
                type="button"
                onClick={() => void handleCancelQuery()}
                className="px-3 py-1 rounded-md bg-red-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3 h-3" />
                <span>Cancel</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleRunQuery()}
                className="px-3 py-1 rounded-md bg-[#107E57] hover:bg-[#0D6B49] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3 h-3" />
                <span>Run</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => updateTabSql(activeTab.id, formatSqlBasic(activeTab.sql))}
              className="px-2.5 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-xs hover:bg-[#FAF9F6] dark:hover:bg-[#1E1E1B] inline-flex items-center gap-1 cursor-pointer"
            >
              <Wand2 className="w-3 h-3" />
              <span>Format</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExplainAndOptimize('explain')}
              className="px-2.5 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-xs hover:bg-[#FAF9F6] dark:hover:bg-[#1E1E1B] inline-flex items-center gap-1 cursor-pointer"
            >
              <GitCommitHorizontal className="w-3 h-3" />
              <span>Explain</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExplainAndOptimize('optimize')}
              className="px-2.5 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-xs hover:bg-[#FAF9F6] dark:hover:bg-[#1E1E1B] inline-flex items-center gap-1 cursor-pointer"
            >
              <Zap className="w-3 h-3 text-[#107E57]" />
              <span>Optimize</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (splitTabId) setSplitTabId(null);
                else if (tabs.length > 1) setSplitTabId(tabs.find((t) => t.id !== activeTab.id)?.id || null);
                else {
                  const id = `tab_${Date.now()}`;
                  setTabs((prev) => [...prev, { id, title: `Query ${prev.length + 1}.sql`, sql: '' }]);
                  setSplitTabId(id);
                }
              }}
              className={`px-2.5 py-1 rounded-md border text-xs inline-flex items-center gap-1 cursor-pointer ${
                splitTabId
                  ? 'border-[#107E57] text-[#107E57] bg-emerald-500/10'
                  : 'border-[#E5E4DF] dark:border-[#2A2A26]'
              }`}
            >
              <Columns2 className="w-3 h-3" />
              <span>Split</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {activeConnection?.capabilities?.transactions && (
              activeTxId ? (
                <div className="flex items-center gap-1">
                  <span className="text-[10.5px] font-mono text-amber-600 px-1.5">TX Active</span>
                  <button
                    type="button"
                    onClick={() => void handleCommitTx()}
                    className="px-2 py-1 rounded bg-[#107E57] text-white text-[11px] cursor-pointer"
                  >
                    Commit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRollbackTx()}
                    className="px-2 py-1 rounded border border-[#E5E4DF] text-[11px] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Rollback</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleBeginTx()}
                  className="px-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-[11px] cursor-pointer"
                >
                  Begin TX
                </button>
              )
            )}

            <button
              type="button"
              onClick={() => setConnectionModalOpen(true)}
              className="px-2.5 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Database className="w-3 h-3 text-[#107E57]" />
              <span>{activeConnection?.targetLabel || 'Connect DB'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowAiPane(!showAiPane)}
              className={`px-2.5 py-1 rounded-md border text-xs inline-flex items-center gap-1 cursor-pointer ${
                showAiPane ? 'border-[#107E57] text-[#107E57]' : 'border-[#E5E4DF] dark:border-[#2A2A26]'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>AI Assist</span>
            </button>
          </div>
        </header>

        {/* Tab Strip */}
        <div className="h-8 px-2 border-b border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex items-center gap-1 overflow-x-auto shrink-0">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              onClick={() => setActiveTabId(tab.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs cursor-pointer shrink-0 ${
                tab.id === activeTab.id
                  ? 'bg-white dark:bg-[#1A1A18] border border-[#E5E4DF] dark:border-[#2C2C28] font-medium'
                  : 'text-[#6E6D68] hover:text-[#141413]'
              }`}
            >
              <span>{tab.title}</span>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = tabs.filter((t) => t.id !== tab.id);
                    setTabs(next);
                    if (activeTabId === tab.id) setActiveTabId(next[0].id);
                    if (splitTabId === tab.id) setSplitTabId(null);
                  }}
                  className="hover:text-red-600 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => {
              const id = `tab_${Date.now()}`;
              setTabs((prev) => [...prev, { id, title: `Query ${prev.length + 1}.sql`, sql: '' }]);
              setActiveTabId(id);
            }}
            className="p-1 rounded hover:bg-[#EFECE6] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
            title="New SQL tab"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Monaco Editor(s) */}
        <div className={`h-[44%] min-h-[180px] border-b border-[#E5E4DF] dark:border-[#252522] flex ${splitTab ? 'divide-x divide-[#E5E4DF] dark:divide-[#252522]' : ''}`}>
          <div className="flex-1 min-w-0">
            <Editor
              height="100%"
              language="sql"
              theme={isDark ? 'vs-dark' : 'vs'}
              value={activeTab.sql}
              onChange={(val) => updateTabSql(activeTab.id, val ?? '')}
              onMount={handleEditorMount}
              options={{
                minimap: { enabled: false },
                fontSize: 13,
                fontFamily: 'JetBrains Mono, SF Mono, Menlo, monospace',
                lineNumbersMinChars: 3,
                scrollBeyondLastLine: false,
                automaticLayout: true,
                multiCursorModifier: 'alt',
              }}
            />
          </div>
          {splitTab && (
            <div className="flex-1 min-w-0">
              <Editor
                height="100%"
                language="sql"
                theme={isDark ? 'vs-dark' : 'vs'}
                value={splitTab.sql}
                onChange={(val) => updateTabSql(splitTab.id, val ?? '')}
                options={{
                  minimap: { enabled: false },
                  fontSize: 13,
                  fontFamily: 'JetBrains Mono, SF Mono, Menlo, monospace',
                  lineNumbersMinChars: 3,
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                }}
              />
            </div>
          )}
        </div>

        {/* Destructive Confirmation Banner */}
        {confirmDialog && (
          <div className="px-4 py-2.5 border-b border-amber-500/40 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <strong>Approval required:</strong> {confirmDialog.reason}
              {confirmDialog.previewCount !== undefined && (
                <span className="ml-2 font-mono">
                  (Preview matched {confirmDialog.previewCount} rows — state may change before execution)
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="px-2.5 py-1 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRunQuery(confirmDialog.sql, true)}
                className="px-2.5 py-1 rounded bg-red-600 text-white font-medium cursor-pointer"
              >
                Confirm &amp; Execute
              </button>
            </div>
          </div>
        )}

        {/* Bottom Output Pane */}
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="h-8 px-3 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center gap-4 text-xs shrink-0">
            {(['results', 'explain', 'optimize'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setBottomPanel(tab)}
                className={`h-full border-b-2 capitalize font-medium cursor-pointer ${
                  bottomPanel === tab
                    ? 'border-[#107E57] text-[#141413] dark:text-[#F4F4F2]'
                    : 'border-transparent text-[#6E6D68]'
                }`}
              >
                {tab === 'optimize' ? `Optimization (${optimizations.length})` : tab === 'explain' ? 'Execution Plan' : 'Results'}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {bottomPanel === 'results' && (
              result ? (
                <SqlResultGrid
                  sql={activeTab.sql}
                  result={result}
                  onRetry={() => void handleRunQuery()}
                  onVisualize={(s) => {
                    setPendingChartSql(s);
                    setActiveWorkspace('visual');
                  }}
                />
              ) : (
                <div className="text-xs text-[#8C8B84] p-4">
                  Execute a query to inspect tabular results, execution duration, or DDL/DML status.
                </div>
              )
            )}

            {bottomPanel === 'explain' && (
              explainPlan ? (
                <div className="space-y-3 text-xs">
                  {explainPlan.error && (
                    <div className="p-2.5 rounded border border-red-500/30 bg-red-500/10 text-red-600">
                      {explainPlan.error}
                    </div>
                  )}
                  {explainPlan.warnings.length > 0 && (
                    <div className="p-2.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 space-y-1">
                      {explainPlan.warnings.map((w, i) => (
                        <div key={i}>• {w}</div>
                      ))}
                    </div>
                  )}
                  <pre className="p-3 rounded-lg border border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#181816] font-mono text-[11px] overflow-auto">
                    {explainPlan.rawPlan || 'No plan output.'}
                  </pre>
                </div>
              ) : (
                <div className="text-xs text-[#8C8B84] p-4">Click Explain to inspect the database execution plan.</div>
              )
            )}

            {bottomPanel === 'optimize' && (
              optimizations.length === 0 ? (
                <div className="text-xs text-[#8C8B84] p-4">
                  Click Optimize to analyze SQL + EXPLAIN output for full scans, sort overhead, or index opportunities.
                </div>
              ) : (
                <div className="space-y-3">
                  {optimizations.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3.5 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-[#FAF9F6] dark:bg-[#181816] space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">{rec.title}</span>
                        <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-white dark:bg-[#141413] border border-[#E5E4DF] dark:border-[#2A2A26]">
                          {rec.severity} · {rec.category}
                        </span>
                      </div>
                      <p className="text-[#6E6D68] m-0">{rec.rationale}</p>
                      {rec.proposedSql && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          <pre className="m-0 p-2 rounded border border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] font-mono text-[11px] overflow-x-auto">
                            {activeTab.sql.trim()}
                          </pre>
                          <div className="space-y-1.5">
                            <pre className="m-0 p-2 rounded border border-emerald-500/30 bg-white dark:bg-[#141413] font-mono text-[11px] overflow-x-auto">
                              {rec.proposedSql}
                            </pre>
                            <button
                              type="button"
                              onClick={() => {
                                if (rec.requiresApproval) {
                                  setConfirmDialog({ sql: rec.proposedSql!, reason: 'Approve index / schema change before applying.' });
                                } else {
                                  updateTabSql(activeTab.id, rec.proposedSql!);
                                }
                              }}
                              className="px-2.5 py-1 rounded bg-[#107E57] text-white text-[11px] font-medium cursor-pointer"
                            >
                              {rec.requiresApproval ? 'Review & Apply (Requires Approval)' : 'Use Proposed SQL'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        </div>
      </div>

      {/* Right Integrated AI Assistant */}
      {showAiPane && (
        <aside className="w-72 shrink-0 border-l border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex flex-col p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Sparkles className="w-3.5 h-3.5 text-[#107E57]" />
              <span>Studio AI Assistant</span>
            </div>
            <span className="text-[10px] font-mono text-[#6E6D68]">
              {runtimeInstance?.modelName || 'Local / IR'}
            </span>
          </div>

          <textarea
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            rows={4}
            placeholder="Describe a SQL query, join, or modification to draft against the active schema..."
            className="w-full p-2.5 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] text-xs outline-none focus:border-[#107E57] resize-none"
          />

          <button
            type="button"
            disabled={aiWorking || !aiPrompt.trim() || !activeConnection?.connected}
            onClick={() => void handleAskAiAssist()}
            className="w-full py-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] text-xs font-medium disabled:opacity-40 cursor-pointer"
          >
            {aiWorking ? 'Drafting SQL...' : 'Draft SQL'}
          </button>
          {aiError && <div role="alert" className="rounded-lg border border-red-300/50 bg-red-50 dark:bg-red-950/20 p-2 text-[11px] text-red-700 dark:text-red-300">{aiError}</div>}

          {aiProposedSql && (
            <div className="p-3 rounded-lg border border-emerald-500/30 bg-white dark:bg-[#161614] space-y-2 text-xs">
              <div className="font-semibold text-[#107E57]">Proposed SQL</div>
              <pre className="m-0 p-2 rounded bg-[#FAF9F6] dark:bg-[#111110] font-mono text-[11px] overflow-x-auto">
                {aiProposedSql}
              </pre>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    updateTabSql(activeTab.id, aiProposedSql);
                    setAiProposedSql(null);
                  }}
                  className="flex-1 py-1 rounded bg-[#107E57] text-white text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>Accept</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAiProposedSql(null)}
                  className="flex-1 py-1 rounded border border-[#E5E4DF] dark:border-[#2A2A26] text-[11px] cursor-pointer"
                >
                  Reject
                </button>
              </div>
            </div>
          )}
        </aside>
      )}
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  Database,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Eye,
  ShieldAlert,
} from 'lucide-react';
import type { SqlQueryResult, SqlTableSchema } from '@geckoql/shared';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';
import { SqlResultGrid } from '../components/SqlResultGrid';

export const ExplorerWorkspace: React.FC = () => {
  const {
    activeConfig,
    activeConnection,
    readOnlyMode,
    refreshSchema,
    setConnectionModalOpen,
    setPendingStudioSql,
    setActiveWorkspace,
  } = useGeckoqlStore();

  const [search, setSearch] = useState('');
  const [selectedTable, setSelectedTable] = useState<SqlTableSchema | null>(null);
  const [subTab, setSubTab] = useState<'data' | 'columns' | 'indexes' | 'ddl'>('data');
  const [previewResult, setPreviewResult] = useState<SqlQueryResult | null>(null);
  const [page, setPage] = useState(0);
  const [showCreateTable, setShowCreateTable] = useState(false);
  const [newTableName, setNewTableName] = useState('');
  const [newColumns, setNewColumns] = useState<Array<{ name: string; type: string; pk: boolean }>>([
    { name: 'id', type: 'INTEGER', pk: true },
    { name: 'name', type: 'TEXT', pk: false },
  ]);
  const [pendingDdlSql, setPendingDdlSql] = useState<string | null>(null);
  const [ddlStatus, setDdlStatus] = useState<string | null>(null);

  const quote = (id: string) =>
    activeConfig?.engine === 'mysql' || activeConfig?.engine === 'mariadb'
      ? `\`${id}\``
      : activeConfig?.engine === 'mssql'
      ? `[${id}]`
      : `"${id}"`;

  const loadTablePreview = async (tbl: SqlTableSchema, pageNum = 0) => {
    setSelectedTable(tbl);
    setPage(pageNum);
    if (!activeConfig) return;
    const offset = pageNum * 100;
    const sql =
      activeConfig.engine === 'mssql'
        ? `SELECT TOP 100 * FROM ${quote(tbl.name)};`
        : `SELECT * FROM ${quote(tbl.name)} LIMIT 100 OFFSET ${offset};`;
    const res = await geckoqlApi.invoke('db:execute', {
      config: activeConfig,
      query: sql,
      readOnly: true,
    });
    setPreviewResult(res);
  };

  const filteredTables = useMemo(() => {
    const tables = activeConnection?.tables || [];
    if (!search.trim()) return tables;
    const q = search.toLowerCase();
    return tables.filter(
      (t) => t.name.toLowerCase().includes(q) || t.columns.some((c) => c.name.toLowerCase().includes(q))
    );
  }, [activeConnection?.tables, search]);

  const draftCreateTableSql = () => {
    if (!activeConfig || !newTableName.trim()) return;
    const cols = newColumns
      .filter((c) => c.name.trim())
      .map((c) => `  ${quote(c.name.trim())} ${c.type}${c.pk ? ' PRIMARY KEY' : ''}`)
      .join(',\n');
    setPendingDdlSql(`CREATE TABLE ${quote(newTableName.trim())} (\n${cols}\n);`);
    setDdlStatus(null);
  };

  const executeDdlWithReview = async () => {
    if (!activeConfig || !pendingDdlSql) return;
    const res = await geckoqlApi.invoke('db:execute', {
      config: activeConfig,
      query: pendingDdlSql,
      readOnly: readOnlyMode,
      confirmedDestructive: true,
    });
    if (res.success) {
      setDdlStatus('Schema change executed and refreshed.');
      setPendingDdlSql(null);
      setShowCreateTable(false);
      await refreshSchema(true);
    } else {
      setDdlStatus(res.error || 'Failed to execute DDL.');
    }
  };

  if (!activeConnection?.connected) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F7F6F3] dark:bg-[#0C0C0B] p-6">
        <div className="text-center space-y-3 max-w-md">
          <Database className="w-7 h-7 text-[#107E57] mx-auto" />
          <h2 className="text-base font-semibold">Database Explorer</h2>
          <p className="text-xs text-[#6E6D68]">
            Connect to any SQLite, PostgreSQL, MySQL, MariaDB, DuckDB, SQL Server, or LoftyDB database to inspect tables, keys, triggers, procedures, and live rows.
          </p>
          <button
            type="button"
            onClick={() => setConnectionModalOpen(true)}
            className="px-4 py-2 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] text-xs font-medium cursor-pointer"
          >
            Connect Database
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex min-h-0 bg-[#F7F6F3] dark:bg-[#0C0C0B]">
      {/* Left Object Tree */}
      <aside className="w-72 shrink-0 border-r border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex flex-col min-h-0">
        <div className="px-3 py-2.5 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between">
          <span className="text-xs font-semibold truncate">{activeConnection.targetLabel}</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowCreateTable(true)}
              className="p-1 rounded hover:bg-[#EFECE6] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
              title="Create Table"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void refreshSchema(true)}
              className="p-1 rounded hover:bg-[#EFECE6] dark:hover:bg-[#22221F] text-[#6E6D68] cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="p-2.5 border-b border-[#E5E4DF] dark:border-[#252522]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#8C8B84] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tables, views, columns..."
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] text-xs outline-none focus:border-[#107E57]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-3">
          <div>
            <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#6E6D68]">
              Tables &amp; Views ({filteredTables.length})
            </div>
            <div className="space-y-0.5">
              {filteredTables.map((t) => (
                <button
                  key={`${t.schema || ''}.${t.name}`}
                  type="button"
                  onClick={() => void loadTablePreview(t, 0)}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                    selectedTable?.name === t.name
                      ? 'bg-white dark:bg-[#1C1C1A] border border-[#E5E4DF] dark:border-[#2E2E2A] font-medium'
                      : 'hover:bg-[#EFECE6] dark:hover:bg-[#191917]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {t.type === 'view' ? (
                      <Eye className="w-3.5 h-3.5 text-[#6E6D68] shrink-0" />
                    ) : (
                      <Table2 className="w-3.5 h-3.5 text-[#107E57] shrink-0" />
                    )}
                    <span className="truncate">{t.name}</span>
                  </div>
                  <span className="text-[10px] font-mono text-[#8C8B84] shrink-0">
                    {t.rowCount ?? t.columns.length}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {(activeConnection.procedures?.length || 0) > 0 && (
            <div>
              <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[#6E6D68]">
                Procedures &amp; Functions ({activeConnection.procedures!.length})
              </div>
              <div className="space-y-0.5 px-2 text-xs text-[#6E6D68]">
                {activeConnection.procedures!.map((p) => (
                  <div key={p.name} className="py-1 flex items-center justify-between">
                    <span className="truncate font-mono text-[11px]">{p.name}</span>
                    <span className="text-[10px]">{p.type}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Right Details Pane */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-white dark:bg-[#141413] p-5 overflow-y-auto space-y-4">
        {showCreateTable && (
          <div className="rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-[#FAF9F6] dark:bg-[#181816] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold">Safe Table Builder (Review SQL Before Creating)</h3>
              <button
                type="button"
                onClick={() => setShowCreateTable(false)}
                className="text-xs text-[#6E6D68] cursor-pointer"
              >
                Close
              </button>
            </div>
            <input
              value={newTableName}
              onChange={(e) => setNewTableName(e.target.value)}
              placeholder="Table name (e.g. audit_events)"
              className="w-full px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-xs font-mono outline-none"
            />
            <div className="space-y-1.5">
              {newColumns.map((col, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    value={col.name}
                    onChange={(e) =>
                      setNewColumns((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, name: e.target.value } : c))
                      )
                    }
                    placeholder="column_name"
                    className="flex-1 px-2.5 py-1 rounded border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-xs font-mono"
                  />
                  <select
                    value={col.type}
                    onChange={(e) =>
                      setNewColumns((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, type: e.target.value } : c))
                      )
                    }
                    className="px-2 py-1 rounded border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-xs font-mono"
                  >
                    <option value="INTEGER">INTEGER</option>
                    <option value="TEXT">TEXT</option>
                    <option value="REAL">REAL</option>
                    <option value="NUMERIC">NUMERIC</option>
                    <option value="BOOLEAN">BOOLEAN</option>
                    <option value="TIMESTAMP">TIMESTAMP</option>
                  </select>
                  <label className="text-[11px] inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={col.pk}
                      onChange={(e) =>
                        setNewColumns((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, pk: e.target.checked } : c))
                        )
                      }
                    />
                    PK
                  </label>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setNewColumns((prev) => [...prev, { name: '', type: 'TEXT', pk: false }])}
                className="text-[11px] text-[#107E57] font-medium cursor-pointer"
              >
                + Add Column
              </button>
            </div>
            <button
              type="button"
              onClick={draftCreateTableSql}
              className="px-3 py-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] text-xs font-medium cursor-pointer"
            >
              Generate CREATE TABLE SQL
            </button>

            {pendingDdlSql && (
              <div className="space-y-2 pt-2 border-t border-[#E5E4DF] dark:border-[#252522]">
                <pre className="m-0 p-2.5 rounded bg-white dark:bg-[#141413] border border-[#E5E4DF] dark:border-[#2A2A26] font-mono text-[11px]">
                  {pendingDdlSql}
                </pre>
                {readOnlyMode ? (
                  <div className="text-[11px] text-amber-600 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Disable Read-Only mode in the bottom status bar to execute DDL changes.</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void executeDdlWithReview()}
                    className="px-3 py-1.5 rounded-lg bg-[#107E57] text-white text-xs font-medium cursor-pointer"
                  >
                    Approve &amp; Execute DDL
                  </button>
                )}
              </div>
            )}
            {ddlStatus && <div className="text-xs text-[#6E6D68]">{ddlStatus}</div>}
          </div>
        )}

        {!selectedTable ? (
          <div className="text-xs text-[#8C8B84] py-8">
            Select a table or view from the left schema tree to browse data, columns, indexes, and constraints.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E4DF] dark:border-[#252522] pb-3">
              <div>
                <h2 className="text-base font-semibold">
                  {selectedTable.schema ? `${selectedTable.schema}.` : ''}
                  {selectedTable.name}
                </h2>
                <div className="text-[11px] font-mono text-[#6E6D68]">
                  {selectedTable.type.toUpperCase()} · {selectedTable.columns.length} columns ·{' '}
                  {selectedTable.indexes?.length || 0} indexes · {selectedTable.foreignKeys?.length || 0} foreign keys
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPendingStudioSql(`SELECT * FROM ${quote(selectedTable.name)} LIMIT 100;`);
                  setActiveWorkspace('studio');
                }}
                className="px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] text-xs font-medium cursor-pointer"
              >
                Open in SQL Studio
              </button>
            </div>

            <div className="flex items-center gap-4 border-b border-[#E5E4DF] dark:border-[#252522] text-xs">
              {(['data', 'columns', 'indexes', 'ddl'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setSubTab(t)}
                  className={`pb-2 border-b-2 capitalize font-medium cursor-pointer ${
                    subTab === t ? 'border-[#107E57] text-[#141413] dark:text-white' : 'border-transparent text-[#6E6D68]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            {subTab === 'data' && previewResult && (
              <div className="space-y-2">
                <SqlResultGrid
                  sql={`SELECT * FROM ${quote(selectedTable.name)}`}
                  result={previewResult}
                  maxHeightPx={460}
                />
                <div className="flex items-center justify-between text-xs text-[#6E6D68]">
                  <span>Page {page + 1} (100 rows per page)</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page === 0}
                      onClick={() => void loadTablePreview(selectedTable, page - 1)}
                      className="px-2.5 py-1 rounded border border-[#E5E4DF] disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={previewResult.rowCount < 100}
                      onClick={() => void loadTablePreview(selectedTable, page + 1)}
                      className="px-2.5 py-1 rounded border border-[#E5E4DF] disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </div>
            )}

            {subTab === 'columns' && (
              <div className="rounded-xl border border-[#E5E4DF] dark:border-[#262623] overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF9F6] dark:bg-[#181816] border-b border-[#E5E4DF] dark:border-[#252522]">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Column</th>
                      <th className="px-3 py-2 font-semibold">Type</th>
                      <th className="px-3 py-2 font-semibold">Nullable</th>
                      <th className="px-3 py-2 font-semibold">Key</th>
                      <th className="px-3 py-2 font-semibold">Default</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFECE6] dark:divide-[#20201D]">
                    {selectedTable.columns.map((c) => (
                      <tr key={c.name}>
                        <td className="px-3 py-2 font-mono">{c.name}</td>
                        <td className="px-3 py-2 font-mono text-[#6E6D68]">{c.type}</td>
                        <td className="px-3 py-2">{c.nullable === false ? 'NO' : 'YES'}</td>
                        <td className="px-3 py-2">
                          {c.primaryKey && (
                            <span className="inline-flex items-center gap-1 text-[#107E57] font-mono text-[10.5px]">
                              <KeyRound className="w-3 h-3" /> PK
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-[#6E6D68]">{c.defaultValue ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {subTab === 'indexes' && (
              <div className="space-y-4 text-xs">
                <div>
                  <h4 className="font-semibold mb-2">Indexes</h4>
                  {(selectedTable.indexes?.length || 0) === 0 ? (
                    <p className="text-[#8C8B84]">No explicit indexes reported.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedTable.indexes!.map((idx) => (
                        <div
                          key={idx.name}
                          className="p-2.5 rounded-lg border border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between font-mono"
                        >
                          <span>{idx.name}</span>
                          <span className="text-[11px] text-[#6E6D68]">
                            {idx.unique ? 'UNIQUE' : 'INDEX'} {idx.columns?.length ? `(${idx.columns.join(', ')})` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <h4 className="font-semibold mb-2">Foreign Keys</h4>
                  {(selectedTable.foreignKeys?.length || 0) === 0 ? (
                    <p className="text-[#8C8B84]">No declared foreign keys.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedTable.foreignKeys!.map((fk, i) => (
                        <div
                          key={i}
                          className="p-2.5 rounded-lg border border-[#E5E4DF] dark:border-[#252522] font-mono"
                        >
                          {fk.column} → {fk.referencesTable}.{fk.referencesColumn}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {subTab === 'ddl' && (
              <pre className="p-4 rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-[#FAF9F6] dark:bg-[#181816] font-mono text-xs overflow-x-auto">
                {`CREATE TABLE ${quote(selectedTable.name)} (\n${selectedTable.columns
                  .map(
                    (c) =>
                      `  ${quote(c.name)} ${c.type}${c.primaryKey ? ' PRIMARY KEY' : ''}${
                        c.nullable === false ? ' NOT NULL' : ''
                      }`
                  )
                  .join(',\n')}\n);`}
              </pre>
            )}
          </>
        )}
      </main>
    </div>
  );
};

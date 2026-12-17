import React, { useMemo, useState } from 'react';
import { Code2, Database, Play, Sparkles, ShieldCheck } from 'lucide-react';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';

type ObjectKind = 'procedure' | 'trigger' | 'cursor';

function supportMessage(engine: string, kind: ObjectKind): string | null {
  if (kind === 'procedure' && !['postgres', 'mysql', 'mariadb', 'mssql'].includes(engine)) return `${engine} does not support stored procedures in GeckoQL.`;
  if (kind === 'trigger' && !['sqlite', 'postgres', 'mysql', 'mariadb', 'mssql'].includes(engine)) return `${engine} trigger creation is not available here.`;
  if (kind === 'cursor' && !['postgres', 'mysql', 'mariadb', 'mssql'].includes(engine)) return `${engine} does not support SQL cursor declarations here.`;
  return null;
}

export const DatabaseObjectsWorkspace: React.FC = () => {
  const { activeConfig, activeConnection, schemaSnapshot, runtimeInstance, selectedProviderId, readOnlyMode, refreshSchema, setConnectionModalOpen, setPendingStudioSql, setActiveWorkspace } = useGeckoqlStore();
  const [kind, setKind] = useState<ObjectKind>('procedure');
  const [request, setRequest] = useState('');
  const [sql, setSql] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState('');
  const engine = activeConfig?.engine || '';
  const support = engine ? supportMessage(engine, kind) : null;
  const canCreateHere = kind !== 'cursor' && ['sqlite', 'postgres', 'mysql', 'mariadb'].includes(engine);
  const existing = useMemo(() => ({ procedures: schemaSnapshot?.procedures || activeConnection?.procedures || [], triggers: (schemaSnapshot?.tables || activeConnection?.tables || []).flatMap((table) => (table.triggers || []).map((trigger) => ({ ...trigger, tableName: table.name }))) }), [schemaSnapshot, activeConnection]);

  const draft = async () => {
    if (!activeConfig || !request.trim() || support) return;
    setBusy(true); setMessage(''); setConfirm(false);
    try {
      const tables = (schemaSnapshot?.tables || activeConnection?.tables || []).slice(0, 30).map((table) => `${table.name}(${table.columns.map((column) => `${column.name} ${column.type}`).join(', ')})`).join('\n');
      const guide = kind === 'cursor'
        ? 'Return a cursor snippet for a transaction or stored routine. Do not invent a persistent cursor object.'
        : kind === 'trigger' && engine === 'postgres'
          ? 'Return one CREATE TRIGGER statement calling an existing trigger function. Do not generate a separate function or extra statements.'
          : `Return one CREATE ${kind.toUpperCase()} definition.`;
      const response = await geckoqlApi.invoke('inference:chat', { providerId: selectedProviderId, containsSchemaContext: true, request: { model: runtimeInstance?.modelName || 'default', messages: [
        { role: 'system', content: `You write ${engine} SQL for real database objects. ${guide} Output SQL only, no markdown or explanation. Use the provided tables and columns. Do not include DELIMITER or GO client commands. If details are missing, use clear TODO comments rather than invented identifiers.` },
        { role: 'user', content: `Schema:\n${tables || '(no schema loaded)'}\n\nRequest: ${request.trim()}` },
      ], temperature: 0.1, max_tokens: 1000 } });
      const raw = response.choices[0]?.message?.content || '';
      setSql(raw.trim().replace(/^```(?:sql)?\s*/i, '').replace(/\s*```\s*$/, '').trim());
      if (!raw.trim()) setMessage('The model returned no SQL. Try a more specific description.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'AI draft failed. Load a model and try again.'); }
    finally { setBusy(false); }
  };

  const create = async () => {
    if (!activeConfig || !sql.trim()) return;
    setBusy(true); setMessage('');
    try {
      const result = await geckoqlApi.invoke('db:execute-object', { config: activeConfig, sql, kind, readOnly: readOnlyMode, confirmed: confirm });
      setMessage(result.success ? `${kind} created. Schema refreshed.` : result.error || 'Database rejected the definition.');
      if (result.success) { setConfirm(false); await refreshSchema(true); }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Creation failed.'); }
    finally { setBusy(false); }
  };

  return <div className="flex-1 overflow-y-auto bg-[#F5F7F4] dark:bg-[#101310] p-6 text-[#18241E] dark:text-[#F0F5EF]">
    <div className="max-w-6xl mx-auto space-y-5">
      <header className="rounded-2xl bg-[#10231D] p-6 text-white"><div className="text-[11px] uppercase tracking-[.18em] text-[#A5DEB6]">Database Objects</div><h1 className="mt-2 text-2xl font-semibold">Procedures, triggers & cursors</h1><p className="mt-2 text-sm text-white/65">Describe an object, review the AI draft, then create it on a supported database. Cursors are drafted as SQL snippets for a transaction or routine.</p></header>
      {!activeConfig && <button type="button" onClick={() => setConnectionModalOpen(true)} className="rounded-lg bg-[#107E57] px-4 py-2 text-sm text-white cursor-pointer">Connect a database</button>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_290px]">
        <section className="rounded-2xl border border-[#E1E9E0] dark:border-[#2B382E] bg-white dark:bg-[#19221B] p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2"><Database className="w-4 h-4 text-[#107E57]" /><span className="text-sm font-semibold">{activeConnection?.targetLabel || 'No database connected'}</span><span className="text-xs text-[#708074]">{engine.toUpperCase()}</span></div>
          <div className="flex gap-2">{(['procedure','trigger','cursor'] as const).map((item) => <button key={item} type="button" onClick={() => { setKind(item); setSql(''); setMessage(''); setConfirm(false); }} className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize cursor-pointer ${kind === item ? 'bg-[#107E57] text-white' : 'bg-[#EDF2ED] dark:bg-[#263329]'}`}>{item}</button>)}</div>
          {support && <p className="rounded-lg bg-amber-50 dark:bg-amber-950/20 p-3 text-xs text-amber-800 dark:text-amber-300">{support}</p>}
          {engine === 'mssql' && <p className="rounded-lg bg-amber-50 dark:bg-amber-950/20 p-3 text-xs text-amber-800 dark:text-amber-300">AI drafting is available for SQL Server. Open the draft in SQL Studio to review and run it; one-click object creation is not available for this adapter.</p>}
          <label className="block text-xs font-semibold">Describe what it should do<textarea value={request} onChange={(e) => setRequest(e.target.value)} rows={3} placeholder={kind === 'trigger' ? 'After an order is inserted, record it in an audit table' : kind === 'cursor' ? 'Loop through unpaid invoices and return their IDs' : 'Create a procedure that returns orders for a customer ID'} className="mt-2 w-full rounded-xl border border-[#D9E3D9] dark:border-[#344536] bg-transparent p-3 text-sm font-normal outline-none focus:border-[#107E57]" /></label>
          <button type="button" disabled={busy || !activeConfig || !request.trim() || Boolean(support)} onClick={() => void draft()} className="flex items-center gap-2 rounded-lg bg-[#10231D] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"><Sparkles className="w-4 h-4" />{busy ? 'Working…' : 'Draft with AI'}</button>
          <label className="block text-xs font-semibold">Review and edit SQL<textarea value={sql} onChange={(e) => { setSql(e.target.value); setConfirm(false); }} rows={16} spellCheck={false} placeholder="AI SQL draft appears here. You can also write your own definition." className="mt-2 w-full rounded-xl border border-[#D9E3D9] dark:border-[#344536] bg-[#F8FAF7] dark:bg-[#111A13] p-3 font-mono text-xs font-normal leading-5 outline-none focus:border-[#107E57]" /></label>
          <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={!sql.trim()} onClick={() => { setPendingStudioSql(sql); setActiveWorkspace('studio'); }} className="flex items-center gap-2 rounded-lg border border-[#D9E3D9] px-3 py-2 text-xs cursor-pointer"><Code2 className="w-4 h-4" />Open in SQL Studio</button>{canCreateHere && !support && <><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />I reviewed this definition</label><button type="button" disabled={busy || !activeConfig || !sql.trim() || !confirm || readOnlyMode} onClick={() => void create()} className="flex items-center gap-2 rounded-lg bg-[#107E57] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"><Play className="w-4 h-4" />Create {kind}</button></>}</div>
          {readOnlyMode && <p className="text-xs text-amber-700 dark:text-amber-300">Read-only mode is on. Turn it off in Settings before creating an object.</p>}
          {message && <p role="status" className="rounded-lg bg-[#EDF7EE] dark:bg-[#203725] p-3 text-xs">{message}</p>}
        </section>
        <aside className="space-y-4"><div className="rounded-2xl border border-[#E1E9E0] dark:border-[#2B382E] bg-white dark:bg-[#19221B] p-5"><div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="w-4 h-4 text-[#107E57]" />Existing objects</div><p className="mt-2 text-xs text-[#708074]">From the connected database schema</p><h3 className="mt-4 text-xs font-semibold">Procedures & functions ({existing.procedures.length})</h3><div className="mt-2 space-y-1">{existing.procedures.slice(0, 30).map((item) => <div key={`${item.schema}.${item.name}`} className="rounded bg-[#F5F7F4] dark:bg-[#253128] px-2 py-1 text-xs">{item.schema ? `${item.schema}.` : ''}{item.name} <span className="text-[#708074]">{item.type}</span></div>)}</div><h3 className="mt-4 text-xs font-semibold">Triggers ({existing.triggers.length})</h3><div className="mt-2 space-y-1">{existing.triggers.slice(0, 30).map((item) => <div key={`${item.tableName}.${item.name}`} className="rounded bg-[#F5F7F4] dark:bg-[#253128] px-2 py-1 text-xs">{item.name} <span className="text-[#708074]">on {item.tableName}</span></div>)}</div></div></aside>
      </div>
    </div>
  </div>;
};

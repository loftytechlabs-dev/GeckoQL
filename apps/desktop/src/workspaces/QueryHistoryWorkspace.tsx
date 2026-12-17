import React, { useState } from 'react';
import { Code2, Pin, Search, Star, Trash2, TerminalSquare } from 'lucide-react';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';

export const QueryHistoryWorkspace: React.FC = () => {
  const {
    history,
    sessions,
    refreshHistory,
    setPendingStudioSql,
    setActiveWorkspace,
    setActiveSessionId,
  } = useGeckoqlStore();

  const [search, setSearch] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  const handleSearch = async (q: string, fav: boolean) => {
    setSearch(q);
    setOnlyFavorites(fav);
    await refreshHistory(q, fav);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F7F6F3] dark:bg-[#0C0C0B] p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E4DF] dark:border-[#252522] pb-4">
          <div>
            <h1 className="text-lg font-semibold">Query History &amp; Sessions</h1>
            <p className="text-xs text-[#6E6D68]">
              Persistent audit of natural-language prompts, compiled SQL, validation verdicts, timings, and saved compiler sessions.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void geckoqlApi.invoke('history:delete', { olderThanDays: 30 }).then(() => refreshHistory(search, onlyFavorites))}
              className="px-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-xs cursor-pointer"
            >
              Purge &gt;30d (keep pinned)
            </button>
            <button
              type="button"
              onClick={() => void geckoqlApi.invoke('history:delete', {}).then(() => refreshHistory(search, onlyFavorites))}
              className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-600 text-xs cursor-pointer"
            >
              Clear Unpinned
            </button>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-3.5 h-3.5 text-[#8C8B84] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => void handleSearch(e.target.value, onlyFavorites)}
              placeholder="Search SQL, natural language prompt, or connection..."
              className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-xs outline-none focus:border-[#107E57]"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleSearch(search, !onlyFavorites)}
            className={`px-3 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 cursor-pointer ${
              onlyFavorites
                ? 'border-[#107E57] bg-emerald-500/10 text-[#107E57]'
                : 'border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413]'
            }`}
          >
            <Star className="w-3.5 h-3.5" />
            <span>Favorites</span>
          </button>
        </div>

        {/* History List */}
        <div className="rounded-xl border border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] divide-y divide-[#EFECE6] dark:divide-[#20201D]">
          {history.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#8C8B84]">No matching query history records.</div>
          ) : (
            history.map((item) => (
              <div key={item.id} className="p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-[#FAF9F6] dark:bg-[#1C1C1A] border border-[#E5E4DF] dark:border-[#2A2A26]">
                      {item.engine.toUpperCase()}
                    </span>
                    <span className="font-medium">{item.connectionLabel}</span>
                    <span
                      className={`text-[10.5px] font-mono ${
                        item.executionStatus === 'success' ? 'text-[#107E57]' : 'text-red-600'
                      }`}
                    >
                      {item.executionStatus} · {item.rowCount} rows · {item.durationMs} ms
                    </span>
                    {item.modelUsed && (
                      <span className="text-[10.5px] font-mono text-[#6E6D68]">· {item.modelUsed}</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-mono text-[#8C8B84]">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void geckoqlApi
                          .invoke('history:toggle-pin', { id: item.id, field: 'pinned' })
                          .then(() => refreshHistory(search, onlyFavorites))
                      }
                      className={`p-1 rounded cursor-pointer ${
                        item.pinned ? 'text-[#107E57]' : 'text-[#8C8B84] hover:text-[#141413]'
                      }`}
                      title="Pin query"
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void geckoqlApi
                          .invoke('history:toggle-pin', { id: item.id, field: 'favorite' })
                          .then(() => refreshHistory(search, onlyFavorites))
                      }
                      className={`p-1 rounded cursor-pointer ${
                        item.favorite ? 'text-amber-500' : 'text-[#8C8B84] hover:text-[#141413]'
                      }`}
                      title="Favorite"
                    >
                      <Star className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingStudioSql(item.sql);
                        setActiveWorkspace('studio');
                      }}
                      className="px-2 py-0.5 rounded border border-[#E5E4DF] dark:border-[#2A2A26] text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Code2 className="w-3 h-3" />
                      <span>Studio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void geckoqlApi
                          .invoke('history:delete', { id: item.id })
                          .then(() => refreshHistory(search, onlyFavorites))
                      }
                      className="p-1 rounded text-[#8C8B84] hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {item.naturalLanguage && (
                  <div className="text-xs font-medium text-[#2B2B28] dark:text-[#E8E6DF]">
                    “{item.naturalLanguage}”
                  </div>
                )}

                <pre className="m-0 p-2.5 rounded-lg bg-[#FAF9F6] dark:bg-[#181816] border border-[#EFECE6] dark:border-[#22221F] font-mono text-[11px] overflow-x-auto">
                  {item.sql}
                </pre>
              </div>
            ))
          )}
        </div>

        {/* Saved Compiler Sessions */}
        {sessions.length > 0 && (
          <div className="rounded-xl border border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#E5E4DF] dark:border-[#252522] text-xs font-semibold flex items-center gap-2">
              <TerminalSquare className="w-3.5 h-3.5 text-[#107E57]" />
              <span>Saved Compiler Conversations ({sessions.length})</span>
            </div>
            <div className="divide-y divide-[#EFECE6] dark:divide-[#20201D]">
              {sessions.map((s) => (
                <div key={s.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-medium">{s.title}</div>
                    <div className="text-[11px] font-mono text-[#6E6D68]">
                      {s.turns.length} messages · {s.connectionLabel || 'Unknown DB'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSessionId(s.id);
                        setActiveWorkspace('compiler');
                      }}
                      className="px-2.5 py-1 rounded border border-[#E5E4DF] dark:border-[#2A2A26] cursor-pointer"
                    >
                      Restore Session
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void geckoqlApi
                          .invoke('sessions:delete', { id: s.id })
                          .then(() => useGeckoqlStore.getState().bootstrap())
                      }
                      className="p-1 text-[#8C8B84] hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

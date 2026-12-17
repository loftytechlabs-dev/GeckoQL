import React, { useEffect, useMemo, useState } from 'react';
import { Search, Database, Cpu, FileCode2, ArrowRight } from 'lucide-react';
import { useGeckoqlStore, type GeckoqlWorkspaceId } from '../stores/useGeckoqlStore';
import { WORKSPACE_ITEMS } from './SidebarNav';

export const CommandPalette: React.FC = () => {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    setActiveWorkspace,
    setConnectionModalOpen,
    savedProfiles,
    installedModels,
    scripts,
    connectDatabase,
    loadModel,
    setPendingStudioSql,
    theme,
    setTheme,
  } = useGeckoqlStore();

  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
        setQuery('');
        setSelectedIdx(0);
      }
      if (e.key === 'Escape' && commandPaletteOpen) {
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commandPaletteOpen, setCommandPaletteOpen]);

  const actions = useMemo(() => {
    const list: Array<{
      id: string;
      category: string;
      label: string;
      hint?: string;
      icon: React.ReactNode;
      run: () => void;
    }> = [];

    for (const ws of WORKSPACE_ITEMS) {
      const Icon = ws.icon;
      list.push({
        id: `ws-${ws.id}`,
        category: 'Workspaces',
        label: `Go to ${ws.label}`,
        hint: ws.shortcut,
        icon: <Icon className="w-3.5 h-3.5 text-[#107E57]" />,
        run: () => setActiveWorkspace(ws.id as GeckoqlWorkspaceId),
      });
    }

    list.push({
      id: 'act-connect',
      category: 'Actions',
      label: 'Connect to Database...',
      hint: 'SQLite, Postgres, MySQL, DuckDB',
      icon: <Database className="w-3.5 h-3.5 text-[#107E57]" />,
      run: () => setConnectionModalOpen(true),
    });

    list.push({
      id: 'act-theme',
      category: 'Appearance',
      label: `Switch Theme (Current: ${theme})`,
      hint: theme === 'light' ? 'Switch to Dark' : 'Switch to Light',
      icon: <ArrowRight className="w-3.5 h-3.5" />,
      run: () => setTheme(theme === 'light' ? 'dark' : 'light'),
    });

    for (const p of savedProfiles) {
      list.push({
        id: `prof-${p.id}`,
        category: 'Connections',
        label: `Connect: ${p.name}`,
        hint: p.engine.toUpperCase(),
        icon: <Database className="w-3.5 h-3.5" />,
        run: () => {
          void connectDatabase(p, false);
        },
      });
    }

    for (const m of installedModels) {
      list.push({
        id: `mod-${m.id}`,
        category: 'Models',
        label: `Load Model: ${m.name}`,
        hint: `${m.quantization} · ${(m.sizeBytes / 1024 ** 3).toFixed(1)} GB`,
        icon: <Cpu className="w-3.5 h-3.5" />,
        run: () => {
          void loadModel(m.id);
        },
      });
    }

    for (const s of scripts) {
      list.push({
        id: `scr-${s.id}`,
        category: 'Saved Scripts',
        label: `Open Script: ${s.title}`,
        hint: s.engine?.toUpperCase(),
        icon: <FileCode2 className="w-3.5 h-3.5" />,
        run: () => {
          setPendingStudioSql(s.sql);
          setActiveWorkspace('studio');
        },
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 14);
    return list
      .filter((item) => item.label.toLowerCase().includes(q) || item.category.toLowerCase().includes(q))
      .slice(0, 14);
  }, [
    query,
    savedProfiles,
    installedModels,
    scripts,
    theme,
    setActiveWorkspace,
    setConnectionModalOpen,
    connectDatabase,
    loadModel,
    setPendingStudioSql,
    setTheme,
  ]);

  if (!commandPaletteOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[1px] flex items-start justify-center pt-[12vh] px-4"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-[#D9D8D2] dark:border-[#2C2C28] bg-white dark:bg-[#161614] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-3.5 py-2.5 border-b border-[#E5E4DF] dark:border-[#262623] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[#6E6D68]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(actions.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && actions[selectedIdx]) {
                e.preventDefault();
                actions[selectedIdx].run();
                setCommandPaletteOpen(false);
              }
            }}
            placeholder="Jump to workspace, database, model, or script..."
            className="w-full bg-transparent text-sm text-[#141413] dark:text-[#F4F4F2] placeholder:text-[#8C8B84] outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#F1F0EC] dark:bg-[#22221F] text-[#6E6D68]">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5">
          {actions.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[#6E6D68]">No matching commands.</div>
          ) : (
            actions.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  item.run();
                  setCommandPaletteOpen(false);
                }}
                onMouseEnter={() => setSelectedIdx(idx)}
                className={`w-full px-3.5 py-2 flex items-center justify-between text-left text-xs transition-colors cursor-pointer ${
                  idx === selectedIdx
                    ? 'bg-[#F1F0EC] dark:bg-[#232320] text-[#141413] dark:text-[#F4F4F2]'
                    : 'text-[#45443F] dark:text-[#B8B6AE]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {item.icon}
                  <span className="truncate font-medium">{item.label}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FAF9F6] dark:bg-[#1C1C1A] border border-[#E5E4DF] dark:border-[#2C2C28] text-[#6E6D68]">
                    {item.category}
                  </span>
                </div>
                {item.hint && <span className="text-[11px] font-mono text-[#8C8B84] shrink-0">{item.hint}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

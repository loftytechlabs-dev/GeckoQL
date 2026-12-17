import React from 'react';
import { Cpu, Database, Lock, Unlock, Terminal } from 'lucide-react';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';

function formatGb(bytes?: number): string | null {
  if (!bytes || bytes <= 0) return null;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export const StatusBar: React.FC = () => {
  const {
    activeConnection,
    readOnlyMode,
    setReadOnlyMode,
    runtimeInstance,
    metrics,
    setActiveWorkspace,
    setConnectionModalOpen,
    setCommandPaletteOpen,
  } = useGeckoqlStore();

  const rssLabel = formatGb(runtimeInstance?.memoryRssBytes);
  const tokLabel = metrics?.tokensPerSecond ? `${metrics.tokensPerSecond} tokens/s` : null;

  return (
    <footer className="h-7 px-3 border-t border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex items-center justify-between text-[11px] text-[#6E6D68] dark:text-[#9A9891] select-none shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => setConnectionModalOpen(true)}
          className="flex items-center gap-1.5 hover:text-[#141413] dark:hover:text-[#F4F4F2] transition-colors cursor-pointer truncate"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              activeConnection?.connected ? 'bg-[#10B981]' : 'bg-[#A1A09A]'
            }`}
          />
          <Database className="w-3 h-3 shrink-0" />
          <span className="truncate">
            {activeConnection?.connected
              ? `${activeConnection.targetLabel} (${activeConnection.engine.toUpperCase()}) · ${activeConnection.tables.length} tables`
              : 'No database connected'}
          </span>
        </button>

        {activeConnection?.connected && (
          <button
            type="button"
            onClick={() => setReadOnlyMode(!readOnlyMode)}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium cursor-pointer ${
              readOnlyMode
                ? 'border-[#D7D5CE] dark:border-[#2E2E2A] bg-white dark:bg-[#1A1A18] text-[#45443F] dark:text-[#C8C6BE]'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
            }`}
            title="Toggle read-only execution safeguard"
          >
            {readOnlyMode ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5" />}
            <span>{readOnlyMode ? 'Read-Only' : 'Read / Write'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveWorkspace('models')}
          className="hidden sm:inline-flex items-center gap-1 hover:text-[#141413] dark:hover:text-[#F4F4F2] cursor-pointer"
        >
          <Cpu className="w-3 h-3" />
          <span>Model Playground</span>
        </button>
      </div>

      <div className="flex items-center gap-3 shrink-0 font-mono text-[10.5px]">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#E5E4DF] dark:border-[#2B2B27] hover:bg-[#EFECE6] dark:hover:bg-[#1D1D1A] cursor-pointer"
        >
          <Terminal className="w-2.5 h-2.5" />
          <span>⌘K</span>
        </button>

        {runtimeInstance?.state === 'RUNNING' ? (
          <button
            type="button"
            onClick={() => setActiveWorkspace('monitor')}
            className="flex items-center gap-2 text-[#141413] dark:text-[#E5E4DF] hover:text-[#107E57] cursor-pointer"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
            <span>{runtimeInstance.modelName}</span>
            <span className="text-[#6E6D68]">· Loaded</span>
            {rssLabel && <span className="text-[#6E6D68]">· {rssLabel}</span>}
            {tokLabel && <span className="text-[#107E57] dark:text-[#10B981]">· {tokLabel}</span>}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setActiveWorkspace('models')}
            className="hover:text-[#141413] dark:hover:text-[#F4F4F2] cursor-pointer"
          >
            Local Inference: Idle
          </button>
        )}
      </div>
    </footer>
  );
};

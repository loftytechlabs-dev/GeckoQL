import React from 'react';
import {
  Home,
  TerminalSquare,
  Code2,
  Database,
  Cpu,
  BarChart3,
  GitBranch,
  History,
  Activity,
  ShieldCheck,
  BookOpen,
  Braces,
  Settings,
} from 'lucide-react';
import { GeckoLogo } from './GeckoLogo';
import type { GeckoqlWorkspaceId } from '../stores/useGeckoqlStore';

export const WORKSPACE_ITEMS: Array<{
  id: GeckoqlWorkspaceId;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'home', label: 'Home', shortcut: '⌘1', icon: Home },
  { id: 'compiler', label: 'AI Compiler', shortcut: '⌘2', icon: TerminalSquare },
  { id: 'studio', label: 'SQL Studio', shortcut: '⌘3', icon: Code2 },
  { id: 'explorer', label: 'Explorer', shortcut: '⌘4', icon: Database },
  { id: 'models', label: 'Model Playground', shortcut: '⌘5', icon: Cpu },
  { id: 'visual', label: 'Visual Intelligence', shortcut: '⌘6', icon: BarChart3 },
  { id: 'pipelines', label: 'Data Pipelines', shortcut: '⌘7', icon: GitBranch },
  { id: 'objects', label: 'Procedures & Triggers', shortcut: '', icon: Braces },
  { id: 'history', label: 'Query History', shortcut: '⌘8', icon: History },
  { id: 'monitor', label: 'System Monitor', shortcut: '⌘9', icon: Activity },
  { id: 'validation', label: 'gecko.cpp Validation', shortcut: '⌘0', icon: ShieldCheck },
  { id: 'guide', label: 'Guide & About', shortcut: '', icon: BookOpen },
  { id: 'settings', label: 'Settings', shortcut: '⌘,', icon: Settings },
];

interface SidebarNavProps {
  activeWorkspace: GeckoqlWorkspaceId;
  onSelect: (id: GeckoqlWorkspaceId) => void;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({ activeWorkspace, onSelect }) => {
  return (
    <aside
      aria-label="Primary Workspace Navigation"
      className="w-[188px] shrink-0 border-r border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex flex-col select-none"
    >
      <div className="px-3.5 py-3 flex items-center gap-2.5">
        <div className="w-8 h-8 shrink-0">
          <GeckoLogo className="w-8 h-8" />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold tracking-tight text-[#141413] dark:text-[#F4F4F2] leading-tight">
            GeckoQL
          </div>
          <div className="text-[10px] text-[#6E6D68] dark:text-[#8E8C84] truncate">
            Lofty Tech Labs
          </div>
        </div>
      </div>

      <nav className="flex-1 px-2 py-1 space-y-0.5 overflow-y-auto">
        {WORKSPACE_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeWorkspace === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12.5px] transition-colors cursor-pointer ${
                active
                  ? 'bg-white dark:bg-[#1C1C1A] text-[#141413] dark:text-[#F4F4F2] font-medium border border-[#E5E4DF] dark:border-[#2E2E2A] shadow-[0_1px_2px_rgba(0,0,0,0.03)]'
                  : 'text-[#55544F] dark:text-[#A3A199] hover:bg-[#F1F0EC] dark:hover:bg-[#191917] border border-transparent'
              }`}
              title={`${item.label} (${item.shortcut})`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${
                  active ? 'text-[#107E57] dark:text-[#10B981]' : 'text-[#6E6D68] dark:text-[#8E8C84]'
                }`}
              />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
};

import { useEffect } from 'react';
import { useGeckoqlStore } from './stores/useGeckoqlStore';
import { SidebarNav, WORKSPACE_ITEMS } from './components/SidebarNav';
import { StatusBar } from './components/StatusBar';
import { CommandPalette } from './components/CommandPalette';
import { ConnectionModal } from './components/ConnectionModal';
import { HomeWorkspace } from './workspaces/HomeWorkspace';
import { AiCompilerWorkspace } from './workspaces/AiCompilerWorkspace';
import { SqlStudioWorkspace } from './workspaces/SqlStudioWorkspace';
import { ExplorerWorkspace } from './workspaces/ExplorerWorkspace';
import { ModelPlaygroundWorkspace } from './workspaces/ModelPlaygroundWorkspace';
import { VisualIntelligenceWorkspace } from './workspaces/VisualIntelligenceWorkspace';
import { DataPipelinesWorkspace } from './workspaces/DataPipelinesWorkspace';
import { QueryHistoryWorkspace } from './workspaces/QueryHistoryWorkspace';
import { SystemMonitorWorkspace } from './workspaces/SystemMonitorWorkspace';
import { GeckoValidationWorkspace } from './workspaces/GeckoValidationWorkspace';
import { SettingsWorkspace } from './workspaces/SettingsWorkspace';
import { GuideWorkspace } from './workspaces/GuideWorkspace';
import { DatabaseObjectsWorkspace } from './workspaces/DatabaseObjectsWorkspace';
import { GeckoLogo } from './components/GeckoLogo';

export function App() {
  const { activeWorkspace, setActiveWorkspace, theme, bootstrap } = useGeckoqlStore();

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Apply light/dark class cleanly
  useEffect(() => {
    const root = document.documentElement;
    const apply = (dark: boolean) => {
      if (dark) root.classList.add('dark');
      else root.classList.remove('dark');
    };
    if (theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      apply(mq.matches);
      const handler = (e: MediaQueryListEvent) => apply(e.matches);
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    }
    apply(theme === 'dark');
    return undefined;
  }, [theme]);

  // Global keyboard workspace shortcuts (Cmd/Ctrl + 1..9, Cmd/Ctrl + ,)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === ',') {
        e.preventDefault();
        setActiveWorkspace('settings');
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        setActiveWorkspace('validation');
        return;
      }
      const num = Number(e.key);
      if (num >= 1 && num <= 9 && WORKSPACE_ITEMS[num - 1]) {
        e.preventDefault();
        setActiveWorkspace(WORKSPACE_ITEMS[num - 1].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setActiveWorkspace]);

  const renderWorkspace = () => {
    switch (activeWorkspace) {
      case 'home':
        return <HomeWorkspace />;
      case 'compiler':
        return <AiCompilerWorkspace />;
      case 'studio':
        return <SqlStudioWorkspace />;
      case 'explorer':
        return <ExplorerWorkspace />;
      case 'models':
        return <ModelPlaygroundWorkspace />;
      case 'visual':
        return <VisualIntelligenceWorkspace />;
      case 'pipelines':
        return <DataPipelinesWorkspace />;
      case 'history':
        return <QueryHistoryWorkspace />;
      case 'monitor':
        return <SystemMonitorWorkspace />;
      case 'validation':
        return <GeckoValidationWorkspace />;
      case 'guide':
        return <GuideWorkspace />;
      case 'objects':
        return <DatabaseObjectsWorkspace />;
      case 'settings':
        return <SettingsWorkspace />;
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#F7F6F3] dark:bg-[#0C0C0B] text-[#141413] dark:text-[#F4F4F2] overflow-hidden">
      {/* Native-precision macOS title bar */}
      <header className="h-9 px-4 border-b border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex items-center justify-between drag-region shrink-0 select-none">
        <div className="pl-16 flex items-center gap-2">
          <GeckoLogo className="w-4 h-4 text-[#141413] dark:text-[#F4F4F2]" />
          <span className="text-xs font-semibold tracking-tight">GeckoQL</span>
          <span className="text-[11px] text-[#6E6D68] dark:text-[#8E8C84]">by Lofty Tech Labs</span>
        </div>
        <div className="text-[11px] text-[#6E6D68] font-mono no-drag">
          Think in language. Execute in SQL.
        </div>
      </header>

      {/* Main Content Shell */}
      <div className="flex-1 flex min-h-0">
        <SidebarNav activeWorkspace={activeWorkspace} onSelect={setActiveWorkspace} />
        <div className="flex-1 flex flex-col min-w-0 min-h-0">{renderWorkspace()}</div>
      </div>

      <StatusBar />
      <CommandPalette />
      <ConnectionModal />
    </div>
  );
}

export default App;

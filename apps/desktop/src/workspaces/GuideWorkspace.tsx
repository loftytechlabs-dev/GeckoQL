import React from 'react';
import { BookOpen, Database, Sparkles, Table2, Workflow, Cpu, BarChart3, ShieldCheck } from 'lucide-react';
import { useGeckoqlStore, type GeckoqlWorkspaceId } from '../stores/useGeckoqlStore';

const steps: Array<{ title: string; body: string; workspace: GeckoqlWorkspaceId; action: string }> = [
  { title: '1. Connect a database', body: 'Open a local SQLite or DuckDB file, or connect to PostgreSQL, MySQL, MariaDB, SQL Server, or LoftyDB. GeckoQL reads the schema so queries use your real table and column names.', workspace: 'explorer', action: 'Open Explorer' },
  { title: '2. Choose a model', body: 'Open Model Playground to see the estimated memory need and safe budget for this device. Download a model marked Good or Excellent, then load it. A running model enables model assisted SQL.', workspace: 'models', action: 'Open models' },
  { title: '3. Ask for SQL', body: 'In AI Compiler, write a request such as “show employee with id 4”. Review the generated SQL and result before trusting it. SQL Studio lets you edit and run SQL directly.', workspace: 'compiler', action: 'Open compiler' },
  { title: '4. Explore and present', body: 'Explorer shows tables and rows. Visual Intelligence builds charts and dashboards from your data. Query History keeps earlier queries so you can return to them.', workspace: 'visual', action: 'Open visuals' },
];

const features = [
  { icon: Table2, title: 'SQL Studio', body: 'Write, format, explain, and run SQL. Draft SQL in its AI pane proposes a query from a prompt; it does not execute until you choose to run it.' },
  { icon: Workflow, title: 'Data Pipelines', body: 'Connect a source to filters and transforms, then to an export or database destination. Load the built-in example and use Dry Run to inspect rows at each step. Database writes require approval.' },
  { icon: Database, title: 'Procedures & Triggers', body: 'Describe a procedure, trigger, or cursor and ask AI for a dialect-specific draft. Review the SQL before creating supported objects. Cursors are snippets for routines or transactions.' },
  { icon: Cpu, title: 'Model Playground', body: 'Browse models, compare their estimated memory needs with your current RAM and GPU budget, download weights, and load a local runtime.' },
  { icon: BarChart3, title: 'Visual Intelligence', body: 'Create charts and dashboards from tables or query results. Save projects for later use.' },
  { icon: ShieldCheck, title: 'System Monitor & Validation', body: 'Monitor device resources and runtime events. The Gecko validation workspace runs engine checks and benchmarks.' },
];

export const GuideWorkspace: React.FC = () => {
  const { appInfo, setActiveWorkspace, setConnectionModalOpen } = useGeckoqlStore();
  return (
    <div className="flex-1 overflow-y-auto bg-[#F5F7F4] dark:bg-[#101310] text-[#18241E] dark:text-[#F0F5EF]">
      <div className="max-w-5xl mx-auto px-6 py-8 space-y-7">
        <section className="rounded-[24px] bg-[#10231D] px-7 py-8 text-white">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-[.2em] text-[#A5DEB6]"><BookOpen className="w-4 h-4" /> Guide & About</div>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight">Get from a question to an answer.</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-white/70">GeckoQL is a local-first database workspace by Lofty Tech Labs for writing SQL, asking questions in plain language, exploring data, building charts, and moving data through pipelines — powered by gecko.cpp.</p>
          <div className="mt-5 flex flex-wrap gap-2 text-xs"><span className="rounded-full border border-white/20 px-3 py-1">Lofty Tech Labs</span><span className="rounded-full border border-white/20 px-3 py-1">Version {appInfo?.version || '1.0.0'}</span><span className="rounded-full border border-white/20 px-3 py-1">Local data: {appInfo?.homeDir || '~/.geckoql'}</span></div>
        </section>
        <section>
          <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">Start here</h2><button type="button" onClick={() => setConnectionModalOpen(true)} className="rounded-lg bg-[#107E57] px-3 py-2 text-xs font-medium text-white cursor-pointer">Connect a database</button></div>
          <div className="mt-3 grid gap-3 md:grid-cols-2">{steps.map((step) => <article key={step.title} className="rounded-2xl border border-[#E1E9E0] dark:border-[#2B382E] bg-white dark:bg-[#19221B] p-5"><h3 className="font-semibold text-sm">{step.title}</h3><p className="mt-2 text-xs leading-5 text-[#607165] dark:text-[#A9B9AB]">{step.body}</p><button type="button" onClick={() => setActiveWorkspace(step.workspace)} className="mt-4 text-xs font-semibold text-[#107E57] dark:text-[#72D99E] cursor-pointer">{step.action} →</button></article>)}</div>
        </section>
        <section><h2 className="text-lg font-semibold">Workspaces</h2><div className="mt-3 grid gap-3 md:grid-cols-2">{features.map(({ icon: Icon, title, body }) => <article key={title} className="rounded-2xl border border-[#E1E9E0] dark:border-[#2B382E] bg-white dark:bg-[#19221B] p-5"><div className="flex items-center gap-2 text-sm font-semibold"><Icon className="w-4 h-4 text-[#107E57]" />{title}</div><p className="mt-2 text-xs leading-5 text-[#607165] dark:text-[#A9B9AB]">{body}</p></article>)}</div></section>
        <section className="rounded-2xl border border-[#CFE1D1] dark:border-[#34523A] bg-[#EDF7EE] dark:bg-[#15261A] p-5"><div className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="w-4 h-4" /> Try a complete pipeline</div><p className="mt-2 text-xs leading-5">Open Data Pipelines, choose <strong>Load example</strong>, then <strong>Dry Run</strong>. Click each result row to see the sample data after that step. The example does not need a database or input file.</p><button type="button" onClick={() => setActiveWorkspace('pipelines')} className="mt-3 text-xs font-semibold text-[#107E57] cursor-pointer">Open Data Pipelines →</button></section>
        <footer className="flex items-center gap-2 text-xs text-[#708074]"><Database className="w-4 h-4" /> Review generated SQL and backups before applying database changes.</footer>
      </div>
    </div>
  );
};

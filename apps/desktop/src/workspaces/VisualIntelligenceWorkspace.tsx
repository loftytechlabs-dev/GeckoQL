import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  MarkerType,
  type Node,
  type Edge,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  BarChart3,
  Bookmark,
  Copy,
  Database,
  Download,
  Expand,
  Grid3X3,
  History,
  KeyRound,
  Layers,
  LayoutGrid,
  Minimize2,
  Network,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ExplainPlanResult, SqlQueryResult } from '@geckoql/shared';
import {
  BRAND_THEMES,
  buildVisualSqlQuery,
  createDefaultVisualSpec,
  evaluateCalculatedFieldsOnRows,
  getChartDefinition,
  quoteIdent,
  type CalculatedFieldDef,
  type CanvasWidgetItem,
  type DashboardPage,
  type DashboardProject,
  type FieldDataType,
  type VisualSpec,
  type VisualTransformStep,
} from '@geckoql/analytics-studio';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';
import { type RendererHandle } from '../components/analytics/EChartsAdapter';
import { UnifiedVisualizationRenderer } from '../components/analytics/UnifiedVisualizationRenderer';
import { ChartGalleryModal } from '../components/analytics/ChartGalleryModal';
import {
  StudioDataExplorer,
  inferColumnTypeAndRole,
  type DragFieldPayload,
  type ImportedDatasetSummary,
} from '../components/analytics/StudioDataExplorer';
import { StudioInspector } from '../components/analytics/StudioInspector';
import { StudioBottomDrawer } from '../components/analytics/StudioBottomDrawer';
import {
  buildStandaloneDashboardHtml,
  exportChartSpecOrData,
  stripCredentialsFromDashboardProject,
} from '../components/analytics/studioExport';

function createInitialProject(): DashboardProject {
  const now = Date.now();
  const pageId = `page_${now}`;
  const firstSpec = createDefaultVisualSpec({
    title: 'Primary Analysis',
    chartType: 'bar_vertical',
    dataSource: { mode: 'direct_sql', sql: '' },
  });
  return {
    version: '2.0',
    id: `dash_${now}`,
    name: 'Executive Analytics Studio',
    pages: [
      {
        id: pageId,
        name: 'Overview',
        layoutMode: 'freeform',
        width: 1200,
        height: 760,
        gridCols: 12,
        snapToGrid: true,
        gridSize: 16,
        widgets: [
          {
            id: `w_${now}`,
            kind: 'chart',
            x: 24,
            y: 24,
            w: 600,
            h: 410,
            zIndex: 1,
            spec: firstSpec,
          },
        ],
      },
    ],
    activePageId: pageId,
    bookmarks: [],
    themeId: 'geckoql-white',
    parameters: [],
    preserveFiltersAcrossPages: true,
    createdAt: now,
    updatedAt: now,
  };
}

export const VisualIntelligenceWorkspace: React.FC = () => {
  const {
    theme,
    activeConfig,
    activeConnection,
    schemaSnapshot,
    charts,
    pendingChartSql,
    setPendingChartSql,
    setConnectionModalOpen,
    refreshSchema,
    selectedProviderId,
  } = useGeckoqlStore();

  const [mode, setMode] = useState<'analytics' | 'er'>(pendingChartSql ? 'analytics' : 'analytics');
  const [project, setProject] = useState<DashboardProject>(createInitialProject);
  const [pastProjects, setPastProjects] = useState<DashboardProject[]>([]);
  const [futureProjects, setFutureProjects] = useState<DashboardProject[]>([]);
  const [selectedWidgetIds, setSelectedWidgetIds] = useState<string[]>(() => [
    project.pages[0]?.widgets[0]?.id || '',
  ]);

  // Dockable / Collapsible Studio Panels
  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [showBottomDrawer, setShowBottomDrawer] = useState(true);
  const [leftWidth, setLeftWidth] = useState(244);
  const [rightWidth, setRightWidth] = useState(310);
  const [bottomHeight, setBottomHeight] = useState(220);
  const [canvasZoom, setCanvasZoom] = useState(1.0);
  const [presentationMode, setPresentationMode] = useState(false);

  // Data, Semantic Model, Datasets, AI & Results per widget/session
  const [widgetResults, setWidgetResults] = useState<Record<string, SqlQueryResult>>({});
  const [explainPlan, setExplainPlan] = useState<ExplainPlanResult | null>(null);
  const [datasets, setDatasets] = useState<ImportedDatasetSummary[]>([]);
  const [activeDatasetId, setActiveDatasetId] = useState<string | null>(null);
  const [calculatedFields, setCalculatedFields] = useState<CalculatedFieldDef[]>([]);
  const [crossFilter, setCrossFilter] = useState<{ field: string; values: Set<string>; sourceWidgetId: string } | null>(
    null
  );
  const [savedDashboards, setSavedDashboards] = useState<Array<{ id: string; name: string; project: DashboardProject }>>([]);
  const [versions, setVersions] = useState<Array<{ id: string; label: string; project: DashboardProject; createdAt: number }>>([]);
  const [showGallery, setShowGallery] = useState(false);
  const [favCharts, setFavCharts] = useState<string[]>(['bar_vertical', 'line', 'scatter', 'waterfall', 'kpi']);
  const [recentCharts, setRecentCharts] = useState<string[]>(['bar_vertical', 'line']);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | undefined>(undefined);
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [snapGuide, setSnapGuide] = useState<{ x?: number; y?: number }>({});
  const [exportOpen, setExportOpen] = useState(false);
  const [erSearch, setErSearch] = useState('');

  const rendererRefs = useRef<Record<string, RendererHandle | null>>({});
  const canvasRef = useRef<HTMLDivElement>(null);

  const isDark =
    theme === 'dark' ||
    (theme === 'system' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);

  const activePage: DashboardPage = useMemo(
    () => project.pages.find((p) => p.id === project.activePageId) || project.pages[0],
    [project]
  );

  const selectedWidget: CanvasWidgetItem | null = useMemo(
    () => activePage.widgets.find((w) => w.id === selectedWidgetIds[0]) || activePage.widgets[0] || null,
    [activePage, selectedWidgetIds]
  );

  const commitProject = useCallback((updater: (prev: DashboardProject) => DashboardProject) => {
    setProject((prev) => {
      setPastProjects((h) => [...h.slice(-24), prev]);
      setFutureProjects([]);
      return updater({ ...prev, updatedAt: Date.now() });
    });
  }, []);

  const handleUndo = useCallback(() => {
    setPastProjects((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1];
      setFutureProjects((f) => [project, ...f]);
      setProject(previous);
      return h.slice(0, -1);
    });
  }, [project]);

  const handleRedo = useCallback(() => {
    setFutureProjects((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPastProjects((h) => [...h, project]);
      setProject(next);
      return f.slice(1);
    });
  }, [project]);

  // Bootstrap persisted dashboards, datasets & calculated fields
  useEffect(() => {
    void (async () => {
      try {
        const [ds, dashes, sem] = await Promise.all([
          geckoqlApi.invoke('studio:list-datasets', undefined),
          geckoqlApi.invoke('studio:list-dashboards', undefined),
          geckoqlApi.invoke('studio:list-semantic', undefined),
        ]);
        setDatasets(ds);
        setSavedDashboards(dashes);
        if (sem[0]?.calculatedFields) setCalculatedFields(sem[0].calculatedFields);
      } catch {}
    })();
  }, []);

  // Keyboard shortcuts (Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z redo, Escape exit presentation)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && presentationMode) {
        setPresentationMode(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && e.shiftKey) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo, handleRedo, presentationMode]);

  const executeWidgetSql = useCallback(
    async (widgetId: string, overrideSql?: string, sourceSpec?: VisualSpec) => {
      if (!activeConfig) return;
      const w = activePage.widgets.find((item) => item.id === widgetId);
      const spec = sourceSpec ?? w?.spec;
      const targetSql = (overrideSql ?? spec?.dataSource.sql ?? '').trim();
      if (!targetSql) return;

      const res = await geckoqlApi.invoke('db:execute', {
        config: activeConfig,
        query: targetSql,
        readOnly: true,
      });
      setWidgetResults((prev) => ({ ...prev, [widgetId]: res }));

      // Auto-guess initial encodings cleanly if none are bound yet
      if (res.success && res.columns.length > 0 && spec && !spec.encodings.x && (!spec.encodings.y || spec.encodings.y.length === 0)) {
        const labelCol =
          res.columns.find((c) => res.rows.some((r) => typeof r[c] === 'string' && Number.isNaN(Number(r[c])))) ||
          res.columns[0];
        const numericCandidates = res.columns.filter((c) =>
          c !== labelCol &&
          !/(^id$|_id$|date|year|time)/i.test(c) &&
          res.rows.some((r) => r[c] !== null && r[c] !== '' && Number.isFinite(Number(r[c])))
        );
        const numCol = numericCandidates.find((c) => /amount|salary|revenue|sales|price|total|cost|score|count|quantity/i.test(c)) || numericCandidates[0];
        const distinctCategories = new Set(res.rows.map((row) => String(row[labelCol] ?? 'NULL'))).size;
        const repeatedCategories = distinctCategories < res.rows.length && distinctCategories <= 24;
        const aggregation = repeatedCategories
          ? /rate|ratio|pct|percent|score|avg|average/i.test(numCol || '') ? 'avg' : 'sum'
          : 'none';

        commitProject((prev) => ({
          ...prev,
          pages: prev.pages.map((p) =>
            p.id === activePage.id
              ? {
                  ...p,
                  widgets: p.widgets.map((item) =>
                    item.id === widgetId && item.spec
                      ? {
                          ...item,
                          spec: {
                            ...item.spec,
                            encodings: {
                              ...item.spec.encodings,
                              x: { field: labelCol, role: 'dimension' },
                              y: numCol ? [{ field: numCol, role: 'measure', aggregation }] : [],
                            },
                          },
                        }
                      : item
                  ),
                }
              : p
          ),
        }));
      }
    },
    [activeConfig, activePage.id, activePage.widgets, commitProject]
  );

  // Seamless "Visualize Result" handoff from SQL Studio / AI Compiler
  useEffect(() => {
    if (!pendingChartSql) return;
    const sqlStr = pendingChartSql;
    setPendingChartSql(null);
    setMode('analytics');
    const targetId = selectedWidget?.id || activePage.widgets[0]?.id;
    if (!targetId) return;

    commitProject((prev) => ({
      ...prev,
      pages: prev.pages.map((p) =>
        p.id === activePage.id
          ? {
              ...p,
              widgets: p.widgets.map((w) =>
                w.id === targetId && w.spec
                  ? {
                      ...w,
                      spec: {
                        ...w.spec,
                        dataSource: { ...w.spec.dataSource, mode: 'direct_sql', tableName: undefined, sql: sqlStr },
                        encodings: {},
                      },
                    }
                  : w
              ),
            }
          : p
      ),
    }));
    if (activeConfig) {
      void executeWidgetSql(targetId, sqlStr);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingChartSql]);

  const updateSelectedSpec = useCallback(
    (nextSpec: VisualSpec) => {
      if (!selectedWidget) return;
      // Rebuild SQL cleanly if in table/visual-query mode
      let syncedSpec = nextSpec;
      if (nextSpec.dataSource.mode === 'table' && nextSpec.dataSource.tableName) {
        const plan = buildVisualSqlQuery(nextSpec, schemaSnapshot);
        syncedSpec = { ...nextSpec, dataSource: { ...nextSpec.dataSource, sql: plan.sql } };
      }
      commitProject((prev) => ({
        ...prev,
        pages: prev.pages.map((p) =>
          p.id === activePage.id
            ? {
                ...p,
                widgets: p.widgets.map((w) => (w.id === selectedWidget.id ? { ...w, spec: syncedSpec } : w)),
              }
            : p
        ),
      }));
      if (
        syncedSpec.dataSource.mode === 'table' &&
        syncedSpec.dataSource.sql &&
        syncedSpec.dataSource.sql !== selectedWidget.spec?.dataSource.sql &&
        activeConfig
      ) {
        void executeWidgetSql(selectedWidget.id, syncedSpec.dataSource.sql);
      }
    },
    [selectedWidget, schemaSnapshot, commitProject, activePage.id, activeConfig, executeWidgetSql]
  );

  // Active dataset / SQL rows + calculated fields evaluation + cross-filter slicing
  const getWidgetData = useCallback(
    (w: CanvasWidgetItem): { rows: Array<Record<string, unknown>>; columns: string[] } => {
      const dsId = w.spec?.dataSource.datasetId || activeDatasetId;
      const ds = dsId ? datasets.find((d) => d.id === dsId) : null;
      const res = widgetResults[w.id];
      let rows: Array<Record<string, unknown>> = [];
      let columns: string[] = [];
      if (ds && w.spec?.dataSource.mode === 'dataset') {
        rows = ds.rows;
        columns = ds.columns;
      } else if (res?.success) {
        rows = res.rows;
        columns = res.columns;
      } else if (ds) {
        rows = ds.rows;
        columns = ds.columns;
      }

      if (calculatedFields.length > 0 && rows.length > 0) {
        const evaluated = evaluateCalculatedFieldsOnRows(rows, calculatedFields);
        rows = evaluated.rows;
        for (const cf of calculatedFields) {
          if (!evaluated.errors[cf.name] && !columns.includes(cf.name)) columns = [...columns, cf.name];
        }
      }

      if (crossFilter && crossFilter.sourceWidgetId !== w.id && w.spec?.interactions.crossFilter !== false) {
        const cfCol = crossFilter.field;
        if (columns.includes(cfCol)) {
          rows = rows.filter((r) => crossFilter.values.has(String(r[cfCol] ?? '')));
        }
      }
      return { rows, columns };
    },
    [activeDatasetId, datasets, widgetResults, calculatedFields, crossFilter]
  );

  const selectedData = useMemo(
    () => (selectedWidget ? getWidgetData(selectedWidget) : { rows: [], columns: [] }),
    [selectedWidget, getWidgetData]
  );

  const fieldTypes = useMemo<Record<string, FieldDataType>>(() => {
    const map: Record<string, FieldDataType> = {};
    for (const c of selectedData.columns) {
      map[c] = inferColumnTypeAndRole(c, undefined, selectedData.rows).dataType;
    }
    return map;
  }, [selectedData]);

  // Scheduled auto-refresh timer when configured
  useEffect(() => {
    const sec = selectedWidget?.spec?.dataSource.refreshIntervalSec || 0;
    if (!sec || !selectedWidget || !activeConfig) return;
    const t = setInterval(() => {
      void executeWidgetSql(selectedWidget.id);
    }, sec * 1000);
    return () => clearInterval(t);
  }, [selectedWidget, activeConfig, executeWidgetSql]);

  const handleAddWidget = (kind: CanvasWidgetItem['kind'], chartType = 'bar_vertical', title = 'New Visualization') => {
    const now = Date.now();
    const nextY = Math.max(24, ...activePage.widgets.map((item) => item.y + item.h + 24));
    const w: CanvasWidgetItem = {
      id: `w_${now}_${Math.random().toString(36).slice(2, 5)}`,
      kind,
      x: 24,
      y: nextY,
      w: kind === 'chart' ? 600 : kind === 'kpi_block' ? 280 : 320,
      h: kind === 'chart' ? 340 : kind === 'filter_control' ? 140 : 160,
      zIndex: activePage.widgets.length + 1,
      spec:
        kind === 'chart' || kind === 'kpi_block'
          ? createDefaultVisualSpec({
              title,
              chartType: kind === 'kpi_block' ? 'kpi' : chartType,
              marks: [getChartDefinition(kind === 'kpi_block' ? 'kpi' : chartType).defaultMark],
              dataSource: activeDatasetId
                ? { mode: 'dataset', datasetId: activeDatasetId }
                : { mode: 'direct_sql', sql: selectedWidget?.spec?.dataSource.sql || '' },
              encodings: selectedWidget?.spec?.encodings ? structuredClone(selectedWidget.spec.encodings) : {},
            })
          : undefined,
      widgetConfig:
        kind === 'text'
          ? { textContent: 'Analytical Summary Note', fontSize: 15 }
          : kind === 'filter_control'
            ? { filterField: selectedData.columns[0] || '' }
            : kind === 'shape'
              ? { shapeKind: 'divider' }
              : undefined,
    };
    commitProject((prev) => ({
      ...prev,
      pages: prev.pages.map((p) => (p.id === activePage.id ? { ...p, widgets: [...p.widgets, w] } : p)),
    }));
    setSelectedWidgetIds([w.id]);
    requestAnimationFrame(() => canvasRef.current?.scrollTo({ top: Math.max(0, w.y - 24) }));
    if (w.spec?.dataSource.sql && activeConfig) void executeWidgetSql(w.id, w.spec.dataSource.sql, w.spec);
  };

  const addTableChart = (tableName: string) => {
    if (!activeConfig) return;
    const sql = `SELECT * FROM ${quoteIdent(tableName, activeConfig.engine)} LIMIT 300;`;
    const now = Date.now();
    const spec = createDefaultVisualSpec({
      title: tableName.replace(/_/g, ' '),
      chartType: 'bar_vertical',
      dataSource: { mode: 'table', tableName, sql, engine: activeConfig.engine },
    });
    const emptyTarget = [selectedWidget, ...activePage.widgets].find((item) =>
      item?.kind === 'chart' && item.spec && !item.spec.dataSource.sql && !widgetResults[item.id]
    );
    if (emptyTarget) {
      commitProject((prev) => ({
        ...prev,
        pages: prev.pages.map((page) => page.id === activePage.id
          ? { ...page, widgets: page.widgets.map((item) => item.id === emptyTarget.id ? { ...item, spec } : item) }
          : page),
      }));
      setSelectedWidgetIds([emptyTarget.id]);
      requestAnimationFrame(() => canvasRef.current?.scrollTo({ top: Math.max(0, emptyTarget.y - 24) }));
      void executeWidgetSql(emptyTarget.id, sql, spec);
      return;
    }
    const widget: CanvasWidgetItem = {
      id: `w_${now}_${Math.random().toString(36).slice(2, 5)}`,
      kind: 'chart',
      x: 24,
      y: Math.max(24, ...activePage.widgets.map((item) => item.y + item.h + 24)),
      w: 600,
      h: 410,
      zIndex: activePage.widgets.length + 1,
      spec,
    };
    commitProject((prev) => ({
      ...prev,
      pages: prev.pages.map((page) => page.id === activePage.id
        ? { ...page, widgets: [...page.widgets, widget] }
        : page),
    }));
    setSelectedWidgetIds([widget.id]);
    requestAnimationFrame(() => canvasRef.current?.scrollTo({ top: Math.max(0, widget.y - 24) }));
    void executeWidgetSql(widget.id, sql, spec);
  };

  const handleAiAnalyze = async (promptOverride?: string) => {
    const q = (promptOverride ?? aiPrompt).trim();
    if (!q) return;
    setAiBusy(true);
    try {
      const res = await geckoqlApi.invoke('studio:ai-analyze', {
        prompt: q,
        config: activeConfig || undefined,
        currentSpec: selectedWidget?.spec,
        datasetColumns: selectedData.columns,
        datasetSampleRows: selectedData.rows.slice(0, 120),
        providerId: selectedProviderId,
      });
      setAiExplanation(res.explanation);
      setFollowUps(res.followUpSuggestions);
      if (selectedWidget) {
        if (res.result) {
          setWidgetResults((prev) => ({ ...prev, [selectedWidget.id]: res.result! }));
        }
        updateSelectedSpec(res.recommendedSpec);
      } else {
        handleAddWidget('chart', res.recommendedSpec.chartType, res.recommendedSpec.title);
      }
      if (!promptOverride) setAiPrompt('');
    } finally {
      setAiBusy(false);
    }
  };

  const handleQuickBindField = (payload: DragFieldPayload) => {
    if (!selectedWidget?.spec) return;
    const next = structuredClone(selectedWidget.spec);
    if (payload.tableName && !next.dataSource.tableName && next.dataSource.mode !== 'dataset') {
      next.dataSource.mode = 'table';
      next.dataSource.tableName = payload.tableName;
    }
    if (payload.role === 'measure') {
      next.encodings.y = [...(next.encodings.y || []), { field: payload.field, role: 'measure', aggregation: 'sum' }];
    } else {
      next.encodings.x = { field: payload.field, role: 'dimension', dataType: payload.dataType };
    }
    updateSelectedSpec(next);
  };

  const handleCanvasDragMove = (widgetId: string, startE: React.MouseEvent, modeOp: 'move' | 'resize') => {
    if (presentationMode) return;
    startE.stopPropagation();
    const target = activePage.widgets.find((w) => w.id === widgetId);
    if (!target || target.locked) return;
    const startX = startE.clientX;
    const startY = startE.clientY;
    const origX = target.x;
    const origY = target.y;
    const origW = target.w;
    const origH = target.h;
    const grid = activePage.snapToGrid ? activePage.gridSize : 1;

    const onMove = (ev: MouseEvent) => {
      const dx = (ev.clientX - startX) / canvasZoom;
      const dy = (ev.clientY - startY) / canvasZoom;
      setProject((prev) => ({
        ...prev,
        pages: prev.pages.map((p) =>
          p.id !== activePage.id
            ? p
            : {
                ...p,
                widgets: p.widgets.map((w) => {
                  if (w.id !== widgetId) return w;
                  if (modeOp === 'move') {
                    let nx = Math.max(8, Math.round((origX + dx) / grid) * grid);
                    let ny = Math.max(8, Math.round((origY + dy) / grid) * grid);
                    let gx: number | undefined;
                    let gy: number | undefined;
                    for (const peer of p.widgets) {
                      if (peer.id === widgetId) continue;
                      if (Math.abs(peer.x - nx) < 10) {
                        nx = peer.x;
                        gx = peer.x;
                      }
                      if (Math.abs(peer.y - ny) < 10) {
                        ny = peer.y;
                        gy = peer.y;
                      }
                    }
                    setSnapGuide({ x: gx, y: gy });
                    return { ...w, x: nx, y: ny };
                  }
                  const nw = Math.max(220, Math.round((origW + dx) / grid) * grid);
                  const nh = Math.max(130, Math.round((origH + dy) / grid) * grid);
                  return { ...w, w: nw, h: nh };
                }),
              }
        ),
      }));
    };
    const onUp = () => {
      setSnapGuide({});
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // ER Schema Diagram Nodes & Edges (Preserved cleanly)
  const { initialNodes, initialEdges } = useMemo(() => {
    const tables = schemaSnapshot?.tables || activeConnection?.tables || [];
    const q = erSearch.trim().toLowerCase();
    const cols = 3;
    const nodes: Node[] = tables.map((t, idx) => {
      const highlighted =
        q.length > 0 && (t.name.toLowerCase().includes(q) || t.columns.some((c) => c.name.toLowerCase().includes(q)));
      return {
        id: t.name,
        position: { x: (idx % cols) * 320 + 40, y: Math.floor(idx / cols) * 260 + 40 },
        data: {
          label: (
            <div className={`min-w-[230px] text-left rounded-lg overflow-hidden ${highlighted ? 'ring-2 ring-[#107E57]' : ''}`}>
              <div className="px-3 py-1.5 bg-[#141413] text-white text-xs font-semibold flex items-center justify-between">
                <span>{t.name}</span>
                <span className="font-mono text-[10px] opacity-70">{t.columns.length} cols</span>
              </div>
              <div className="p-2 bg-white dark:bg-[#161614] divide-y divide-[#EFECE6] dark:divide-[#242420]">
                {t.columns.slice(0, 8).map((c) => (
                  <div key={c.name} className="py-1 flex items-center justify-between gap-3 text-[11px]">
                    <span className="flex items-center gap-1 font-mono truncate">
                      {c.primaryKey && <KeyRound className="w-2.5 h-2.5 text-[#107E57]" />}
                      {c.name}
                    </span>
                    <span className="text-[10px] text-[#8C8B84] font-mono">{c.type}</span>
                  </div>
                ))}
              </div>
            </div>
          ),
        },
        style: { padding: 0, border: '1px solid #D9D8D2', borderRadius: 8, background: 'transparent' },
      };
    });
    const edges: Edge[] = [];
    for (const t of tables) {
      for (const fk of t.foreignKeys || []) {
        edges.push({
          id: `fk_${t.name}_${fk.column}_${fk.referencesTable}`,
          source: t.name,
          target: fk.referencesTable,
          label: `${fk.column} → ${fk.referencesColumn}`,
          type: 'smoothstep',
          markerEnd: { type: MarkerType.ArrowClosed, color: '#107E57' },
          style: { stroke: '#107E57', strokeWidth: 1.8 },
          labelStyle: { fontSize: 10, fill: '#107E57' },
        });
      }
    }
    for (const inf of schemaSnapshot?.inferredRelationships || []) {
      edges.push({
        id: `inf_${inf.fromTable}_${inf.fromColumn}_${inf.toTable}`,
        source: inf.fromTable,
        target: inf.toTable,
        label: `Inferred (${Math.round(inf.confidence * 100)}%): ${inf.fromColumn} → ${inf.toColumn}`,
        type: 'smoothstep',
        animated: true,
        style: { stroke: '#D97706', strokeDasharray: '5 4', strokeWidth: 1.4 },
        labelStyle: { fontSize: 10, fill: '#B45309' },
      });
    }
    return { initialNodes: nodes, initialEdges: edges };
  }, [schemaSnapshot, activeConnection?.tables, erSearch]);

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState(initialNodes);
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState(initialEdges);
  useEffect(() => {
    setRfNodes(initialNodes);
    setRfEdges(initialEdges);
  }, [initialNodes, initialEdges, setRfNodes, setRfEdges]);

  const activeTheme = BRAND_THEMES.find((t) => t.id === project.themeId) || BRAND_THEMES[0];

  return (
    <div className={`flex-1 flex flex-col min-h-0 ${presentationMode ? 'fixed inset-0 z-50' : ''} bg-[#F7F6F3] dark:bg-[#0C0C0B]`}>
      {/* Top Studio Bar */}
      <header className="px-4 py-2 border-b border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] flex items-center justify-between gap-3 shrink-0 min-w-0 overflow-x-auto whitespace-nowrap">
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#F1F0EC] dark:bg-[#1E1E1B] text-[11px]">
            <button
              type="button"
              onClick={() => setMode('analytics')}
              className={`px-2.5 py-1 rounded-md font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                mode === 'analytics' ? 'bg-white dark:bg-[#141413] shadow-xs' : 'text-[#6E6D68]'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5 text-[#107E57]" />
              <span>Analytics Studio</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('er')}
              className={`px-2.5 py-1 rounded-md font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                mode === 'er' ? 'bg-white dark:bg-[#141413] shadow-xs' : 'text-[#6E6D68]'
              }`}
            >
              <Network className="w-3.5 h-3.5 text-[#107E57]" />
              <span>ER Schema</span>
            </button>
          </div>

          {mode === 'analytics' && !presentationMode && (
            <div className="flex items-center gap-1 text-[11px]">
              <button type="button" onClick={() => setShowLeftPanel((v) => !v)} className={`p-1.5 rounded border ${showLeftPanel ? 'border-[#107E57] text-[#107E57]' : 'border-[#E5E4DF] text-[#6E6D68]'} cursor-pointer`} title="Toggle Data Explorer">
                <PanelLeft className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => setShowBottomDrawer((v) => !v)} className={`p-1.5 rounded border ${showBottomDrawer ? 'border-[#107E57] text-[#107E57]' : 'border-[#E5E4DF] text-[#6E6D68]'} cursor-pointer`} title="Toggle Data & SQL Drawer">
                <PanelBottom className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => setShowRightPanel((v) => !v)} className={`p-1.5 rounded border ${showRightPanel ? 'border-[#107E57] text-[#107E57]' : 'border-[#E5E4DF] text-[#6E6D68]'} cursor-pointer`} title="Toggle Visual Inspector">
                <PanelRight className="w-3.5 h-3.5" />
              </button>
              <div className="h-4 w-px bg-[#E5E4DF] mx-1" />
              <button type="button" onClick={handleUndo} disabled={pastProjects.length === 0} className="p-1.5 rounded border border-[#E5E4DF] disabled:opacity-40 cursor-pointer" title="Undo (Cmd+Z)">
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={handleRedo} disabled={futureProjects.length === 0} className="p-1.5 rounded border border-[#E5E4DF] disabled:opacity-40 cursor-pointer" title="Redo (Cmd+Shift+Z)">
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <div className="h-4 w-px bg-[#E5E4DF] mx-1" />
              <button type="button" onClick={() => handleAddWidget('chart')} className="px-2 py-1 rounded border border-[#E5E4DF] inline-flex items-center gap-1 hover:border-[#107E57] cursor-pointer">
                <Plus className="w-3 h-3 text-[#107E57]" /> Chart
              </button>
              <button type="button" onClick={() => handleAddWidget('kpi_block')} className="px-2 py-1 rounded border border-[#E5E4DF] hover:border-[#107E57] cursor-pointer">
                + KPI
              </button>
              <button type="button" onClick={() => handleAddWidget('text')} className="px-2 py-1 rounded border border-[#E5E4DF] hover:border-[#107E57] cursor-pointer">
                + Text
              </button>
              <button type="button" onClick={() => setShowGallery(true)} className="px-2 py-1 rounded border border-[#E5E4DF] inline-flex items-center gap-1 hover:border-[#107E57] cursor-pointer">
                <LayoutGrid className="w-3 h-3 text-[#107E57]" /> 120 Charts
              </button>
            </div>
          )}
        </div>

        {/* Gecko AI Quick Ask + Save + Export + Presentation + Connect */}
        <div className="flex items-center gap-1.5 text-[11px] shrink-0">
          {mode === 'analytics' && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAiAnalyze();
                }}
                className="flex items-center gap-1 bg-[#FAF9F6] dark:bg-[#1A1A18] border border-[#E5E4DF] dark:border-[#2A2A26] rounded-lg px-2 py-1"
              >
                <Wand2 className="w-3.5 h-3.5 text-[#107E57]" />
                <input
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Ask Gecko: 'stacked area by month', 'top 5'..."
                  className="bg-transparent outline-none w-36 text-[11px]"
                />
                <button type="submit" disabled={aiBusy} className="text-[#107E57] font-medium cursor-pointer">
                  {aiBusy ? '...' : 'Go'}
                </button>
              </form>

              <button
                type="button"
                onClick={() => {
                  void geckoqlApi
                    .invoke('studio:save-dashboard', {
                      project,
                      versionLabel: `Snapshot ${new Date().toLocaleTimeString()}`,
                    })
                    .then(() => geckoqlApi.invoke('studio:list-versions', { dashboardId: project.id }))
                    .then(setVersions);
                }}
                className="px-2.5 py-1 rounded-lg border border-[#E5E4DF] inline-flex items-center gap-1 hover:border-[#107E57] cursor-pointer"
                title="Save dashboard project & version history"
              >
                <Save className="w-3.5 h-3.5 text-[#107E57]" /> Save
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setExportOpen((v) => !v)}
                  className="px-2.5 py-1 rounded-lg border border-[#E5E4DF] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Export
                </button>
                {exportOpen && (
                  <div className="absolute right-0 mt-1 w-52 bg-white dark:bg-[#181816] border border-[#E5E4DF] rounded-xl shadow-lg p-1.5 z-50 text-xs space-y-0.5">
                    {(['png', 'jpeg', 'svg', 'pdf', 'csv', 'xlsx', 'json', 'html'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => {
                          setExportOpen(false);
                          if (selectedWidget?.spec) {
                            void exportChartSpecOrData(
                              fmt,
                              selectedWidget.spec,
                              selectedData.rows,
                              selectedData.columns,
                              rendererRefs.current[selectedWidget.id] || null
                            );
                          }
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-[#FAF9F6] dark:hover:bg-[#22221F] uppercase text-[11px] cursor-pointer"
                      >
                        Export Chart as {fmt}
                      </button>
                    ))}
                    <div className="border-t border-[#EFECE6] my-1" />
                    <button
                      type="button"
                      onClick={() => {
                        setExportOpen(false);
                        const html = buildStandaloneDashboardHtml(
                          project.name,
                          activePage.widgets
                            .filter((w) => w.spec)
                            .map((w) => {
                              const d = getWidgetData(w);
                              return {
                                title: w.spec!.title,
                                rows: d.rows,
                                columns: d.columns,
                                imgDataUrl: rendererRefs.current[w.id]?.exportPngDataUrl('png') || undefined,
                              };
                            })
                        );
                        void geckoqlApi.invoke('app:save-file', {
                          title: 'Export Offline Interactive Dashboard HTML',
                          defaultName: `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`,
                          content: html,
                          filters: [{ name: 'HTML', extensions: ['html'] }],
                        });
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-[#FAF9F6] text-[11px] cursor-pointer"
                    >
                      Dashboard Offline HTML
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExportOpen(false);
                        void geckoqlApi.invoke('app:save-file', {
                          title: 'Export GeckoQL Project (.geckoqlviz.json)',
                          defaultName: `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.geckoqlviz.json`,
                          content: JSON.stringify(stripCredentialsFromDashboardProject(project), null, 2),
                          filters: [{ name: 'GeckoQL Project', extensions: ['json'] }],
                        });
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-[#FAF9F6] text-[11px] cursor-pointer"
                    >
                      Project File (Credential-Free)
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setPresentationMode((p) => !p)}
                className="p-1.5 rounded-lg border border-[#E5E4DF] cursor-pointer"
                title={presentationMode ? 'Exit Presentation Mode' : 'Fullscreen Presentation Mode'}
              >
                {presentationMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Expand className="w-3.5 h-3.5" />}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setConnectionModalOpen(true)}
            className="p-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] inline-flex items-center cursor-pointer"
            title={activeConnection?.targetLabel || 'Connect DB'}
            aria-label="Select database"
          >
            <Database className="w-3.5 h-3.5 text-[#107E57]" />
          </button>
        </div>
      </header>

      {mode === 'er' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-4 py-2 border-b border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#8C8B84] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={erSearch}
                  onChange={(e) => setErSearch(e.target.value)}
                  placeholder="Highlight table or column..."
                  className="pl-8 pr-2.5 py-1 rounded-md border border-[#E5E4DF] bg-white dark:bg-[#141413] text-xs outline-none"
                />
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11px]">
                <span className="w-4 h-0.5 bg-[#107E57] inline-block" /> Declared FK
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-700">
                <span className="w-4 border-t-2 border-dashed border-amber-600 inline-block" /> Heuristic Inferred
              </span>
            </div>
            <button type="button" onClick={() => void refreshSchema(true)} className="px-2.5 py-1 rounded-md border border-[#E5E4DF] inline-flex items-center gap-1 cursor-pointer">
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <ReactFlow nodes={rfNodes} edges={rfEdges} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} fitView>
              <Background gap={18} size={1} />
              <Controls />
              <MiniMap />
            </ReactFlow>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left Panel — Data Explorer */}
          {showLeftPanel && !presentationMode && (
            <div style={{ width: leftWidth }} className="shrink-0 border-r border-[#E5E4DF] dark:border-[#252522] relative">
              <StudioDataExplorer
                schema={schemaSnapshot}
                connectionLabel={activeConnection?.targetLabel}
                datasets={datasets}
                activeRows={selectedData.rows}
                activeColumns={selectedData.columns}
                calculatedFields={calculatedFields}
                onDragFieldStart={() => {}}
                onQuickBindField={handleQuickBindField}
                onSelectTable={(tableName) => {
                  const sqlStr = `SELECT * FROM ${quoteIdent(tableName, activeConfig?.engine ?? 'postgres')} LIMIT 300;`;
                  if (selectedWidget?.spec) {
                    updateSelectedSpec({
                      ...selectedWidget.spec,
                      dataSource: { mode: 'table', tableName, sql: sqlStr, engine: activeConfig?.engine },
                    });
                    if (activeConfig) void executeWidgetSql(selectedWidget.id, sqlStr);
                  }
                }}
                onCreateChartFromTable={addTableChart}
                onSelectDataset={(dsId) => {
                  setActiveDatasetId(dsId);
                  const ds = datasets.find((d) => d.id === dsId);
                  if (ds && selectedWidget?.spec) {
                    updateSelectedSpec({
                      ...selectedWidget.spec,
                      dataSource: { mode: 'dataset', datasetId: dsId, datasetName: ds.name },
                    });
                  }
                }}
                onImportDataset={() => {
                  void geckoqlApi.invoke('studio:import-dataset', {}).then((imported) => {
                    if (!imported) return;
                    setDatasets((prev) => [imported, ...prev]);
                    setActiveDatasetId(imported.id);
                    if (selectedWidget?.spec) {
                      updateSelectedSpec({
                        ...selectedWidget.spec,
                        dataSource: { mode: 'dataset', datasetId: imported.id, datasetName: imported.name },
                      });
                    }
                  });
                }}
              />
              <div
                onMouseDown={(e) => {
                  const sx = e.clientX;
                  const sw = leftWidth;
                  const mv = (ev: MouseEvent) => setLeftWidth(Math.max(190, Math.min(380, sw + ev.clientX - sx)));
                  const up = () => {
                    window.removeEventListener('mousemove', mv);
                    window.removeEventListener('mouseup', up);
                  };
                  window.addEventListener('mousemove', mv);
                  window.addEventListener('mouseup', up);
                }}
                className="absolute right-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-[#107E57]/40"
              />
            </div>
          )}

          {/* Center + Bottom Column */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            {/* Page Tabs + Canvas Controls Strip */}
            {!presentationMode && (
              <div className="px-3 py-1.5 border-b border-[#EFECE6] dark:border-[#22221F] bg-[#FAF9F6] dark:bg-[#111110] flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
                <div className="flex items-center gap-1 overflow-x-auto">
                  {project.pages.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setProject((prev) => ({ ...prev, activePageId: p.id }))}
                      className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                        p.id === activePage.id
                          ? 'bg-white dark:bg-[#1C1C1A] border border-[#E5E4DF] dark:border-[#2E2E2A]'
                          : 'text-[#6E6D68] hover:text-[#141413]'
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const nid = `page_${Date.now()}`;
                      commitProject((prev) => ({
                        ...prev,
                        activePageId: nid,
                        pages: [
                          ...prev.pages,
                          { ...activePage, id: nid, name: `Page ${prev.pages.length + 1}`, widgets: [] },
                        ],
                      }));
                    }}
                    className="px-1.5 py-1 text-[#107E57] hover:bg-[#EFECE6] rounded cursor-pointer"
                    title="Add Dashboard Page"
                  >
                    + Page
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {crossFilter && (
                    <button
                      type="button"
                      onClick={() => setCrossFilter(null)}
                      className="px-2 py-0.5 rounded bg-[#107E57]/10 text-[#107E57] font-medium cursor-pointer"
                    >
                      Filter: {crossFilter.field} = {[...crossFilter.values].join(', ')} ×
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      commitProject((prev) => ({
                        ...prev,
                        pages: prev.pages.map((p) =>
                          p.id === activePage.id ? { ...p, layoutMode: p.layoutMode === 'grid' ? 'freeform' : 'grid' } : p
                        ),
                      }))
                    }
                    className="px-2 py-0.5 rounded border border-[#E5E4DF] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Grid3X3 className="w-3 h-3" /> {activePage.layoutMode}
                  </button>
                  <button type="button" onClick={() => setCanvasZoom((z) => Math.max(0.5, z - 0.1))} className="p-1 rounded border border-[#E5E4DF] cursor-pointer">
                    <ZoomOut className="w-3 h-3" />
                  </button>
                  <span className="font-mono w-9 text-center">{Math.round(canvasZoom * 100)}%</span>
                  <button type="button" onClick={() => setCanvasZoom((z) => Math.min(1.5, z + 0.1))} className="p-1 rounded border border-[#E5E4DF] cursor-pointer">
                    <ZoomIn className="w-3 h-3" />
                  </button>

                  {savedDashboards.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const hit = savedDashboards.find((d) => d.id === e.target.value);
                        if (hit) setProject(hit.project);
                      }}
                      className="px-1.5 py-0.5 rounded border border-[#E5E4DF] bg-white text-[10.5px]"
                    >
                      <option value="">Open Dashboard...</option>
                      {savedDashboards.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const bm = {
                        id: `bm_${Date.now()}`,
                        name: `View ${project.bookmarks.length + 1}`,
                        pageId: activePage.id,
                        activeFilters: crossFilter ? { [crossFilter.field]: [...crossFilter.values] } : {},
                        parameters: {},
                        createdAt: Date.now(),
                      };
                      commitProject((prev) => ({ ...prev, bookmarks: [...prev.bookmarks, bm] }));
                    }}
                    className="px-2 py-0.5 rounded border border-[#E5E4DF] inline-flex items-center gap-1 cursor-pointer"
                    title="Bookmark current page & cross-filters"
                  >
                    <Bookmark className="w-3 h-3 text-[#107E57]" /> Bookmark ({project.bookmarks.length})
                  </button>
                  {project.bookmarks.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const bm = project.bookmarks.find((b) => b.id === e.target.value);
                        if (!bm) return;
                        setProject((prev) => ({ ...prev, activePageId: bm.pageId }));
                        const firstKey = Object.keys(bm.activeFilters)[0];
                        if (firstKey) {
                          setCrossFilter({
                            field: firstKey,
                            values: new Set(bm.activeFilters[firstKey].map(String)),
                            sourceWidgetId: 'bookmark',
                          });
                        } else {
                          setCrossFilter(null);
                        }
                      }}
                      className="px-1.5 py-0.5 rounded border border-[#E5E4DF] bg-white text-[10.5px]"
                    >
                      <option value="">Apply Bookmark...</option>
                      {project.bookmarks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {versions.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const v = versions.find((x) => x.id === e.target.value);
                        if (v) setProject(v.project);
                      }}
                      className="px-1.5 py-0.5 rounded border border-[#E5E4DF] bg-white text-[10.5px]"
                    >
                      <option value="">Versions ({versions.length})</option>
                      {versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            )}

            {/* Infinite Interactive Visualization Canvas */}
            <div
              ref={canvasRef}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const tableName = e.dataTransfer.getData('application/x-geckoql-table');
                if (tableName) {
                  addTableChart(tableName);
                  return;
                }
                const raw = e.dataTransfer.getData('application/x-geckoql-field');
                if (!raw) return;
                handleQuickBindField(JSON.parse(raw) as DragFieldPayload);
              }}
              className="flex-1 overflow-auto relative p-4"
              style={{
                backgroundColor: isDark ? '#0C0C0B' : activeTheme.background,
                backgroundImage:
                  activePage.snapToGrid && !presentationMode
                    ? `radial-gradient(${isDark ? '#262623' : '#DCDAD3'} 1px, transparent 1px)`
                    : undefined,
                backgroundSize: `${activePage.gridSize * canvasZoom}px ${activePage.gridSize * canvasZoom}px`,
              }}
            >
              {/* Follow-up suggestions bar after AI generation */}
              {followUps.length > 0 && !presentationMode && (
                <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-[#6E6D68] flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-[#107E57]" /> Gecko Follow-ups:
                  </span>
                  {followUps.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => void handleAiAnalyze(f)}
                      className="px-2.5 py-0.5 rounded-full border border-[#E5E4DF] bg-white hover:border-[#107E57] cursor-pointer"
                    >
                      {f}
                    </button>
                  ))}
                </div>
              )}

              <div
                className={activePage.layoutMode === 'grid' ? 'grid grid-cols-1 md:grid-cols-2 gap-4' : 'relative'}
                style={activePage.layoutMode === 'freeform' ? {
                  transform: `scale(${canvasZoom})`, transformOrigin: 'top left',
                  minWidth: Math.max(640, ...activePage.widgets.map((w) => w.x + w.w + 48)),
                  minHeight: Math.max(760, ...activePage.widgets.map((w) => w.y + w.h + 48)),
                } : undefined}
              >
                {snapGuide.x !== undefined && (
                  <div style={{ left: snapGuide.x }} className="absolute top-0 bottom-0 w-px bg-[#107E57] z-30 pointer-events-none" />
                )}
                {snapGuide.y !== undefined && (
                  <div style={{ top: snapGuide.y }} className="absolute left-0 right-0 h-px bg-[#107E57] z-30 pointer-events-none" />
                )}

                {activePage.widgets
                  .filter((w) => !w.hidden)
                  .sort((a, b) => a.zIndex - b.zIndex)
                  .map((w) => {
                    const isSelected = selectedWidgetIds.includes(w.id);
                    const wData = getWidgetData(w);
                    const stylePos: React.CSSProperties =
                      activePage.layoutMode === 'freeform'
                        ? { position: 'absolute', left: w.x, top: w.y, width: w.w, height: w.h, zIndex: w.zIndex }
                        : { minHeight: Math.max(260, w.h) };

                    return (
                      <div
                        key={w.id}
                        style={stylePos}
                        onClick={(e) => {
                          if (e.shiftKey) {
                            setSelectedWidgetIds((ids) => (ids.includes(w.id) ? ids : [...ids, w.id]));
                          } else {
                            setSelectedWidgetIds([w.id]);
                          }
                        }}
                        className={`rounded-xl border flex flex-col bg-white dark:bg-[#141413] overflow-hidden transition-shadow ${
                          isSelected && !presentationMode
                            ? 'border-[#107E57] ring-1 ring-[#107E57] shadow-sm'
                            : 'border-[#E5E4DF] dark:border-[#262623]'
                        }`}
                      >
                        {/* Widget Header / Drag Handle */}
                        <div
                          onMouseDown={(e) => handleCanvasDragMove(w.id, e, 'move')}
                          className="px-3 py-2 border-b border-[#F1F0EC] dark:border-[#20201D] flex items-center justify-between gap-2 cursor-move shrink-0 select-none"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">
                              {w.spec?.title || w.widgetConfig?.textContent || 'Widget'}
                            </div>
                            {w.spec && (
                              <div className="text-[10px] font-mono text-[#8C8B84] truncate">
                                {getChartDefinition(w.spec.chartType).name} · {wData.rows.length} rows
                              </div>
                            )}
                          </div>

                          {!presentationMode && (
                            <div className="flex items-center gap-1">
                              {w.spec?.dataSource.sql && activeConfig && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void executeWidgetSql(w.id);
                                  }}
                                  className="p-1 rounded hover:bg-[#F1F0EC] text-[#107E57] cursor-pointer"
                                  title="Refresh query"
                                >
                                  <Play className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  commitProject((prev) => ({
                                    ...prev,
                                    pages: prev.pages.map((p) =>
                                      p.id === activePage.id
                                        ? {
                                            ...p,
                                            widgets: p.widgets.map((item) =>
                                              item.id === w.id ? { ...item, zIndex: item.zIndex + 1 } : item
                                            ),
                                          }
                                        : p
                                    ),
                                  }));
                                }}
                                className="p-1 rounded hover:bg-[#F1F0EC] text-[#6E6D68] cursor-pointer"
                                title="Bring layer forward"
                              >
                                <Layers className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const dup: CanvasWidgetItem = {
                                    ...structuredClone(w),
                                    id: `w_${Date.now()}`,
                                    x: w.x + 24,
                                    y: w.y + 24,
                                  };
                                  commitProject((prev) => ({
                                    ...prev,
                                    pages: prev.pages.map((p) =>
                                      p.id === activePage.id ? { ...p, widgets: [...p.widgets, dup] } : p
                                    ),
                                  }));
                                }}
                                className="p-1 rounded hover:bg-[#F1F0EC] text-[#6E6D68] cursor-pointer"
                                title="Duplicate widget"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                              {activePage.widgets.length > 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    commitProject((prev) => ({
                                      ...prev,
                                      pages: prev.pages.map((p) =>
                                        p.id === activePage.id
                                          ? { ...p, widgets: p.widgets.filter((item) => item.id !== w.id) }
                                          : p
                                      ),
                                    }));
                                  }}
                                  className="p-1 rounded hover:bg-red-50 text-[#8C8B84] hover:text-red-600 cursor-pointer"
                                  title="Delete widget"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Widget Body */}
                        <div className="flex-1 min-h-0 p-2">
                          {w.kind === 'text' ? (
                            <textarea
                              value={w.widgetConfig?.textContent || ''}
                              onChange={(e) => {
                                const txt = e.target.value;
                                commitProject((prev) => ({
                                  ...prev,
                                  pages: prev.pages.map((p) =>
                                    p.id === activePage.id
                                      ? {
                                          ...p,
                                          widgets: p.widgets.map((item) =>
                                            item.id === w.id
                                              ? { ...item, widgetConfig: { ...item.widgetConfig, textContent: txt } }
                                              : item
                                          ),
                                        }
                                      : p
                                  ),
                                }));
                              }}
                              className="w-full h-full resize-none bg-transparent outline-none text-sm p-2"
                            />
                          ) : w.spec && wData.rows.length === 0 ? (
                            <div className="h-full flex flex-col items-center justify-center gap-2 text-center px-6">
                              <BarChart3 className="w-7 h-7 text-[#107E57]" />
                              <div className="text-sm font-medium">Choose data for this chart</div>
                              <p className="text-xs text-[#6E6D68] max-w-xs">Drag a table here or click its + button in Data Explorer. GeckoQL will suggest a category and a numeric measure.</p>
                            </div>
                          ) : w.spec ? (
                            <UnifiedVisualizationRenderer
                              ref={(inst) => {
                                rendererRefs.current[w.id] = inst;
                              }}
                              spec={w.spec}
                              rows={wData.rows}
                              columns={wData.columns}
                              isDark={isDark}
                              crossFilterSelection={crossFilter}
                              onSelectCategory={(field, val) => {
                                if (!w.spec?.interactions.crossFilter) return;
                                setCrossFilter((curr) =>
                                  curr && curr.field === field && curr.values.has(val)
                                    ? null
                                    : { field, values: new Set([val]), sourceWidgetId: w.id }
                                );
                              }}
                            />
                          ) : null}
                        </div>

                        {activePage.layoutMode === 'freeform' && !presentationMode && (
                          <div
                            onMouseDown={(e) => handleCanvasDragMove(w.id, e, 'resize')}
                            className="w-3.5 h-3.5 self-end cursor-nwse-resize bg-gradient-to-tl from-[#107E57]/40 to-transparent"
                            title="Drag to resize"
                          />
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* Bottom Panel — Data Preview, SQL & Execution Plan, Prep, Calculated Fields, Insights */}
            {showBottomDrawer && !presentationMode && (
              <div style={{ height: bottomHeight }} className="shrink-0 relative">
                <div
                  onMouseDown={(e) => {
                    const sy = e.clientY;
                    const sh = bottomHeight;
                    const mv = (ev: MouseEvent) => setBottomHeight(Math.max(140, Math.min(440, sh - (ev.clientY - sy))));
                    const up = () => {
                      window.removeEventListener('mousemove', mv);
                      window.removeEventListener('mouseup', up);
                    };
                    window.addEventListener('mousemove', mv);
                    window.addEventListener('mouseup', up);
                  }}
                  className="absolute left-0 right-0 top-0 h-1 cursor-row-resize hover:bg-[#107E57]/40 z-20"
                />
                <StudioBottomDrawer
                  spec={selectedWidget?.spec || null}
                  sql={selectedWidget?.spec?.dataSource.sql || ''}
                  engine={activeConfig?.engine}
                  result={selectedWidget ? widgetResults[selectedWidget.id] || null : null}
                  explainPlan={explainPlan}
                  rows={selectedData.rows}
                  columns={selectedData.columns}
                  calculatedFields={calculatedFields}
                  aiExplanation={aiExplanation}
                  onChangeSql={(nextSql) => {
                    if (!selectedWidget?.spec) return;
                    updateSelectedSpec({
                      ...selectedWidget.spec,
                      dataSource: { ...selectedWidget.spec.dataSource, mode: 'direct_sql', tableName: undefined, sql: nextSql },
                    });
                  }}
                  onExecuteSql={(overrideSql) => {
                    if (selectedWidget) void executeWidgetSql(selectedWidget.id, overrideSql);
                  }}
                  onFetchExplain={() => {
                    const sqlStr = selectedWidget?.spec?.dataSource.sql;
                    if (activeConfig && sqlStr) {
                      void geckoqlApi.invoke('db:explain', { config: activeConfig, query: sqlStr }).then(setExplainPlan);
                    }
                  }}
                  onUpdatePrepSteps={(steps: VisualTransformStep[]) => {
                    if (!selectedWidget?.spec) return;
                    updateSelectedSpec({ ...selectedWidget.spec, transforms: steps });
                  }}
                  onSaveCalculatedField={(field) => {
                    const updated = [...calculatedFields.filter((f) => f.id !== field.id), field];
                    setCalculatedFields(updated);
                    void geckoqlApi.invoke('studio:save-semantic', {
                      id: 'default_semantic',
                      connectionId: activeConfig?.id,
                      name: 'Default Analytical Model',
                      calculatedFields: updated,
                      relationships: [],
                      hierarchies: [],
                      fiscalYearStartMonth: 1,
                      parameters: {},
                    });
                  }}
                  onDeleteCalculatedField={(id) => {
                    const updated = calculatedFields.filter((f) => f.id !== id);
                    setCalculatedFields(updated);
                  }}
                  onRequestAiExplain={() => void handleAiAnalyze('Explain key patterns, anomalies, and outliers in this chart.')}
                />
              </div>
            )}
          </div>

          {/* Right Panel — Intelligent Visual Inspector */}
          {showRightPanel && !presentationMode && (
            <div style={{ width: rightWidth }} className="shrink-0 border-l border-[#E5E4DF] dark:border-[#252522] relative">
              <div
                onMouseDown={(e) => {
                  const sx = e.clientX;
                  const sw = rightWidth;
                  const mv = (ev: MouseEvent) => setRightWidth(Math.max(250, Math.min(440, sw - (ev.clientX - sx))));
                  const up = () => {
                    window.removeEventListener('mousemove', mv);
                    window.removeEventListener('mouseup', up);
                  };
                  window.addEventListener('mousemove', mv);
                  window.addEventListener('mouseup', up);
                }}
                className="absolute left-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-[#107E57]/40 z-20"
              />
              <StudioInspector
                spec={selectedWidget?.spec || null}
                availableColumns={selectedData.columns}
                onChangeSpec={updateSelectedSpec}
                onOpenGallery={() => setShowGallery(true)}
                onSaveBrandTheme={() => {
                  void geckoqlApi.invoke('studio:save-asset', {
                    id: `theme_${Date.now()}`,
                    kind: 'theme',
                    name: `${activeTheme.name} Custom`,
                    payload: activeTheme,
                  });
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* 120-Chart Gallery Modal */}
      <ChartGalleryModal
        open={showGallery}
        currentChartType={selectedWidget?.spec?.chartType || 'bar_vertical'}
        encodings={selectedWidget?.spec?.encodings || {}}
        fieldTypes={fieldTypes}
        favorites={favCharts}
        recent={recentCharts}
        onToggleFavorite={(id) =>
          setFavCharts((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id]))
        }
        onSelect={(chart) => {
          setRecentCharts((r) => [chart.id, ...r.filter((x) => x !== chart.id)].slice(0, 10));
          if (selectedWidget?.spec) {
            updateSelectedSpec({ ...selectedWidget.spec, chartType: chart.id, marks: [chart.defaultMark] });
          } else {
            handleAddWidget('chart', chart.id, chart.name);
          }
        }}
        onClose={() => setShowGallery(false)}
      />

      {/* Legacy saved charts quick bar if present */}
      {charts.length > 0 && mode === 'analytics' && !presentationMode && (
        <div className="px-4 py-1 border-t border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] flex items-center gap-2 overflow-x-auto text-[10.5px] shrink-0">
          <History className="w-3 h-3 text-[#6E6D68] shrink-0" />
          <span className="text-[#6E6D68] shrink-0">Saved Views ({charts.length}):</span>
          {charts.slice(0, 8).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                if (!selectedWidget?.spec) return;
                updateSelectedSpec({
                  ...selectedWidget.spec,
                  title: c.title,
                  dataSource: { mode: 'direct_sql', connectionId: c.connectionId, sql: c.sql },
                });
                if (activeConfig) void executeWidgetSql(selectedWidget.id, c.sql);
              }}
              className="px-2 py-0.5 rounded border border-[#E5E4DF] bg-white hover:border-[#107E57] whitespace-nowrap cursor-pointer"
            >
              {c.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

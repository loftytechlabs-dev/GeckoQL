import React, { useCallback, useMemo, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  FileText,
  Play,
  Plus,
  Save,
  ShieldAlert,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  DataPipelineDefinition,
  PipelineNodeConfig,
  PipelineNodeType,
  PipelineRunResult,
} from '@geckoql/shared';
import { geckoqlApi } from '../api/client';
import { useGeckoqlStore } from '../stores/useGeckoqlStore';

const NODE_CATALOG: Array<{ type: PipelineNodeType; label: string; group: 'Source' | 'Transform' | 'Destination' }> = [
  { type: 'db_source', label: 'Database Source', group: 'Source' },
  { type: 'csv_source', label: 'CSV Source', group: 'Source' },
  { type: 'excel_source', label: 'Excel Source', group: 'Source' },
  { type: 'json_source', label: 'JSON Source', group: 'Source' },
  { type: 'sql_transform', label: 'SQL Transform', group: 'Transform' },
  { type: 'filter', label: 'Filter Rows', group: 'Transform' },
  { type: 'join', label: 'Join Datasets', group: 'Transform' },
  { type: 'aggregate', label: 'Aggregate', group: 'Transform' },
  { type: 'validate', label: 'Data Validation', group: 'Transform' },
  { type: 'db_destination', label: 'Database Destination', group: 'Destination' },
  { type: 'file_export', label: 'File Export', group: 'Destination' },
];

export const DataPipelinesWorkspace: React.FC = () => {
  const { pipelines, savedProfiles, activeConfig } = useGeckoqlStore();

  const [pipelineId, setPipelineId] = useState<string>(() => `pipe_${Date.now()}`);
  const [pipelineName, setPipelineName] = useState('Untitled Pipeline');
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [nodeConfigs, setNodeConfigs] = useState<Record<string, PipelineNodeConfig>>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<PipelineRunResult | null>(null);
  const [running, setRunning] = useState(false);

  const loadExample = () => {
    const sample: DataPipelineDefinition = {
      id: `sample_${Date.now()}`,
      name: 'Example: active sales by team',
      createdAt: Date.now(), updatedAt: Date.now(),
      nodes: [
        { id: 'sample_source', type: 'csv_source', label: 'Sample sales', position: { x: 40, y: 100 }, config: { inlineCsv: 'team,amount,active\nEngineering,100,true\nEngineering,250,true\nSales,90,false\nSales,300,true' } },
        { id: 'sample_filter', type: 'filter', label: 'Active only', position: { x: 280, y: 100 }, config: { column: 'active', operator: 'equals', value: 'true' } },
        { id: 'sample_total', type: 'aggregate', label: 'Total by team', position: { x: 520, y: 100 }, config: { groupBy: 'team', metricColumn: 'amount', aggregation: 'sum' } },
      ],
      edges: [
        { id: 'sample_e1', source: 'sample_source', target: 'sample_filter' },
        { id: 'sample_e2', source: 'sample_filter', target: 'sample_total' },
      ],
    };
    handleLoadPipeline(sample);
  };

  const selectedConfig = selectedNodeId ? nodeConfigs[selectedNodeId] : null;

  const onConnect = useCallback(
    (connection: Connection) => setEdges((eds) => addEdge(connection, eds)),
    [setEdges]
  );

  const addNode = (type: PipelineNodeType, label: string) => {
    const id = `node_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const count = nodes.length;
    const pos = { x: 80 + (count % 4) * 230, y: 70 + Math.floor(count / 4) * 140 };
    const defaultCfg: Record<string, unknown> =
      type === 'db_source' && activeConfig?.id
        ? { connectionId: activeConfig.id, sql: 'SELECT 1 AS id;' }
        : type === 'sql_transform'
        ? { sql: 'SELECT * FROM input' }
        : type === 'filter'
        ? { column: '', operator: 'equals', value: '' }
        : type === 'aggregate'
        ? { groupBy: '', metricColumn: '', aggregation: 'count' }
        : type === 'file_export'
        ? { format: 'csv', filePath: '' }
        : {};

    const cfg: PipelineNodeConfig = { id, type, label, position: pos, config: defaultCfg };
    setNodeConfigs((prev) => ({ ...prev, [id]: cfg }));
    setNodes((prev) => [
      ...prev,
      {
        id,
        position: pos,
        data: { label: `${label}` },
        style: {
          border: '1px solid #D9D8D2',
          borderRadius: 8,
          padding: '8px 12px',
          fontSize: 12,
          fontWeight: 500,
          background: '#FFFFFF',
          color: '#141413',
        },
      },
    ]);
    setSelectedNodeId(id);
  };

  const buildDefinition = (): DataPipelineDefinition => ({
    id: pipelineId,
    name: pipelineName,
    nodes: nodes.map((n) => ({
      ...(nodeConfigs[n.id] || { id: n.id, type: 'filter', label: String(n.data.label), config: {} }),
      position: n.position,
    })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? undefined,
      targetHandle: e.targetHandle ?? undefined,
    })),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  const handleSavePipeline = async () => {
    await geckoqlApi.invoke('pipelines:save', buildDefinition());
    await useGeckoqlStore.getState().bootstrap();
  };

  const handleLoadPipeline = (p: DataPipelineDefinition) => {
    setPipelineId(p.id);
    setPipelineName(p.name);
    const cfgs: Record<string, PipelineNodeConfig> = {};
    const rfNodes: Node[] = p.nodes.map((n) => {
      cfgs[n.id] = n;
      return {
        id: n.id,
        position: n.position,
        data: { label: n.label },
        style: {
          border: '1px solid #D9D8D2',
          borderRadius: 8,
          padding: '8px 12px',
          fontSize: 12,
          fontWeight: 500,
          background: '#FFFFFF',
          color: '#141413',
        },
      };
    });
    setNodeConfigs(cfgs);
    setNodes(rfNodes);
    setEdges(p.edges.map((e) => ({ id: e.id, source: e.source, target: e.target })));
    setRunResult(null);
  };

  const handleRun = async (dryRun: boolean, approvedDestructive = false) => {
    setRunning(true);
    try {
      const res = await geckoqlApi.invoke('pipelines:run', {
        pipeline: buildDefinition(),
        dryRun,
        approvedDestructive,
      });
      setRunResult(res);
    } finally {
      setRunning(false);
    }
  };

  const updateSelectedField = (key: string, val: unknown) => {
    if (!selectedNodeId) return;
    setNodeConfigs((prev) => {
      const cur = prev[selectedNodeId];
      if (!cur) return prev;
      return {
        ...prev,
        [selectedNodeId]: { ...cur, config: { ...cur.config, [key]: val } },
      };
    });
  };

  const pickFileForNode = async (key: string, extensions: string[]) => {
    const filePath = await geckoqlApi.invoke('app:select-file', {
      title: 'Select File',
      filters: [{ name: 'Data File', extensions }],
    });
    if (filePath) updateSelectedField(key, filePath);
  };

  const renderedNodes = useMemo(
    () =>
      nodes.map((n) => {
        const log = runResult?.nodeLogs.find((l) => l.nodeId === n.id);
        return {
          ...n,
          style: {
            ...n.style,
            borderColor:
              log?.status === 'failed'
                ? '#DC2626'
                : log?.status === 'completed'
                ? '#107E57'
                : n.id === selectedNodeId
                ? '#141413'
                : '#D9D8D2',
          },
        };
      }),
    [nodes, runResult, selectedNodeId]
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#F7F6F3] dark:bg-[#0C0C0B]">
      {/* Toolbar */}
      <header className="px-5 py-2.5 border-b border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3">
          <h1 className="text-sm font-semibold">Data Pipelines</h1>
          <input
            value={pipelineName}
            onChange={(e) => setPipelineName(e.target.value)}
            className="px-2.5 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#181816] text-xs font-medium outline-none"
          />
          {pipelines.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                const found = pipelines.find((p) => p.id === e.target.value);
                if (found) handleLoadPipeline(found);
              }}
              className="px-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-xs bg-white dark:bg-[#141413]"
            >
              <option value="">Load saved pipeline...</option>
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button type="button" onClick={loadExample} className="px-2.5 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-xs font-medium cursor-pointer">Load example</button>
          <button
            type="button"
            onClick={() => void handleSavePipeline()}
            className="px-2.5 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-xs inline-flex items-center gap-1 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
          <button
            type="button"
            disabled={running || nodes.length === 0}
            onClick={() => void handleRun(true)}
            className="px-3 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            Dry Run
          </button>
          {running && runResult ? (
            <button
              type="button"
              onClick={() => void geckoqlApi.invoke('pipelines:cancel', { runId: runResult.runId })}
              className="px-3 py-1 rounded-md bg-red-600 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Square className="w-3 h-3" />
              <span>Cancel</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={running || nodes.length === 0}
              onClick={() => void handleRun(false)}
              className="px-3 py-1 rounded-md bg-[#107E57] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Play className="w-3 h-3" />
              <span>Execute Pipeline</span>
            </button>
          )}
        </div>
      </header>

      <div className="px-5 py-2 border-b border-[#E5E4DF] dark:border-[#252522] bg-[#EFF7EF] dark:bg-[#16231A] text-[11px] text-[#365744] dark:text-[#B7D8BE]">
        A pipeline moves rows from a source through connected steps. Load the example, select <strong>Dry Run</strong>, then inspect each step below. Dry Run skips exports and database writes.
      </div>

      <div className="flex-1 flex min-h-0">
        {/* Node Palette */}
        <aside className="w-52 shrink-0 border-r border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] p-3 overflow-y-auto space-y-3">
          {(['Source', 'Transform', 'Destination'] as const).map((grp) => (
            <div key={grp} className="space-y-1">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6E6D68]">
                {grp}s
              </div>
              {NODE_CATALOG.filter((n) => n.group === grp).map((item) => (
                <button
                  key={item.type}
                  type="button"
                  onClick={() => addNode(item.type, item.label)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] hover:border-[#107E57] text-left text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3 h-3 text-[#107E57]" />
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          ))}
        </aside>

        {/* Canvas + Execution Log */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 min-h-0">
            <ReactFlow
              nodes={renderedNodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={(_e, node) => setSelectedNodeId(node.id)}
              fitView
            >
              <Background gap={18} size={1} />
              <Controls />
            </ReactFlow>
          </div>

          {runResult?.status === 'awaiting_approval' && (
            <div className="px-4 py-2.5 border-t border-amber-500/40 bg-amber-500/10 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-600" />
                <span>{runResult.approvalReason}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleRun(false, true)}
                className="px-3 py-1 rounded bg-red-600 text-white font-medium cursor-pointer"
              >
                Approve Write &amp; Execute
              </button>
            </div>
          )}

          {runResult && (
            <div className="h-44 border-t border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#141413] overflow-y-auto p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between font-semibold">
                <span>
                  Pipeline Run ({runResult.dryRun ? 'Dry Run' : 'Live'}):{' '}
                  <span className={runResult.status === 'completed' ? 'text-[#107E57]' : 'text-red-600'}>
                    {runResult.status.toUpperCase()}
                  </span>
                </span>
                <span className="font-mono text-[#6E6D68]">{runResult.totalDurationMs} ms</span>
              </div>
              {runResult.nodeLogs.map((l) => (
                <details
                  key={l.nodeId}
                  className="px-2.5 py-1.5 rounded border border-[#EFECE6] dark:border-[#22221F] font-mono text-[11px]"
                >
                  <summary className="cursor-pointer flex items-center justify-between gap-2">
                    <span>{l.label} [{l.status}]</span>
                    <span className="text-[#6E6D68]">{l.error ? l.error : `in: ${l.inputRows} → out: ${l.outputRows} (${l.durationMs}ms)`}</span>
                  </summary>
                  {l.previewRows && l.previewRows.length > 0 && (
                    <pre className="mt-2 overflow-x-auto rounded bg-[#F7F6F3] dark:bg-[#101310] p-2 text-[10px]">{JSON.stringify(l.previewRows.slice(0, 5), null, 2)}</pre>
                  )}
                </details>
              ))}
            </div>
          )}
        </div>

        {/* Right Node Inspector */}
        <aside className="w-72 shrink-0 border-l border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#111110] p-4 overflow-y-auto text-xs space-y-3">
          {!selectedConfig ? (
            <div className="text-[#8C8B84]">
              Click a node on the canvas to configure its data source, transformation, or destination. Drag handles between nodes to connect them.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="font-semibold">{selectedConfig.label}</span>
                <button
                  type="button"
                  onClick={() => {
                    setNodes((prev) => prev.filter((n) => n.id !== selectedConfig.id));
                    setEdges((prev) =>
                      prev.filter((e) => e.source !== selectedConfig.id && e.target !== selectedConfig.id)
                    );
                    setSelectedNodeId(null);
                  }}
                  className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Remove</span>
                </button>
              </div>

              {(selectedConfig.type === 'db_source' || selectedConfig.type === 'db_destination') && (
                <div>
                  <label className="block text-[#6E6D68] mb-1">Database Profile</label>
                  <select
                    value={String(selectedConfig.config.connectionId || '')}
                    onChange={(e) => updateSelectedField('connectionId', e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413]"
                  >
                    <option value="">Select saved connection...</option>
                    {savedProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.engine})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(selectedConfig.type === 'db_source' || selectedConfig.type === 'sql_transform') && (
                <div>
                  <label className="block text-[#6E6D68] mb-1">
                    {selectedConfig.type === 'sql_transform' ? 'SQL (table is named `input`)' : 'Source SQL'}
                  </label>
                  <textarea
                    rows={4}
                    value={String(selectedConfig.config.sql || '')}
                    onChange={(e) => updateSelectedField('sql', e.target.value)}
                    className="w-full p-2 rounded border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] font-mono text-[11px]"
                  />
                </div>
              )}

              {(selectedConfig.type === 'csv_source' ||
                selectedConfig.type === 'excel_source' ||
                selectedConfig.type === 'json_source') && (
                <div className="space-y-1.5">
                  <label className="block text-[#6E6D68]">Input File Path</label>
                  <div className="flex gap-1.5">
                    <input
                      value={String(selectedConfig.config.filePath || '')}
                      onChange={(e) => updateSelectedField('filePath', e.target.value)}
                      className="flex-1 px-2 py-1 rounded border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void pickFileForNode(
                          'filePath',
                          selectedConfig.type === 'csv_source'
                            ? ['csv']
                            : selectedConfig.type === 'excel_source'
                            ? ['xlsx', 'xls']
                            : ['json']
                        )
                      }
                      className="px-2 py-1 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413] cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {selectedConfig.type === 'filter' && (
                <div className="space-y-2">
                  <input
                    value={String(selectedConfig.config.column || '')}
                    onChange={(e) => updateSelectedField('column', e.target.value)}
                    placeholder="Column name"
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  />
                  <select
                    value={String(selectedConfig.config.operator || 'equals')}
                    onChange={(e) => updateSelectedField('operator', e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  >
                    <option value="equals">equals</option>
                    <option value="not_equals">not_equals</option>
                    <option value="contains">contains</option>
                    <option value="gt">greater than</option>
                    <option value="lt">less than</option>
                    <option value="is_not_null">is not null</option>
                  </select>
                  <input
                    value={String(selectedConfig.config.value || '')}
                    onChange={(e) => updateSelectedField('value', e.target.value)}
                    placeholder="Value"
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  />
                </div>
              )}

              {selectedConfig.type === 'join' && (
                <div className="space-y-2">
                  <input
                    value={String(selectedConfig.config.leftKey || '')}
                    onChange={(e) => updateSelectedField('leftKey', e.target.value)}
                    placeholder="Left join column"
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  />
                  <input
                    value={String(selectedConfig.config.rightKey || '')}
                    onChange={(e) => updateSelectedField('rightKey', e.target.value)}
                    placeholder="Right join column"
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  />
                </div>
              )}

              {selectedConfig.type === 'aggregate' && (
                <div className="space-y-2">
                  <input
                    value={String(selectedConfig.config.groupBy || '')}
                    onChange={(e) => updateSelectedField('groupBy', e.target.value)}
                    placeholder="Group by column"
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  />
                  <input
                    value={String(selectedConfig.config.metricColumn || '')}
                    onChange={(e) => updateSelectedField('metricColumn', e.target.value)}
                    placeholder="Metric column"
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  />
                  <select
                    value={String(selectedConfig.config.aggregation || 'count')}
                    onChange={(e) => updateSelectedField('aggregation', e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  >
                    <option value="count">COUNT</option>
                    <option value="sum">SUM</option>
                    <option value="avg">AVG</option>
                    <option value="min">MIN</option>
                    <option value="max">MAX</option>
                  </select>
                </div>
              )}

              {selectedConfig.type === 'validate' && (
                <div className="space-y-2">
                  <input
                    value={String(selectedConfig.config.requiredColumns || '')}
                    onChange={(e) => updateSelectedField('requiredColumns', e.target.value)}
                    placeholder="Required columns (comma separated)"
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  />
                </div>
              )}

              {selectedConfig.type === 'db_destination' && (
                <div className="space-y-2">
                  <input
                    value={String(selectedConfig.config.tableName || '')}
                    onChange={(e) => updateSelectedField('tableName', e.target.value)}
                    placeholder="Target table name"
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  />
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedConfig.config.truncateBeforeLoad)}
                      onChange={(e) => updateSelectedField('truncateBeforeLoad', e.target.checked)}
                    />
                    <span>Clear destination table before insert</span>
                  </label>
                </div>
              )}

              {selectedConfig.type === 'file_export' && (
                <div className="space-y-2">
                  <select
                    value={String(selectedConfig.config.format || 'csv')}
                    onChange={(e) => updateSelectedField('format', e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413]"
                  >
                    <option value="csv">CSV</option>
                    <option value="json">JSON</option>
                    <option value="xlsx">Excel (.xlsx)</option>
                  </select>
                  <input
                    value={String(selectedConfig.config.filePath || '')}
                    onChange={(e) => updateSelectedField('filePath', e.target.value)}
                    placeholder="/path/to/export.csv"
                    className="w-full px-2.5 py-1.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#141413] font-mono text-[11px]"
                  />
                </div>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  );
};

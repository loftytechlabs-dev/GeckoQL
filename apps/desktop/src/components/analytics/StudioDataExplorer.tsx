import React, { useMemo, useState } from 'react';
import {
  Calculator,
  ChevronDown,
  ChevronRight,
  Database,
  FileSpreadsheet,
  GripVertical,
  Hash,
  Plus,
  Search,
  Table2,
  Type,
  Upload,
} from 'lucide-react';
import type { SchemaSnapshot } from '@geckoql/shared';
import {
  computeDescriptiveStats,
  type CalculatedFieldDef,
  type FieldDataType,
  type FieldRole,
} from '@geckoql/analytics-studio';

export interface ImportedDatasetSummary {
  id: string;
  name: string;
  sourceType: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
}

export interface DragFieldPayload {
  field: string;
  role: FieldRole;
  dataType: FieldDataType;
  tableName?: string;
  datasetId?: string;
}

interface StudioDataExplorerProps {
  schema: SchemaSnapshot | null;
  connectionLabel?: string;
  datasets: ImportedDatasetSummary[];
  activeRows: Array<Record<string, unknown>>;
  activeColumns: string[];
  calculatedFields: CalculatedFieldDef[];
  onDragFieldStart: (payload: DragFieldPayload) => void;
  onQuickBindField: (payload: DragFieldPayload) => void;
  onSelectTable: (tableName: string) => void;
  onCreateChartFromTable: (tableName: string) => void;
  onSelectDataset: (datasetId: string) => void;
  onImportDataset: () => void;
}

export function inferColumnTypeAndRole(
  colName: string,
  sqlType?: string,
  sampleRows: Array<Record<string, unknown>> = []
): { dataType: FieldDataType; role: FieldRole } {
  const t = (sqlType || '').toLowerCase();
  if (/country|city|state|region|latitude|longitude|\blat\b|\blon\b/.test(colName.toLowerCase())) {
    return { dataType: 'geo', role: 'dimension' };
  }
  if (/date|time|created|updated|timestamp/.test(t) || /date|month|year|created|timestamp/.test(colName.toLowerCase())) {
    return { dataType: 'date', role: 'dimension' };
  }
  if (/int|real|float|double|numeric|decimal|money|number/.test(t)) {
    const isId = /(^id$|_id$)/i.test(colName);
    return { dataType: 'number', role: isId ? 'dimension' : 'measure' };
  }
  if (sampleRows.length > 0) {
    const nonNull = sampleRows.slice(0, 30).map((r) => r[colName]).filter((v) => v !== null && v !== undefined && v !== '');
    if (nonNull.length > 0 && nonNull.every((v) => Number.isFinite(Number(v)))) {
      const isId = /(^id$|_id$)/i.test(colName);
      return { dataType: 'number', role: isId ? 'dimension' : 'measure' };
    }
  }
  return { dataType: 'string', role: 'dimension' };
}

export const StudioDataExplorer: React.FC<StudioDataExplorerProps> = ({
  schema,
  connectionLabel,
  datasets,
  activeRows,
  activeColumns,
  calculatedFields,
  onDragFieldStart,
  onQuickBindField,
  onSelectTable,
  onCreateChartFromTable,
  onSelectDataset,
  onImportDataset,
}) => {
  const [search, setSearch] = useState('');
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});
  const [selectedField, setSelectedField] = useState<string | null>(null);

  const q = search.trim().toLowerCase();

  const fieldStats = useMemo(() => {
    if (!selectedField || activeRows.length === 0) return null;
    const raw = activeRows.map((r) => r[selectedField]);
    return computeDescriptiveStats(raw);
  }, [selectedField, activeRows]);

  const startDrag = (e: React.DragEvent, payload: DragFieldPayload) => {
    e.dataTransfer.setData('application/x-geckoql-field', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'copy';
    onDragFieldStart(payload);
  };

  return (
    <aside className="h-full flex flex-col bg-[#FAF9F6] dark:bg-[#111110] text-xs select-none overflow-hidden">
      <div className="p-3 border-b border-[#E5E4DF] dark:border-[#252522] space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-[11px] uppercase tracking-wider text-[#6E6D68]">Data Explorer</span>
          <button
            type="button"
            onClick={onImportDataset}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#181816] text-[11px] hover:border-[#107E57] cursor-pointer"
            title="Import CSV, Excel, JSON, or Parquet dataset"
          >
            <Upload className="w-3 h-3 text-[#107E57]" /> Import
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#8C8B84] absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search fields, tables, datasets..."
            className="w-full pl-7 pr-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#161614] text-[11px] outline-none"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        {/* Active Query Result Fields */}
        {activeColumns.length > 0 && (
          <div>
            <div className="px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#6E6D68]">
              Active Result Fields ({activeColumns.length})
            </div>
            <div className="space-y-0.5">
              {activeColumns
                .filter((c) => !q || c.toLowerCase().includes(q))
                .map((col) => {
                  const meta = inferColumnTypeAndRole(col, undefined, activeRows);
                  return (
                    <div
                      key={col}
                      draggable
                      onDragStart={(e) => startDrag(e, { field: col, ...meta })}
                      onClick={() => {
                        setSelectedField(col);
                      }}
                      onDoubleClick={() => onQuickBindField({ field: col, ...meta })}
                      className={`px-2 py-1 rounded-md flex items-center justify-between gap-1.5 cursor-grab hover:bg-[#EFECE6] dark:hover:bg-[#1B1B18] ${
                        selectedField === col ? 'bg-[#107E57]/10 text-[#107E57]' : ''
                      }`}
                      title="Drag onto canvas / encoding well, or double-click to bind"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <GripVertical className="w-3 h-3 text-[#8C8B84] shrink-0" />
                        {meta.role === 'measure' ? (
                          <Hash className="w-3 h-3 text-[#107E57] shrink-0" />
                        ) : (
                          <Type className="w-3 h-3 text-[#6E6D68] shrink-0" />
                        )}
                        <span className="truncate font-mono text-[11px]">{col}</span>
                      </span>
                      <span className="text-[9px] uppercase text-[#8C8B84]">{meta.role === 'measure' ? 'num' : meta.dataType}</span>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {/* Calculated Fields */}
        {calculatedFields.length > 0 && (
          <div>
            <div className="px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#6E6D68]">
              Calculated Fields ({calculatedFields.length})
            </div>
            <div className="space-y-0.5">
              {calculatedFields
                .filter((cf) => !q || cf.name.toLowerCase().includes(q))
                .map((cf) => (
                  <div
                    key={cf.id}
                    draggable
                    onDragStart={(e) =>
                      startDrag(e, {
                        field: cf.name,
                        role: cf.role,
                        dataType: cf.role === 'measure' ? 'number' : 'string',
                      })
                    }
                    onDoubleClick={() =>
                      onQuickBindField({
                        field: cf.name,
                        role: cf.role,
                        dataType: cf.role === 'measure' ? 'number' : 'string',
                      })
                    }
                    className="px-2 py-1 rounded-md flex items-center justify-between gap-1.5 cursor-grab hover:bg-[#EFECE6] dark:hover:bg-[#1B1B18]"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Calculator className="w-3 h-3 text-[#107E57] shrink-0" />
                      <span className="truncate font-mono text-[11px]">{cf.name}</span>
                    </span>
                    <span className="text-[9px] text-[#8C8B84]">calc</span>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* Imported Datasets */}
        {datasets.length > 0 && (
          <div>
            <div className="px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#6E6D68]">
              Imported Datasets ({datasets.length})
            </div>
            <div className="space-y-1">
              {datasets
                .filter((d) => !q || d.name.toLowerCase().includes(q))
                .map((ds) => (
                  <div key={ds.id} className="rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] p-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectDataset(ds.id)}
                      className="w-full flex items-center justify-between text-left px-1 py-0.5 font-medium hover:text-[#107E57] cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <FileSpreadsheet className="w-3.5 h-3.5 text-[#107E57] shrink-0" />
                        <span className="truncate">{ds.name}</span>
                      </span>
                      <span className="text-[10px] font-mono text-[#8C8B84]">{ds.rowCount}r</span>
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* Connected Database Tables & Views */}
        <div>
          <div className="px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#6E6D68] flex items-center gap-1">
            <Database className="w-3 h-3 text-[#107E57]" />
            <span className="truncate">{connectionLabel || 'Database Schema'}</span>
          </div>
          {!schema?.tables?.length ? (
            <div className="px-2 py-2 text-[11px] text-[#8C8B84]">Connect a DB or import a file to browse fields.</div>
          ) : (
            <div className="space-y-0.5">
              {schema.tables
                .filter(
                  (t) =>
                    !q ||
                    t.name.toLowerCase().includes(q) ||
                    t.columns.some((c) => c.name.toLowerCase().includes(q))
                )
                .map((tbl) => {
                  const isOpen = expandedTables[tbl.name] ?? false;
                  return (
                    <div key={tbl.name}>
                      <div
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-geckoql-table', tbl.name);
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-[#EFECE6] dark:hover:bg-[#1B1B18] cursor-grab active:cursor-grabbing"
                        title="Drag this table onto the canvas to create a chart"
                      >
                        <button
                          type="button"
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData('application/x-geckoql-table', tbl.name);
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          onClick={() => setExpandedTables((s) => ({ ...s, [tbl.name]: !isOpen }))}
                          className="flex items-center gap-1 truncate flex-1 text-left cursor-pointer"
                        >
                          {isOpen ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
                          <Table2 className="w-3 h-3 text-[#107E57] shrink-0" />
                          <span className="font-medium truncate">{tbl.name}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectTable(tbl.name)}
                          className="text-[10px] text-[#107E57] hover:underline px-1 cursor-pointer"
                          title="Query & load this table"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => onCreateChartFromTable(tbl.name)}
                          className="ml-1 p-0.5 rounded text-[#107E57] hover:bg-[#DDF2E6] cursor-pointer"
                          title={`Create a chart from ${tbl.name}`}
                          aria-label={`Create a chart from ${tbl.name}`}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                      {isOpen && (
                        <div className="pl-5 space-y-0.5">
                          {tbl.columns.map((c) => {
                            const meta = inferColumnTypeAndRole(c.name, c.type);
                            const payload: DragFieldPayload = { field: c.name, tableName: tbl.name, ...meta };
                            return (
                              <div
                                key={c.name}
                                draggable
                                onDragStart={(e) => startDrag(e, payload)}
                                onDoubleClick={() => onQuickBindField(payload)}
                                onClick={() => setSelectedField(c.name)}
                                className="px-1.5 py-0.5 rounded flex items-center justify-between cursor-grab hover:bg-[#EFECE6] dark:hover:bg-[#1B1B18]"
                              >
                                <span className="flex items-center gap-1 truncate">
                                  {meta.role === 'measure' ? (
                                    <Hash className="w-2.5 h-2.5 text-[#107E57]" />
                                  ) : (
                                    <Type className="w-2.5 h-2.5 text-[#8C8B84]" />
                                  )}
                                  <span className="truncate font-mono text-[10.5px]">{c.name}</span>
                                </span>
                                <span className="text-[9px] text-[#8C8B84]">{c.type.slice(0, 8)}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>

      {/* Contextual Column Statistics Footer */}
      {selectedField && fieldStats && (
        <div className="p-2.5 border-t border-[#E5E4DF] dark:border-[#252522] bg-white dark:bg-[#161614] text-[10.5px] space-y-1">
          <div className="font-mono font-semibold text-[#107E57] truncate">{selectedField} · Profile</div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[#55544F] dark:text-[#A1A19A]">
            <span>n={fieldStats.count}</span>
            <span>null={fieldStats.missingCount}</span>
            <span>uniq={fieldStats.uniqueCount}</span>
            <span>med={fieldStats.median.toFixed(1)}</span>
            <span>min={fieldStats.min.toFixed(1)}</span>
            <span>max={fieldStats.max.toFixed(1)}</span>
          </div>
        </div>
      )}
    </aside>
  );
};

import React, { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  Download,
  RefreshCw,
  Search,
  Wrench,
} from 'lucide-react';
import type { SqlQueryResult } from '@geckoql/shared';

interface SqlResultGridProps {
  sql: string;
  result: SqlQueryResult;
  onRetry?: () => void;
  onFixWithAi?: (sql: string, error: string) => void;
  onVisualize?: (sql: string) => void;
  maxHeightPx?: number;
}

export const SqlResultGrid: React.FC<SqlResultGridProps> = ({
  sql,
  result,
  onRetry,
  onFixWithAi,
  onVisualize,
  maxHeightPx = 340,
}) => {
  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [copied, setCopied] = useState(false);
  const [colWidths, setColWidths] = useState<Record<string, number>>({});
  const scrollRef = useRef<HTMLDivElement>(null);

  const filteredRows = useMemo(() => {
    const base = result.rows || [];
    const filtered = !search.trim()
      ? base
      : base.filter((row) => {
          const q = search.toLowerCase();
          return result.columns.some((c) => String(row[c] ?? '').toLowerCase().includes(q));
        });
    if (!sortCol) return filtered;
    return [...filtered].sort((a, b) => {
      const av = a[sortCol];
      const bv = b[sortCol];
      if (av === bv) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const an = Number(av);
      const bn = Number(bv);
      const cmp =
        Number.isFinite(an) && Number.isFinite(bn) && String(av).trim() !== '' && String(bv).trim() !== ''
          ? an - bn
          : String(av).localeCompare(String(bv), undefined, { sensitivity: 'base' });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [result.rows, result.columns, search, sortCol, sortDir]);

  // Compute max numeric value per eligible metric column for subtle inline magnitude bars (matching mockup!)
  const numericMaxByCol = useMemo(() => {
    const map: Record<string, number> = {};
    if (!result.rows.length) return map;
    for (const col of result.columns) {
      if (/(^id$|_id$|^year$|^month$|^rank$|^#)/i.test(col)) continue;
      let allNumeric = true;
      let maxVal = 0;
      for (const r of result.rows.slice(0, 200)) {
        const v = r[col];
        if (v == null || v === '') continue;
        const n = Number(v);
        if (!Number.isFinite(n)) {
          allNumeric = false;
          break;
        }
        if (n > maxVal) maxVal = n;
      }
      if (allNumeric && maxVal > 0 && /revenue|amount|total|sales|price|spent|salary|cost|score|count/i.test(col)) {
        map[col] = maxVal;
      }
    }
    return map;
  }, [result.columns, result.rows]);

  const rowVirtualizer = useVirtualizer({
    count: filteredRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 31,
    overscan: 12,
  });

  const handleSort = (col: string) => {
    if (sortCol === col) {
      if (sortDir === 'asc') setSortDir('desc');
      else setSortCol(null);
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  const handleResizeStart = (col: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = colWidths[col] ?? 150;
    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.max(70, Math.min(480, startWidth + (moveEvent.clientX - startX)));
      setColWidths((prev) => ({ ...prev, [col]: next }));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleExportCsv = () => {
    const esc = (v: unknown) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      result.columns.map(esc).join(','),
      ...filteredRows.map((r) => result.columns.map((c) => esc(r[c])).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `geckoql-result-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyTsv = () => {
    const lines = [
      result.columns.join('\t'),
      ...filteredRows.map((r) => result.columns.map((c) => String(r[c] ?? '')).join('\t')),
    ];
    void navigator.clipboard.writeText(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  // 1. Failed operation component
  if (!result.success) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/[0.04] dark:bg-red-950/20 overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-red-500/20 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-red-700 dark:text-red-400">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Execution Failed</span>
            {result.errorClassification && (
              <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-red-500/15">
                {result.errorClassification}
              </span>
            )}
          </div>
          <span className="text-[11px] font-mono text-[#6E6D68]">{result.durationMs} ms</span>
        </div>
        <div className="p-3.5 space-y-2.5 text-xs">
          <p className="font-mono text-red-700 dark:text-red-300 whitespace-pre-wrap break-words m-0">
            {result.error || 'Unknown database error'}
          </p>
          {result.suggestedCorrection && (
            <div className="p-2.5 rounded-lg bg-white dark:bg-[#161614] border border-[#E5E4DF] dark:border-[#2A2A26] text-[#45443F] dark:text-[#C8C6BE]">
              <strong className="block text-[11px] mb-0.5">Suggested correction</strong>
              <span className="font-mono text-[11px]">{result.suggestedCorrection}</span>
            </div>
          )}
          <div className="flex items-center gap-2 pt-1">
            {onFixWithAi && result.error && (
              <button
                type="button"
                onClick={() => onFixWithAi(sql, result.error!)}
                className="px-2.5 py-1 rounded-lg bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Wrench className="w-3 h-3" />
                <span>Repair with AI</span>
              </button>
            )}
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="px-2.5 py-1 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] text-[11px] font-medium inline-flex items-center gap-1.5 hover:bg-[#F1F0EC] dark:hover:bg-[#22221F] cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 2. DML / DDL status component (non-tabular operations)
  if (result.columns.length === 0) {
    const isDdl = result.statementCategory === 'DDL';
    return (
      <div className="rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#107E57] dark:text-[#10B981] shrink-0" />
          <span className="font-medium text-[#141413] dark:text-[#F4F4F2]">
            {result.message || `${result.statementCategory || 'Statement'} executed successfully.`}
          </span>
          {isDdl && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-[#107E57] dark:text-[#10B981]">
              Schema refreshed
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] text-[#6E6D68]">
          {!isDdl && <span>{result.rowCount} affected</span>}
          <span>{result.durationMs} ms</span>
        </div>
      </div>
    );
  }

  // 3. SELECT / Tabular Result Grid
  const formatCell = (val: unknown, colName: string) => {
    if (val === null || val === undefined) {
      return (
        <span className="px-1.5 py-0.5 rounded bg-[#F1F0EC] dark:bg-[#22221F] text-[#8C8B84] font-mono text-[10px]">
          NULL
        </span>
      );
    }
    if (typeof val === 'boolean') {
      return <span className="font-mono text-[11px]">{val ? 'true' : 'false'}</span>;
    }
    if (typeof val === 'number' || (typeof val === 'string' && /^-?\d+(\.\d+)?$/.test(val.trim()) && !/(id|code|zip|phone)/i.test(colName))) {
      const n = Number(val);
      if (Number.isFinite(n)) {
        const isCurrency = /(?:^usd_|_usd$|^dollars?$)/i.test(colName);
        return (
          <span className="font-mono tabular-nums">
            {isCurrency
              ? new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(n)
              : new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(n)}
          </span>
        );
      }
    }
    const text = typeof val === 'object' ? JSON.stringify(val) : String(val);
    return <span className="truncate">{text}</span>;
  };

  return (
    <div className="rounded-xl border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#141413] overflow-hidden">
      {/* Header bar */}
      <div className="px-3 py-2 border-b border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#181816] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-[#141413] dark:text-[#F4F4F2]">Result</span>
          <span className="text-[#6E6D68] font-mono text-[11px]">
            ({filteredRows.length} {filteredRows.length === 1 ? 'row' : 'rows'}
            {result.truncated ? ', truncated' : ''})
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] text-[#107E57] dark:text-[#10B981]">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Executed successfully</span>
          </span>
          <span className="text-[11px] font-mono text-[#6E6D68]">| {result.durationMs} ms</span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative">
            <Search className="w-3 h-3 text-[#8C8B84] absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter rows..."
              className="pl-6 pr-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#141413] text-[11px] w-32 outline-none focus:border-[#107E57]"
            />
          </div>

          {onVisualize && filteredRows.length > 0 && result.columns.length >= 2 && (
            <button
              type="button"
              onClick={() => onVisualize(sql)}
              className="px-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] hover:bg-[#F1F0EC] dark:hover:bg-[#22221F] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
              title="Visualize in Visual Intelligence"
            >
              <BarChart3 className="w-3 h-3 text-[#107E57]" />
              <span>Chart</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopyTsv}
            className="px-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] hover:bg-[#F1F0EC] dark:hover:bg-[#22221F] text-[11px] inline-flex items-center gap-1 cursor-pointer"
            title="Copy as TSV"
          >
            {copied ? <Check className="w-3 h-3 text-[#107E57]" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="px-2 py-1 rounded-md border border-[#E5E4DF] dark:border-[#2A2A26] hover:bg-[#F1F0EC] dark:hover:bg-[#22221F] text-[11px] inline-flex items-center gap-1 cursor-pointer"
            title="Export CSV"
          >
            <Download className="w-3 h-3" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Virtualized Table */}
      <div ref={scrollRef} style={{ maxHeight: `${maxHeightPx}px` }} className="overflow-auto">
        <div className="min-w-full inline-block align-middle">
          <div className="sticky top-0 z-10 flex border-b border-[#E5E4DF] dark:border-[#252522] bg-[#FAF9F6] dark:bg-[#191917] text-[11px] font-medium text-[#55544F] dark:text-[#B8B6AE]">
            <div className="w-10 shrink-0 px-2 py-1.5 border-r border-[#E5E4DF] dark:border-[#252522] text-center font-mono text-[#8C8B84]">
              #
            </div>
            {result.columns.map((col) => {
              const w = colWidths[col] ?? 160;
              return (
                <div
                  key={col}
                  style={{ width: `${w}px` }}
                  className="shrink-0 relative flex items-center justify-between px-2.5 py-1.5 border-r border-[#E5E4DF] dark:border-[#252522] select-none group"
                >
                  <button
                    type="button"
                    onClick={() => handleSort(col)}
                    className="flex items-center gap-1 truncate font-semibold text-left cursor-pointer hover:text-[#141413] dark:hover:text-white"
                  >
                    <span className="truncate">{col}</span>
                    {sortCol === col ? (
                      sortDir === 'asc' ? (
                        <ArrowUp className="w-3 h-3 text-[#107E57] shrink-0" />
                      ) : (
                        <ArrowDown className="w-3 h-3 text-[#107E57] shrink-0" />
                      )
                    ) : (
                      <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-50 shrink-0" />
                    )}
                  </button>
                  <div
                    onMouseDown={(e) => handleResizeStart(col, e)}
                    className="w-1.5 h-full absolute right-0 top-0 cursor-col-resize hover:bg-[#107E57]/40"
                  />
                </div>
              );
            })}
          </div>

          {filteredRows.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#8C8B84]">No matching rows.</div>
          ) : (
            <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, position: 'relative' }}>
              {rowVirtualizer.getVirtualItems().map((vRow) => {
                const row = filteredRows[vRow.index];
                return (
                  <div
                    key={vRow.key}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: `${vRow.size}px`,
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    className="flex border-b border-[#EFECE6] dark:border-[#20201D] hover:bg-[#FAF9F6] dark:hover:bg-[#1A1A17] text-xs"
                  >
                    <div className="w-10 shrink-0 px-2 flex items-center justify-center border-r border-[#EFECE6] dark:border-[#20201D] font-mono text-[10.5px] text-[#8C8B84]">
                      {vRow.index + 1}
                    </div>
                    {result.columns.map((col) => {
                      const w = colWidths[col] ?? 160;
                      const maxNum = numericMaxByCol[col];
                      const numVal = maxNum ? Number(row[col]) : NaN;
                      const pct = maxNum && Number.isFinite(numVal) && numVal >= 0 ? Math.min(100, (numVal / maxNum) * 100) : null;
                      return (
                        <div
                          key={col}
                          style={{ width: `${w}px` }}
                          className="shrink-0 px-2.5 flex items-center justify-between gap-2 border-r border-[#EFECE6] dark:border-[#20201D] truncate"
                        >
                          <div className="truncate">{formatCell(row[col], col)}</div>
                          {pct !== null && (
                            <div className="w-16 h-2 rounded-sm bg-[#EFECE6] dark:bg-[#252522] overflow-hidden shrink-0">
                              <div
                                className="h-full bg-[#107E57] dark:bg-[#10B981] rounded-sm"
                                style={{ width: `${Math.max(4, pct)}%` }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

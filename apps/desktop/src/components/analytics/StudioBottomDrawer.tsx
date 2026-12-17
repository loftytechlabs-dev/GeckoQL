import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Database,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { ExplainPlanResult, SqlEngineType, SqlQueryResult } from '@geckoql/shared';
import {
  FORMULA_DOCUMENTATION,
  auditChartAndDataQuality,
  evaluateCalculatedFieldsOnRows,
  generatePrepSqlPreview,
  transpileFormulaToSql,
  validateFormulaDefinitions,
  type CalculatedFieldDef,
  type VisualSpec,
  type VisualTransformStep,
} from '@geckoql/analytics-studio';

interface StudioBottomDrawerProps {
  spec: VisualSpec | null;
  sql: string;
  engine?: SqlEngineType;
  result: SqlQueryResult | null;
  explainPlan: ExplainPlanResult | null;
  rows: Array<Record<string, unknown>>;
  columns: string[];
  calculatedFields: CalculatedFieldDef[];
  aiExplanation?: string;
  onChangeSql: (sql: string) => void;
  onExecuteSql: (sql?: string) => void;
  onFetchExplain: () => void;
  onUpdatePrepSteps: (steps: VisualTransformStep[]) => void;
  onSaveCalculatedField: (field: CalculatedFieldDef) => void;
  onDeleteCalculatedField: (id: string) => void;
  onRequestAiExplain: () => void;
}

export const StudioBottomDrawer: React.FC<StudioBottomDrawerProps> = ({
  spec,
  sql,
  engine = 'postgres',
  result,
  explainPlan,
  rows,
  columns,
  calculatedFields,
  aiExplanation,
  onChangeSql,
  onExecuteSql,
  onFetchExplain,
  onUpdatePrepSteps,
  onSaveCalculatedField,
  onDeleteCalculatedField,
  onRequestAiExplain,
}) => {
  const [tab, setTab] = useState<'preview' | 'sql' | 'prep' | 'calc' | 'insights'>('preview');
  const [calcName, setCalcName] = useState('');
  const [calcRole, setCalcRole] = useState<'measure' | 'dimension'>('measure');
  const [calcExpr, setCalcExpr] = useState('');
  const [prepType, setPrepType] = useState<VisualTransformStep['type']>('filter');
  const [prepField, setPrepField] = useState(columns[0] || '');
  const [prepOp, setPrepOp] = useState('not_null');
  const [prepVal, setPrepVal] = useState('');

  const insights = useMemo(
    () =>
      auditChartAndDataQuality(
        rows,
        columns,
        spec?.chartType || 'bar_vertical',
        spec?.encodings.x?.field,
        spec?.encodings.y?.[0]?.field,
        spec?.formatting.zeroBaseline ?? true,
        spec?.encodings.y?.[0]?.aggregation
      ),
    [rows, columns, spec]
  );

  const calcPreview = useMemo(() => {
    if (!calcName.trim() || !calcExpr.trim()) return null;
    const candidate: CalculatedFieldDef = {
      id: 'preview',
      name: calcName.trim(),
      role: calcRole,
      expression: calcExpr,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const all = [...calculatedFields.filter((f) => f.name !== candidate.name), candidate];
    const check = validateFormulaDefinitions(all);
    if (!check.valid || check.errors[candidate.name]) {
      return { error: check.errors[candidate.name] || 'Validation failed' };
    }
    const evaluated = evaluateCalculatedFieldsOnRows(rows.slice(0, 5), all);
    let sqlExpr = '';
    try {
      sqlExpr = transpileFormulaToSql(calcExpr, engine);
    } catch {}
    return {
      error: null,
      sampleValues: evaluated.rows.map((r) => r[candidate.name]),
      sqlExpr,
    };
  }, [calcName, calcRole, calcExpr, calculatedFields, rows, engine]);

  const prepSteps = spec?.transforms || [];
  const prepSql = useMemo(
    () => generatePrepSqlPreview(spec?.dataSource.tableName || 'dataset', prepSteps, engine),
    [spec?.dataSource.tableName, prepSteps, engine]
  );

  return (
    <section className="h-full flex flex-col bg-white dark:bg-[#141413] border-t border-[#E5E4DF] dark:border-[#252522] text-xs overflow-hidden">
      <div className="px-4 py-1.5 border-b border-[#EFECE6] dark:border-[#22221F] bg-[#FAF9F6] dark:bg-[#111110] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-1">
          {(
            [
              ['preview', `Data Preview (${rows.length})`],
              ['sql', 'SQL & Execution Plan'],
              ['prep', `Data Prep (${prepSteps.length})`],
              ['calc', `Calculated Fields (${calculatedFields.length})`],
              ['insights', `Quality & AI Insights (${insights.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                tab === id
                  ? 'bg-white dark:bg-[#1C1C1A] border border-[#E5E4DF] dark:border-[#2C2C28] text-[#141413] dark:text-white'
                  : 'text-[#6E6D68] hover:text-[#141413]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {result && (
          <div className="text-[11px] font-mono text-[#6E6D68]">
            {result.success ? `${result.rowCount} rows · ${result.durationMs} ms` : 'Query Error'}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto p-3">
        {tab === 'preview' && (
          rows.length === 0 ? (
            <div className="h-full flex items-center justify-center text-[#8C8B84]">
              Execute a SQL query or import a dataset to inspect exact records.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="sticky top-0 bg-[#FAF9F6] dark:bg-[#181816] border-b border-[#E5E4DF] dark:border-[#252522]">
                <tr>
                  <th className="py-1 px-2 text-[#8C8B84] font-mono">#</th>
                  {columns.map((c) => (
                    <th key={c} className="py-1 px-2 font-mono font-medium text-[#55544F] dark:text-[#A1A19A] whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F0EC] dark:divide-[#20201D]">
                {rows.slice(0, 120).map((r, i) => (
                  <tr key={i} className="hover:bg-[#FAF9F6] dark:hover:bg-[#191917]">
                    <td className="py-1 px-2 font-mono text-[#8C8B84]">{i + 1}</td>
                    {columns.map((c) => (
                      <td key={c} className="py-1 px-2 whitespace-nowrap font-mono">
                        {r[c] === null || r[c] === undefined ? (
                          <span className="italic text-[#9CA3AF]">NULL</span>
                        ) : (
                          String(r[c])
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'sql' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 h-full">
            <div className="lg:col-span-7 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[#6E6D68] flex items-center gap-1">
                  <Database className="w-3.5 h-3.5 text-[#107E57]" /> Generated Read-Only SQL ({engine.toUpperCase()})
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={onFetchExplain}
                    className="px-2 py-1 rounded border border-[#E5E4DF] dark:border-[#2A2A26] text-[11px] cursor-pointer"
                  >
                    Explain Plan
                  </button>
                  <button
                    type="button"
                    onClick={() => onExecuteSql(sql)}
                    className="px-2.5 py-1 rounded bg-[#107E57] text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3" /> Run SQL
                  </button>
                </div>
              </div>
              <textarea
                value={sql}
                onChange={(e) => onChangeSql(e.target.value)}
                rows={5}
                className="w-full flex-1 p-2.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#181816] font-mono text-[11px] outline-none"
              />
            </div>

            <div className="lg:col-span-5 flex flex-col gap-1.5">
              <div className="text-[11px] font-medium text-[#6E6D68]">Query Execution Plan</div>
              <pre className="flex-1 p-2.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#181816] font-mono text-[10.5px] overflow-auto whitespace-pre-wrap">
                {explainPlan
                  ? explainPlan.rawPlan || 'Plan returned no rows.'
                  : result?.error || 'Click "Explain Plan" to inspect real database query plan.'}
              </pre>
            </div>
          </div>
        )}

        {tab === 'prep' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-7 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={prepType}
                  onChange={(e) => setPrepType(e.target.value as any)}
                  className="px-2 py-1 rounded border border-[#E5E4DF] bg-white dark:bg-[#181816] text-[11px]"
                >
                  <option value="filter">Filter Rows</option>
                  <option value="sort">Sort</option>
                  <option value="fill_null">Fill / Drop Nulls</option>
                  <option value="deduplicate">Remove Duplicates</option>
                  <option value="rename">Rename Column</option>
                  <option value="cast">Convert Type</option>
                  <option value="date_extract">Extract Date Part</option>
                  <option value="string_op">String Trim / Case</option>
                  <option value="numeric_op">Numeric Transform</option>
                  <option value="pivot">Pivot Table</option>
                  <option value="unpivot">Unpivot Columns</option>
                </select>
                <select
                  value={prepField || columns[0] || ''}
                  onChange={(e) => setPrepField(e.target.value)}
                  className="px-2 py-1 rounded border border-[#E5E4DF] bg-white dark:bg-[#181816] font-mono text-[11px]"
                >
                  {columns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {prepType === 'filter' && (
                  <select
                    value={prepOp}
                    onChange={(e) => setPrepOp(e.target.value)}
                    className="px-1.5 py-1 rounded border border-[#E5E4DF] bg-white text-[11px]"
                  >
                    <option value="not_null">Not Null</option>
                    <option value="contains">Contains</option>
                    <option value="eq">Equals</option>
                    <option value="gt">&gt;</option>
                    <option value="lt">&lt;</option>
                  </select>
                )}
                <input
                  value={prepVal}
                  onChange={(e) => setPrepVal(e.target.value)}
                  placeholder="Value / Target / Strategy"
                  className="px-2 py-1 rounded border border-[#E5E4DF] bg-white dark:bg-[#181816] text-[11px] w-36"
                />
                <button
                  type="button"
                  onClick={() => {
                    const fld = prepField || columns[0] || '';
                    const params: Record<string, unknown> =
                      prepType === 'rename'
                        ? { from: fld, to: prepVal || `${fld}_renamed` }
                        : prepType === 'fill_null'
                          ? { field: fld, strategy: prepVal || 'mean' }
                          : prepType === 'cast'
                            ? { field: fld, targetType: prepVal || 'number' }
                            : prepType === 'date_extract'
                              ? { field: fld, part: prepVal || 'month' }
                              : { field: fld, operator: prepOp, value: prepVal, direction: prepVal || 'desc' };
                    onUpdatePrepSteps([
                      ...prepSteps,
                      { id: `prep_${Date.now()}`, type: prepType, enabled: true, params },
                    ]);
                  }}
                  className="px-2.5 py-1 rounded bg-[#107E57] text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Step
                </button>
              </div>

              <div className="space-y-1">
                {prepSteps.length === 0 ? (
                  <div className="text-[11px] text-[#8C8B84]">No non-destructive prep steps active.</div>
                ) : (
                  prepSteps.map((s, idx) => (
                    <div
                      key={s.id}
                      className="px-2.5 py-1.5 rounded-lg border border-[#EFECE6] bg-[#FAF9F6] dark:bg-[#181816] flex items-center justify-between text-[11px]"
                    >
                      <span className="font-mono">
                        {idx + 1}. {s.type} · {JSON.stringify(s.params)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdatePrepSteps(prepSteps.filter((x) => x.id !== s.id))}
                        className="text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="text-[11px] text-[#6E6D68] mb-1">Non-Destructive Equivalent SQL</div>
              <pre className="p-2.5 rounded-lg border border-[#E5E4DF] bg-[#FAF9F6] dark:bg-[#181816] font-mono text-[10.5px] whitespace-pre-wrap">
                {prepSql}
              </pre>
            </div>
          </div>
        )}

        {tab === 'calc' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-7 space-y-2">
              <div className="flex flex-wrap gap-1.5">
                <input
                  value={calcName}
                  onChange={(e) => setCalcName(e.target.value)}
                  placeholder="Field name (e.g. margin_pct)"
                  className="px-2 py-1 rounded border border-[#E5E4DF] bg-white dark:bg-[#181816] font-mono text-[11px] w-44"
                />
                <select
                  value={calcRole}
                  onChange={(e) => setCalcRole(e.target.value as 'measure' | 'dimension')}
                  className="px-2 py-1 rounded border border-[#E5E4DF] bg-white dark:bg-[#181816] text-[11px]"
                >
                  <option value="measure">Measure</option>
                  <option value="dimension">Dimension</option>
                </select>
                <button
                  type="button"
                  disabled={!calcName.trim() || !calcExpr.trim() || Boolean(calcPreview?.error)}
                  onClick={() => {
                    onSaveCalculatedField({
                      id: `calc_${Date.now()}`,
                      name: calcName.trim(),
                      role: calcRole,
                      expression: calcExpr,
                      createdAt: Date.now(),
                      updatedAt: Date.now(),
                    });
                    setCalcName('');
                    setCalcExpr('');
                  }}
                  className="px-2.5 py-1 rounded bg-[#107E57] text-white text-[11px] font-medium disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Calculator className="w-3 h-3" /> Save Field
                </button>
              </div>
              <textarea
                value={calcExpr}
                onChange={(e) => setCalcExpr(e.target.value)}
                rows={2}
                placeholder="e.g. ROUND(([revenue] - [cost]) / [revenue] * 100, 2)"
                className="w-full p-2 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#181816] font-mono text-[11px] outline-none"
              />
              {calcPreview && (
                <div className="text-[11px] font-mono">
                  {calcPreview.error ? (
                    <span className="text-red-600">{calcPreview.error}</span>
                  ) : (
                    <div className="space-y-0.5 text-[#107E57]">
                      <div>Preview: {JSON.stringify(calcPreview.sampleValues)}</div>
                      {calcPreview.sqlExpr && <div className="text-[#6E6D68]">SQL: {calcPreview.sqlExpr}</div>}
                    </div>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-1 pt-1">
                {calculatedFields.map((cf) => (
                  <span
                    key={cf.id}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[#E5E4DF] bg-[#FAF9F6] font-mono text-[10.5px]"
                  >
                    {cf.name} = {cf.expression}
                    <button type="button" onClick={() => onDeleteCalculatedField(cf.id)} className="text-red-500 cursor-pointer">
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 border-l border-[#EFECE6] pl-3 space-y-1 text-[10.5px] overflow-auto max-h-36">
              <div className="font-semibold text-[#6E6D68]">Formula Reference</div>
              {FORMULA_DOCUMENTATION.map((doc) => (
                <div key={doc.fn} className="flex justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setCalcExpr((e) => (e ? `${e} ${doc.signature}` : doc.signature))}
                    className="font-mono text-[#107E57] hover:underline cursor-pointer"
                  >
                    {doc.signature}
                  </button>
                  <span className="text-[#6E6D68] truncate">{doc.description}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'insights' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="text-[11px] font-medium text-[#6E6D68]">
                Deterministic Statistical Checks &amp; Gecko Interpretation
              </div>
              <button
                type="button"
                onClick={onRequestAiExplain}
                className="px-2.5 py-1 rounded-lg bg-[#141413] text-white text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Wand2 className="w-3 h-3 text-[#10B981]" /> Explain with Gecko
              </button>
            </div>
            {aiExplanation && (
              <div className="p-2.5 rounded-lg border border-[#107E57]/30 bg-[#107E57]/5 text-xs flex items-start gap-2">
                <Sparkles className="w-4 h-4 text-[#107E57] shrink-0 mt-0.5" />
                <div>{aiExplanation}</div>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {insights.length === 0 ? (
                <div className="p-2.5 rounded-lg border border-[#E5E4DF] text-[#107E57] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" /> No axis warnings or missing-value anomalies detected.
                </div>
              ) : (
                insights.map((ins) => (
                  <div
                    key={ins.id}
                    className={`p-2.5 rounded-lg border text-[11px] ${
                      ins.severity === 'warning'
                        ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/20'
                        : 'border-[#E5E4DF] bg-[#FAF9F6] dark:bg-[#181816]'
                    }`}
                  >
                    <div className="font-semibold flex items-center gap-1.5">
                      {ins.severity === 'warning' && <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}
                      {ins.title}
                    </div>
                    <div className="text-[#55544F] dark:text-[#A1A19A] mt-0.5">{ins.detail}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

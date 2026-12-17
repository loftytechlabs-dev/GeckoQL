import type { SqlEngineType } from '@geckoql/shared';
import type { FieldRole } from '../grammar/visualSpec.js';
import type { SemanticRelationship } from '../query/visualQueryBuilder.js';

export interface CalculatedFieldDef {
  id: string;
  name: string;
  role: FieldRole;
  expression: string;
  description?: string;
  format?: 'number' | 'currency' | 'percent';
  createdAt: number;
  updatedAt: number;
}

export interface SemanticHierarchy {
  id: string;
  name: string;
  levels: string[];
}

export interface SemanticModel {
  id: string;
  name: string;
  connectionId?: string;
  calculatedFields: CalculatedFieldDef[];
  relationships: SemanticRelationship[];
  hierarchies: SemanticHierarchy[];
  fiscalYearStartMonth: number; // 1..12
  parameters: Record<string, string | number>;
}

export interface FormulaToken {
  type: 'number' | 'string' | 'ident' | 'func' | 'op' | 'paren' | 'comma';
  value: string;
  pos: number;
}

const KNOWN_FUNCS = new Set([
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'COUNT',
  'ABS',
  'ROUND',
  'SQRT',
  'LOG',
  'COALESCE',
  'IF',
  'UPPER',
  'LOWER',
  'LEN',
  'CONCAT',
  'YEAR',
  'MONTH',
  'QUARTER',
  'DAY',
  'DATEDIFF',
  'PCT_TOTAL',
  'RUNNING_SUM',
]);

export const FORMULA_DOCUMENTATION: Array<{ fn: string; signature: string; description: string }> = [
  { fn: 'SUM', signature: 'SUM(expr)', description: 'Sum across grouped or dataset rows' },
  { fn: 'AVG', signature: 'AVG(expr)', description: 'Arithmetic mean across rows' },
  { fn: 'IF', signature: 'IF(cond, trueVal, falseVal)', description: 'Conditional evaluation' },
  { fn: 'COALESCE', signature: 'COALESCE(a, b, ...)', description: 'Returns first non-null argument' },
  { fn: 'ROUND', signature: 'ROUND(val, decimals)', description: 'Rounds numeric value to fixed decimals' },
  { fn: 'DATEDIFF', signature: 'DATEDIFF(date1, date2)', description: 'Difference in days between two dates' },
  { fn: 'YEAR', signature: 'YEAR(date)', description: 'Extracts 4-digit year (fiscal-aware when configured)' },
  { fn: 'QUARTER', signature: 'QUARTER(date)', description: 'Extracts quarter 1..4' },
  { fn: 'CONCAT', signature: 'CONCAT(a, b, ...)', description: 'Joins text values cleanly' },
  { fn: 'PCT_TOTAL', signature: 'PCT_TOTAL([field])', description: 'Percent share of column total' },
];

export function tokenizeFormula(input: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // Bracketed column reference: [Unit Price] or table.col
    if (ch === '[') {
      const end = input.indexOf(']', i + 1);
      if (end === -1) throw new Error(`Unclosed identifier bracket at position ${i}`);
      tokens.push({ type: 'ident', value: input.slice(i + 1, end), pos: i });
      i = end + 1;
      continue;
    }
    // Quoted string literal
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      let val = '';
      while (j < input.length && input[j] !== ch) {
        val += input[j];
        j++;
      }
      if (j >= input.length) throw new Error(`Unterminated string literal at position ${i}`);
      tokens.push({ type: 'string', value: val, pos: i });
      i = j + 1;
      continue;
    }
    // Number
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(input[i + 1] || ''))) {
      let j = i;
      while (j < input.length && /[\d.]/.test(input[j])) j++;
      tokens.push({ type: 'number', value: input.slice(i, j), pos: i });
      i = j;
      continue;
    }
    // Two-char comparison operators
    const two = input.slice(i, i + 2);
    if (['>=', '<=', '<>', '!=', '=='].includes(two)) {
      tokens.push({ type: 'op', value: two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/^><='.includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ch, pos: i });
      i++;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < input.length && /[a-zA-Z0-9_.]/.test(input[j])) j++;
      const word = input.slice(i, j);
      const upper = word.toUpperCase();
      if (upper === 'AND' || upper === 'OR') {
        tokens.push({ type: 'op', value: upper, pos: i });
      } else if (input[j] === '(' && KNOWN_FUNCS.has(upper)) {
        tokens.push({ type: 'func', value: upper, pos: i });
      } else {
        tokens.push({ type: 'ident', value: word, pos: i });
      }
      i = j;
      continue;
    }
    throw new Error(`Unexpected token '${ch}' at position ${i}`);
  }
  return tokens;
}

type AstNode =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'ident'; name: string }
  | { kind: 'unary'; op: string; arg: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'call'; fn: string; args: AstNode[] };

export function parseFormulaAst(expression: string): AstNode {
  const tokens = tokenizeFormula(expression);
  if (tokens.length === 0) throw new Error('Formula expression is empty');
  let cursor = 0;
  const peek = () => tokens[cursor];
  const consume = () => tokens[cursor++];

  function parseLogical(): AstNode {
    let left = parseCompare();
    while (peek()?.type === 'op' && (peek()!.value === 'AND' || peek()!.value === 'OR')) {
      const op = consume().value;
      const right = parseCompare();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  function parseCompare(): AstNode {
    let left = parseAddSub();
    while (peek()?.type === 'op' && ['>', '<', '>=', '<=', '=', '==', '<>', '!='].includes(peek()!.value)) {
      const op = consume().value;
      const right = parseAddSub();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  function parseAddSub(): AstNode {
    let left = parseMulDiv();
    while (peek()?.type === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume().value;
      const right = parseMulDiv();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  function parseMulDiv(): AstNode {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek()!.value === '*' || peek()!.value === '/' || peek()!.value === '^')) {
      const op = consume().value;
      const right = parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  function parseUnary(): AstNode {
    if (peek()?.type === 'op' && (peek()!.value === '-' || peek()!.value === '+')) {
      const op = consume().value;
      return { kind: 'unary', op, arg: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary(): AstNode {
    const t = peek();
    if (!t) throw new Error('Unexpected end of formula');
    if (t.type === 'number') {
      consume();
      const v = Number(t.value);
      if (!Number.isFinite(v)) throw new Error(`Invalid number '${t.value}'`);
      return { kind: 'num', value: v };
    }
    if (t.type === 'string') {
      consume();
      return { kind: 'str', value: t.value };
    }
    if (t.type === 'ident') {
      consume();
      return { kind: 'ident', name: t.value };
    }
    if (t.type === 'func') {
      const fn = consume().value;
      if (peek()?.value !== '(') throw new Error(`Expected '(' after function ${fn}`);
      consume();
      const args: AstNode[] = [];
      if (peek()?.value !== ')') {
        while (true) {
          args.push(parseLogical());
          if (peek()?.type === 'comma') {
            consume();
          } else {
            break;
          }
        }
      }
      if (peek()?.value !== ')') throw new Error(`Expected ')' closing ${fn}(...)`);
      consume();
      return { kind: 'call', fn, args };
    }
    if (t.value === '(') {
      consume();
      const inner = parseLogical();
      if (peek()?.value !== ')') throw new Error('Missing closing parenthesis');
      consume();
      return inner;
    }
    throw new Error(`Unexpected token '${t.value}' at position ${t.pos}`);
  }

  const ast = parseLogical();
  if (cursor < tokens.length) {
    throw new Error(`Unexpected trailing token '${tokens[cursor].value}'`);
  }
  return ast;
}

export function extractFormulaDependencies(expression: string): string[] {
  const ast = parseFormulaAst(expression);
  const deps = new Set<string>();
  const walk = (n: AstNode) => {
    if (n.kind === 'ident') deps.add(n.name);
    else if (n.kind === 'unary') walk(n.arg);
    else if (n.kind === 'binary') {
      walk(n.left);
      walk(n.right);
    } else if (n.kind === 'call') {
      n.args.forEach(walk);
    }
  };
  walk(ast);
  return [...deps];
}

export function validateFormulaDefinitions(
  fields: CalculatedFieldDef[]
): { valid: boolean; order: string[]; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const depsMap = new Map<string, string[]>();
  const byName = new Map(fields.map((f) => [f.name, f]));

  for (const f of fields) {
    try {
      const deps = extractFormulaDependencies(f.expression).filter((d) => byName.has(d));
      depsMap.set(f.name, deps);
    } catch (err) {
      errors[f.name] = err instanceof Error ? err.message : String(err);
      depsMap.set(f.name, []);
    }
  }

  const state = new Map<string, 'visiting' | 'visited'>();
  const order: string[] = [];

  const dfs = (name: string, stack: string[]) => {
    const st = state.get(name);
    if (st === 'visited') return;
    if (st === 'visiting') {
      const cycleStart = stack.indexOf(name);
      const cycle = [...stack.slice(cycleStart), name].join(' -> ');
      errors[name] = `Circular dependency detected: ${cycle}`;
      return;
    }
    state.set(name, 'visiting');
    for (const d of depsMap.get(name) || []) {
      dfs(d, [...stack, name]);
    }
    state.set(name, 'visited');
    order.push(name);
  };

  for (const f of fields) {
    dfs(f.name, []);
  }

  return { valid: Object.keys(errors).length === 0, order, errors };
}

function evalAstNode(
  node: AstNode,
  row: Record<string, unknown>,
  allRows: Array<Record<string, unknown>>,
  rowIdx: number,
  params: Record<string, string | number>,
  fiscalStartMonth: number
): unknown {
  if (node.kind === 'num') return node.value;
  if (node.kind === 'str') return node.value;
  if (node.kind === 'ident') {
    if (Object.prototype.hasOwnProperty.call(params, node.name)) return params[node.name];
    return row[node.name] ?? row[node.name.split('.').pop() || node.name] ?? null;
  }
  if (node.kind === 'unary') {
    const v = Number(evalAstNode(node.arg, row, allRows, rowIdx, params, fiscalStartMonth));
    return node.op === '-' ? -v : v;
  }
  if (node.kind === 'binary') {
    if (node.op === 'AND') {
      return Boolean(evalAstNode(node.left, row, allRows, rowIdx, params, fiscalStartMonth)) &&
        Boolean(evalAstNode(node.right, row, allRows, rowIdx, params, fiscalStartMonth));
    }
    if (node.op === 'OR') {
      return Boolean(evalAstNode(node.left, row, allRows, rowIdx, params, fiscalStartMonth)) ||
        Boolean(evalAstNode(node.right, row, allRows, rowIdx, params, fiscalStartMonth));
    }
    const l = evalAstNode(node.left, row, allRows, rowIdx, params, fiscalStartMonth);
    const r = evalAstNode(node.right, row, allRows, rowIdx, params, fiscalStartMonth);
    if (node.op === '+') {
      if (typeof l === 'string' || typeof r === 'string') return String(l ?? '') + String(r ?? '');
      return (Number(l) || 0) + (Number(r) || 0);
    }
    const nl = Number(l) || 0;
    const nr = Number(r) || 0;
    switch (node.op) {
      case '-': return nl - nr;
      case '*': return nl * nr;
      case '/': return nr === 0 ? null : nl / nr;
      case '^': return nl ** nr;
      case '>': return nl > nr;
      case '<': return nl < nr;
      case '>=': return nl >= nr;
      case '<=': return nl <= nr;
      case '=':
      case '==': return String(l) === String(r);
      case '<>':
      case '!=': return String(l) !== String(r);
    }
  }
  if (node.kind === 'call') {
    const { fn, args } = node;
    const evalArg = (i: number, r = row, idx = rowIdx) =>
      args[i] ? evalAstNode(args[i], r, allRows, idx, params, fiscalStartMonth) : null;

    if (fn === 'IF') return evalArg(0) ? evalArg(1) : evalArg(2);
    if (fn === 'COALESCE') {
      for (let i = 0; i < args.length; i++) {
        const v = evalArg(i);
        if (v !== null && v !== undefined && v !== '') return v;
      }
      return null;
    }
    if (fn === 'ABS') return Math.abs(Number(evalArg(0)) || 0);
    if (fn === 'SQRT') return Math.sqrt(Math.max(0, Number(evalArg(0)) || 0));
    if (fn === 'LOG') return Math.log(Math.max(1e-12, Number(evalArg(0)) || 1));
    if (fn === 'ROUND') {
      const val = Number(evalArg(0)) || 0;
      const dec = Math.max(0, Math.min(8, Number(evalArg(1)) || 0));
      return Number(val.toFixed(dec));
    }
    if (fn === 'UPPER') return String(evalArg(0) ?? '').toUpperCase();
    if (fn === 'LOWER') return String(evalArg(0) ?? '').toLowerCase();
    if (fn === 'LEN') return String(evalArg(0) ?? '').length;
    if (fn === 'CONCAT') return args.map((_, i) => String(evalArg(i) ?? '')).join('');
    if (fn === 'YEAR' || fn === 'MONTH' || fn === 'QUARTER' || fn === 'DAY') {
      const d = new Date(String(evalArg(0) ?? ''));
      if (Number.isNaN(d.getTime())) return null;
      const m = d.getUTCMonth() + 1;
      if (fn === 'YEAR') return fiscalStartMonth > 1 && m >= fiscalStartMonth ? d.getUTCFullYear() + 1 : d.getUTCFullYear();
      if (fn === 'MONTH') return m;
      if (fn === 'DAY') return d.getUTCDate();
      const shifted = ((m - fiscalStartMonth + 12) % 12);
      return Math.floor(shifted / 3) + 1;
    }
    if (fn === 'DATEDIFF') {
      const d1 = new Date(String(evalArg(0) ?? '')).getTime();
      const d2 = new Date(String(evalArg(1) ?? '')).getTime();
      if (!Number.isFinite(d1) || !Number.isFinite(d2)) return null;
      return Math.round((d1 - d2) / 86_400_000);
    }
    if (fn === 'SUM' || fn === 'AVG' || fn === 'MIN' || fn === 'MAX' || fn === 'COUNT' || fn === 'PCT_TOTAL' || fn === 'RUNNING_SUM') {
      const colVals = allRows.map((r, i) => Number(evalAstNode(args[0], r, allRows, i, params, fiscalStartMonth)) || 0);
      if (fn === 'COUNT') return colVals.length;
      if (fn === 'SUM') return colVals.reduce((a, b) => a + b, 0);
      if (fn === 'AVG') return colVals.reduce((a, b) => a + b, 0) / Math.max(1, colVals.length);
      if (fn === 'MIN') return colVals.length ? Math.min(...colVals) : 0;
      if (fn === 'MAX') return colVals.length ? Math.max(...colVals) : 0;
      if (fn === 'PCT_TOTAL') {
        const total = colVals.reduce((a, b) => a + Math.abs(b), 0) || 1;
        return Number((((colVals[rowIdx] || 0) / total) * 100).toFixed(4));
      }
      if (fn === 'RUNNING_SUM') {
        return colVals.slice(0, rowIdx + 1).reduce((a, b) => a + b, 0);
      }
    }
  }
  return null;
}

export function evaluateCalculatedFieldsOnRows(
  rows: Array<Record<string, unknown>>,
  fields: CalculatedFieldDef[],
  params: Record<string, string | number> = {},
  fiscalYearStartMonth = 1
): { rows: Array<Record<string, unknown>>; errors: Record<string, string> } {
  const validation = validateFormulaDefinitions(fields);
  const byName = new Map(fields.map((f) => [f.name, f]));
  let working = rows.map((r) => ({ ...r }));

  for (const fname of validation.order) {
    if (validation.errors[fname]) continue;
    const def = byName.get(fname);
    if (!def) continue;
    const ast = parseFormulaAst(def.expression);
    working = working.map((row, idx) => ({
      ...row,
      [def.name]: evalAstNode(ast, row, working, idx, params, fiscalYearStartMonth),
    }));
  }
  return { rows: working, errors: validation.errors };
}

export function transpileFormulaToSql(expression: string, engine: SqlEngineType = 'postgres'): string {
  const ast = parseFormulaAst(expression);
  const q = (id: string) => {
    if (engine === 'mysql' || engine === 'mariadb') return `\`${id}\``;
    if (engine === 'mssql') return `[${id}]`;
    return `"${id}"`;
  };
  const emit = (n: AstNode): string => {
    if (n.kind === 'num') return String(n.value);
    if (n.kind === 'str') return `'${n.value.replace(/'/g, "''")}'`;
    if (n.kind === 'ident') return q(n.name);
    if (n.kind === 'unary') return `(${n.op}${emit(n.arg)})`;
    if (n.kind === 'binary') {
      const op = n.op === '==' ? '=' : n.op === '!=' ? '<>' : n.op;
      return `(${emit(n.left)} ${op} ${emit(n.right)})`;
    }
    const argsSql = n.args.map(emit);
    if (n.fn === 'IF' && argsSql.length >= 3) {
      return `CASE WHEN ${argsSql[0]} THEN ${argsSql[1]} ELSE ${argsSql[2]} END`;
    }
    if (n.fn === 'PCT_TOTAL' && argsSql[0]) {
      return `(${argsSql[0]} * 100.0 / NULLIF(SUM(${argsSql[0]}) OVER (), 0))`;
    }
    if (n.fn === 'RUNNING_SUM' && argsSql[0]) {
      return `SUM(${argsSql[0]}) OVER (ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`;
    }
    return `${n.fn}(${argsSql.join(', ')})`;
  };
  return emit(ast);
}

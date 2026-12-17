import * as crypto from 'node:crypto';
import type {
  ChatMessage,
  CompilationResult,
  CompilerStageTrace,
  QueryIntent,
  SecurityVerdict,
  SqlConnectionConfig,
  SqlQueryResult,
  SqlTableSchema,
} from '@geckoql/shared';
import type { DatabaseManager } from '@geckoql/db-adapters';
import { evaluateSqlSecurity } from '@geckoql/security';
import {
  formatSchemaContextForModel,
  rankRelevantTables,
  type SchemaIntelligenceEngine,
} from '@geckoql/schema-engine';
import {
  analyzeIntent,
  deriveFollowUpIntent,
  isFollowUpPrompt,
} from './intentAnalyzer.js';
import { getDialectProfile, optimizeSqlForDialect } from './dialectEngine.js';
import { buildQueryIR, compileIrDeterministically, validateQueryIR } from './queryIr.js';
import {
  cleanSqlFromModelOutput,
  parseSqlStructure,
  preserveTiedLeaders,
  repairGroupedCountSource,
  repairMisorderedWhere,
  validateQueryResult,
  validateQuerySemantics,
  validateSqlAgainstSchema,
} from './sqlValidator.js';
import { suggestFollowUps, summarizeQueryResult } from './resultSummarizer.js';

export interface CompilerModelRunner {
  generateSql(params: {
    messages: ChatMessage[];
    intent: QueryIntent;
    engine: SqlConnectionConfig['engine'];
    modelOverride?: string;
    providerId?: string;
  }): Promise<{ text: string; modelUsed: string; providerId: string }>;
}

export interface CompileOptions {
  naturalLanguage: string;
  config: SqlConnectionConfig;
  previousTurns?: Array<{ userText: string; sql: string; tableName?: string; rowCount?: number }>;
  previousSql?: string;
  modelOverride?: string;
  providerId?: string;
  readOnly?: boolean;
  autoExecute?: boolean;
  confirmedDestructive?: boolean;
}

export class SqlCompilerPipeline {
  constructor(
    private dbManager: DatabaseManager,
    private schemaEngine: SchemaIntelligenceEngine,
    private modelRunner?: CompilerModelRunner
  ) {}

  public setModelRunner(runner: CompilerModelRunner): void {
    this.modelRunner = runner;
  }

  public async compile(options: CompileOptions): Promise<CompilationResult> {
    const compileStart = performance.now();
    const stages: CompilerStageTrace[] = [];
    const readOnly = options.readOnly ?? options.config.readOnlyDefault ?? true;
    const autoExecute = options.autoExecute ?? true;

    // Stage 1-2: Schema Retrieval + Intent Analysis
    const schemaStart = performance.now();
    const snapshot = await this.schemaEngine.getSchema(options.config);
    const tables = snapshot.tables;
    const schemaMs = Math.round(performance.now() - schemaStart);

    const intentStart = performance.now();
    const lastTurn = options.previousTurns?.[options.previousTurns.length - 1];
    const lastTurnSql = options.previousSql || lastTurn?.sql;
    const inferredLastTable =
      lastTurn?.tableName ||
      (lastTurnSql ? parseSqlStructure(lastTurnSql).referencedTables[0] : undefined);
    const activeTableName = inferredLastTable
      ? tables.find((t) => t.name.toLowerCase() === inferredLastTable.toLowerCase())?.name ||
        inferredLastTable
      : undefined;

    const isFollowUp = isFollowUpPrompt(
      options.naturalLanguage,
      lastTurnSql,
      activeTableName,
      tables
    );

    // Collect only the trailing contiguous chain of actual SQL query turns targeting activeTableName
    const activeTableTurns: string[] = [];
    if (isFollowUp && options.previousTurns && options.previousTurns.length > 0 && activeTableName) {
      for (let i = options.previousTurns.length - 1; i >= 0; i--) {
        const turn = options.previousTurns[i];
        if (!turn.sql || /^\s*(?:explain|describe|what\s+does|summarize)\b/i.test(turn.userText)) {
          continue;
        }
        const turnTable =
          turn.tableName ||
          (turn.sql ? parseSqlStructure(turn.sql).referencedTables[0] : undefined);
        if (turnTable && turnTable.toLowerCase() !== activeTableName.toLowerCase()) {
          break;
        }
        activeTableTurns.unshift(turn.userText);
      }
    }

    const intent =
      isFollowUp && (activeTableTurns.length > 0 || activeTableName)
        ? deriveFollowUpIntent(
            activeTableTurns,
            options.naturalLanguage,
            tables,
            activeTableName,
            snapshot.inferredRelationships
          )
        : analyzeIntent(options.naturalLanguage, tables, snapshot.inferredRelationships);

    const intentMs = Math.round(performance.now() - intentStart);
    stages.push({
      stage: 'intent_analysis',
      label: 'Intent Analysis',
      status: intent.clarificationPrompt ? 'warning' : 'passed',
      durationMs: intentMs,
      summary: intent.clarificationPrompt
        ? `Clarification needed (${intent.kind})`
        : `Classified as ${intent.kind}${intent.entity ? ` targeting ${intent.entity}` : ''}`,
      details: { intent },
    });

    // Relevant schema slice
    const relevantTables = rankRelevantTables(
      options.naturalLanguage,
      tables,
      12,
      isFollowUp ? activeTableName || intent.entity : intent.entity
    );
    stages.push({
      stage: 'schema_retrieval',
      label: 'Schema Context Retrieval',
      status: 'passed',
      durationMs: schemaMs,
      summary: `Selected ${relevantTables.length} of ${tables.length} tables (${snapshot.supportedFunctions.length} dialect functions)`,
      details: { tableNames: relevantTables.map((t) => t.name) },
    });

    // Stage 3: Query Planning & Intermediate Query Representation (QueryIR)
    const irStart = performance.now();
    const ir = buildQueryIR(intent, relevantTables, options.naturalLanguage, snapshot.inferredRelationships);
    const irIssues = validateQueryIR(ir, tables);
    stages.push({
      stage: 'query_planning',
      label: 'Query Planning (IR)',
      status: irIssues.length > 0 ? 'warning' : 'passed',
      durationMs: Math.round(performance.now() - irStart),
      summary: ir.compiledDeterministically
        ? `Deterministic IR plan (${ir.targetTables.join(', ') || 'schema'})`
        : `Model-assisted IR plan (${ir.targetTables.join(', ') || 'multi-table'})`,
      details: { ir, irIssues },
    });

    // If the user explicitly asked to explain a query or table schema, answer directly without executing fake SQL
    if (intent.kind === 'explain_query') {
      const readOnlySecurity: SecurityVerdict = {
        allowed: true,
        requiresConfirmation: false,
        readOnlyModeBlocked: false,
        statementCategory: 'OTHER',
        isMultiStatement: false,
        destructiveKeywords: [],
        missingWhereClause: false,
        warnings: [],
      };
      const targetTbl =
        (intent.entity ? tables.find((t) => t.name.toLowerCase() === intent.entity!.toLowerCase()) : undefined) ||
        (activeTableName ? tables.find((t) => t.name.toLowerCase() === activeTableName.toLowerCase()) : undefined) ||
        relevantTables[0];

      const wantsSchema = /\b(schema|columns?|structure|fields?|table)\b/i.test(options.naturalLanguage) &&
        !/\b(generated\s+query|this\s+query|previous\s+query|last\s+query)\b/i.test(options.naturalLanguage);

      let explanationText = '';
      if (wantsSchema && targetTbl) {
        const colSummary = targetTbl.columns
          .map((c) => `${c.name} (${c.type}${c.primaryKey ? ', PK' : ''}${c.nullable === false ? ', NOT NULL' : ''})`)
          .join(', ');
        const fkSummary = targetTbl.foreignKeys?.length
          ? ` Foreign keys: ${targetTbl.foreignKeys.map((fk) => `${fk.column} → ${fk.referencesTable}.${fk.referencesColumn}`).join(', ')}.`
          : '';
        explanationText = `Table \`${targetTbl.name}\` has ${targetTbl.columns.length} columns: ${colSummary}.${fkSummary}`;
      } else if (lastTurnSql) {
        const parsedPrev = parseSqlStructure(lastTurnSql);
        const targetList = parsedPrev.referencedTables.join(', ') || targetTbl?.name || 'the database';
        const hasWhere = /\bWHERE\b/i.test(lastTurnSql);
        const hasGroup = /\bGROUP\s+BY\b/i.test(lastTurnSql);
        const hasOrder = /\bORDER\s+BY\b/i.test(lastTurnSql);
        const limitMatch = /\bLIMIT\s+(\d+)\b/i.exec(lastTurnSql);
        const clauses = [
          hasWhere ? 'filters rows with WHERE' : null,
          hasGroup ? 'groups results with GROUP BY' : null,
          hasOrder ? 'sorts rows with ORDER BY' : null,
          limitMatch ? `limits output to ${limitMatch[1]} rows` : null,
        ].filter(Boolean);
        explanationText = `The previous ${parsedPrev.statementType} query targets ${targetList}${clauses.length ? ` and ${clauses.join(', ')}` : ' without filtering or sorting'}: \`${lastTurnSql.replace(/\s+/g, ' ').trim()}\``;
      } else if (targetTbl) {
        explanationText = `Table \`${targetTbl.name}\` exposes columns: ${targetTbl.columns.map((c) => `${c.name} (${c.type})`).join(', ')}.`;
      } else {
        explanationText = 'No previous SQL query or target table was found to explain.';
      }

      stages.push({
        stage: 'result_interpretation',
        label: 'Explanation Generated',
        status: 'passed',
        durationMs: 0,
        summary: explanationText,
      });

      return {
        id: `cmp_${crypto.randomUUID()}`,
        naturalLanguage: options.naturalLanguage,
        engine: options.config.engine,
        intent,
        relevantTables,
        ir,
        sql: '',
        modelUsed: 'schema-inspector',
        providerId: 'builtin-ir',
        validationIssues: [],
        securityVerdict: readOnlySecurity,
        stages,
        totalCompileMs: Math.round(performance.now() - compileStart),
        explanation: explanationText,
        suggestedFollowUps: targetTbl
          ? [
              `Show sample rows from ${targetTbl.name}`,
              `Count records in ${targetTbl.name}`,
            ]
          : [],
        repairAttempts: 0,
      };
    }

    // If ambiguous, return immediately without generating or executing SQL
    if (intent.clarificationPrompt) {
      const emptySecurity: SecurityVerdict = {
        allowed: false,
        requiresConfirmation: false,
        readOnlyModeBlocked: false,
        statementCategory: 'OTHER',
        isMultiStatement: false,
        destructiveKeywords: [],
        missingWhereClause: false,
        warnings: ['Clarification required before compiling SQL.'],
      };
      return {
        id: `cmp_${crypto.randomUUID()}`,
        naturalLanguage: options.naturalLanguage,
        engine: options.config.engine,
        intent,
        relevantTables,
        ir,
        sql: '',
        validationIssues: [],
        securityVerdict: emptySecurity,
        stages,
        totalCompileMs: Math.round(performance.now() - compileStart),
        clarificationRequired: intent.clarificationPrompt,
        explanation: intent.clarificationPrompt,
        suggestedFollowUps: [],
        repairAttempts: 0,
      };
    }

    // Stage 4: SQL Generation (Deterministic first, then Model-Assisted)
    const genStart = performance.now();
    let sql = '';
    let modelUsed: string | undefined;
    let providerId: string | undefined;
    let repairAttempts = 0;

    const deterministicSql = compileIrDeterministically(ir, options.config.engine, relevantTables);
    if (intent.unresolvedTable) {
      sql = '';
      modelUsed = 'schema-validator';
      providerId = 'builtin-ir';
    } else if (deterministicSql) {
      sql = deterministicSql;
      modelUsed = 'deterministic-ir';
      providerId = 'builtin-ir';
    } else {
      if (!this.modelRunner) {
        throw new Error('No AI model runner configured for model-assisted SQL generation.');
      }
      const dialect = getDialectProfile(options.config.engine);
      const geckoMode = options.providerId === 'local_gecko';
      const schemaText = formatSchemaContextForModel(
        relevantTables,
        options.naturalLanguage,
        isFollowUp ? activeTableName || intent.entity : intent.entity,
        snapshot.inferredRelationships
      );
      const namedTableNames = new Set(
        [intent.entity, intent.relatedMetricTable, activeTableName, ...(intent.targetEntities || [])]
          .filter((name): name is string => Boolean(name))
          .map((name) => name.toLowerCase())
      );
      const focusedTables = [
        ...tables.filter((table) => namedTableNames.has(table.name.toLowerCase())),
        ...rankRelevantTables(options.naturalLanguage, tables, Math.min(4, tables.length), intent.entity),
      ].filter((table, index, all) => all.findIndex((other) => other.name.toLowerCase() === table.name.toLowerCase()) === index);
      const compactSchemaText = focusedTables
        .map((table) => {
          const cols = table.columns
            .map((column) => `${column.name} ${column.type || 'TEXT'}${column.primaryKey ? ' PK' : ''}`)
            .join(', ');
          const fkList = table.foreignKeys?.length
            ? ` FK ${table.foreignKeys.map((fk) => `${fk.column}->${fk.referencesTable}.${fk.referencesColumn}`).join(', ')}`
            : '';
          const inferredList =
            !fkList && snapshot.inferredRelationships.length > 0
              ? snapshot.inferredRelationships
                  .filter((r) => r.fromTable.toLowerCase() === table.name.toLowerCase())
                  .map((r) => `${r.fromColumn}->${r.toTable}.${r.toColumn}`)
              : [];
          const inferredStr = inferredList.length > 0 ? ` JoinHint ${inferredList.join(', ')}` : '';
          return `${table.name}(${cols})${fkList}${inferredStr}`;
        })
        .join('\n');

      const priorMessages: ChatMessage[] = isFollowUp
        ? (options.previousTurns || [])
            .filter((t) => t.sql && !/^\s*(?:explain|describe|what\s+does|summarize)\b/i.test(t.userText))
            .slice(geckoMode ? -1 : -3)
            .flatMap((t) => [
              { role: 'user' as const, content: t.userText },
              { role: 'assistant' as const, content: t.sql },
            ])
        : [];

      const seenFailedSql = new Set<string>();
      let feedback = '';
      for (let attempt = 0; attempt < (geckoMode ? 2 : 3); attempt++) {
        const modelSchemaText = geckoMode && attempt === 0 ? compactSchemaText : schemaText;
        const compactPlan: Record<string, unknown> = {
          operation: intent.operation,
          ...(ir.targetTables.length > 0 ? { tables: ir.targetTables } : {}),
          ...(ir.joins.length > 0 ? { joins: ir.joins } : {}),
          ...(ir.filters.length > 0 ? { filters: ir.filters } : {}),
          ...(ir.grouping.length > 0 ? { grouping: ir.grouping } : {}),
          ...(ir.aggregations.length > 0 ? { aggregations: ir.aggregations } : {}),
          ...(ir.sorting.length > 0 ? { sorting: ir.sorting } : {}),
          ...(ir.limit !== undefined ? { limit: ir.limit } : {}),
        };
        const promptParts = [
          `Request: ${options.naturalLanguage}`,
          geckoMode ? `Hints: ${JSON.stringify(compactPlan)}` : `Target IR: ${JSON.stringify(compactPlan)}`,
          intent.entity ? `Primary entity: ${intent.entity}` : '',
          isFollowUp && activeTableName
            ? `Active conversation table context: unless another table is requested, keep this query scoped to \`${activeTableName}\`.`
            : '',
          intent.relationship ? `Use FK relationship: ${intent.relationship}` : '',
          feedback
            ? `Previous attempt had issues — fix them:\n${feedback}\nValid schema columns:\n${modelSchemaText}\nPrevious invalid SQL (DO NOT repeat this SQL):\n${sql}`
            : '',
          'Return ONLY a single valid SQL statement. No markdown fences or prose.',
        ]
          .filter(Boolean)
          .join('\n');

        const genRes = await this.modelRunner.generateSql({
          messages: [
            {
              role: 'system',
              content: geckoMode
                ? `Write one valid ${options.config.engine.toUpperCase()} SQL statement using ONLY these exact tables and columns. Return SQL only.\n${dialect.promptRules}\nSchema:\n${modelSchemaText}`
                : `You are GeckoQL AI SQL Compiler targeting ${options.config.engine.toUpperCase()}.
Generate a single valid, safe, executable ${options.config.engine.toUpperCase()} SQL statement.
${dialect.promptRules}
Supported dialect functions: ${snapshot.supportedFunctions.join(', ')}.
Use ONLY exact table and column names from the schema below (unless creating/renaming objects).

Live Schema (${snapshot.targetLabel}):
${schemaText}`,
            },
            ...priorMessages,
            { role: 'user', content: promptParts },
          ],
          intent,
          engine: options.config.engine,
          modelOverride: options.modelOverride,
          providerId: options.providerId,
        });

        modelUsed = genRes.modelUsed;
        providerId = genRes.providerId;
        sql = cleanSqlFromModelOutput(genRes.text);

        // Controlled deterministic repairs before validation re-check
        const tiedFixed = preserveTiedLeaders(intent, sql);
        if (tiedFixed) sql = tiedFixed;
        const groupedFixed = repairGroupedCountSource(intent, sql, tables);
        if (groupedFixed) sql = groupedFixed;
        const whereFixed = repairMisorderedWhere(sql);
        if (whereFixed) sql = whereFixed;

        const schemaIssues = validateSqlAgainstSchema(sql, tables, intent);
        const semanticIssues = validateQuerySemantics(intent, sql);
        const combined = [...schemaIssues, ...semanticIssues];
        if (combined.length === 0) break;

        if (seenFailedSql.has(sql)) {
          combined.unshift('Your previous response repeated identical invalid SQL; produce a different corrected query.');
        }
        seenFailedSql.add(sql);
        repairAttempts++;
        feedback = combined.join('; ');
      }
    }

    stages.push({
      stage: 'sql_generation',
      label: 'SQL Generation',
      status: sql ? 'passed' : 'failed',
      durationMs: Math.round(performance.now() - genStart),
      summary: intent.unresolvedTable
        ? `Table "${intent.unresolvedTable}" does not exist in schema`
        : deterministicSql
        ? 'Compiled deterministically from QueryIR'
        : `Generated via ${modelUsed || 'model'}${repairAttempts > 0 ? ` (${repairAttempts} repair pass${repairAttempts > 1 ? 'es' : ''})` : ''}`,
      details: { modelUsed, providerId, repairAttempts },
    });

    // Stage 5: SQL Parsing
    const parseStart = performance.now();
    const parsed = parseSqlStructure(sql);
    stages.push({
      stage: 'sql_parsing',
      label: 'SQL Parsing',
      status: intent.unresolvedTable ? 'skipped' : parsed.validSyntax ? 'passed' : 'failed',
      durationMs: Math.round(performance.now() - parseStart),
      summary: intent.unresolvedTable
        ? `Skipped: unresolved table "${intent.unresolvedTable}"`
        : parsed.validSyntax
        ? `${parsed.statementType} statement referencing [${parsed.referencedTables.join(', ') || 'none'}]`
        : parsed.syntaxIssues.join('; '),
      details: { ...parsed },
    });

    // Stage 6: Schema & Semantic Validation
    const valStart = performance.now();
    const validationIssues = intent.unresolvedTable
      ? [
          `Table "${intent.unresolvedTable}" does not exist in the connected database schema.${
            tables.length > 0 ? ` Available tables: ${tables.map((t) => t.name).join(', ')}.` : ''
          }`,
        ]
      : [
          ...new Set([
            ...validateSqlAgainstSchema(sql, tables, intent),
            ...validateQuerySemantics(intent, sql),
          ]),
        ];
    stages.push({
      stage: 'schema_validation',
      label: 'Schema & Semantic Validation',
      status: validationIssues.length === 0 ? 'passed' : 'failed',
      durationMs: Math.round(performance.now() - valStart),
      summary:
        validationIssues.length === 0
          ? 'All tables, columns, joins, and constraints verified'
          : validationIssues.join('; '),
      details: { validationIssues },
    });

    // Stage 7: Dialect Optimization
    const dialectStart = performance.now();
    const originalSqlBeforeDialect = sql;
    sql = optimizeSqlForDialect(sql, options.config.engine);
    stages.push({
      stage: 'dialect_optimization',
      label: 'Dialect Optimization',
      status: 'passed',
      durationMs: Math.round(performance.now() - dialectStart),
      summary:
        sql === originalSqlBeforeDialect
          ? `Validated for ${options.config.engine.toUpperCase()} dialect`
          : `Normalized syntax for ${options.config.engine.toUpperCase()} dialect`,
    });

    // Stage 8: Security Validation
    const secStart = performance.now();
    const securityVerdict = evaluateSqlSecurity(sql, options.config.engine, { readOnly });
    stages.push({
      stage: 'security_validation',
      label: 'Security Validation',
      status: !securityVerdict.allowed
        ? 'failed'
        : securityVerdict.requiresConfirmation
        ? 'warning'
        : 'passed',
      durationMs: Math.round(performance.now() - secStart),
      summary: securityVerdict.reason
        ? securityVerdict.reason
        : securityVerdict.requiresConfirmation
        ? `Requires confirmation (${securityVerdict.statementCategory})`
        : `Safe ${securityVerdict.statementCategory} statement`,
      details: { ...securityVerdict },
    });

    // Optional Safe Preview of Affected Rows for UPDATE / DELETE
    let affectedPreview: CompilationResult['affectedPreview'];
    if (securityVerdict.previewAffectedSql && validationIssues.length === 0) {
      const previewRes = await this.dbManager
        .execute(options.config, securityVerdict.previewAffectedSql, { maxRows: 25 })
        .catch(() => null);
      if (previewRes?.success) {
        affectedPreview = {
          estimatedCount: previewRes.rowCount,
          sampleRows: previewRes.rows,
          note: 'Preview reflects current database state and may change before execution.',
        };
      }
    }

    // Stage 9: Execution Approval Gate
    const approvalStart = performance.now();
    const needsApproval =
      validationIssues.length === 0 &&
      securityVerdict.allowed &&
      securityVerdict.requiresConfirmation &&
      !options.confirmedDestructive;

    const canExecuteNow =
      autoExecute &&
      validationIssues.length === 0 &&
      securityVerdict.allowed &&
      !needsApproval;

    stages.push({
      stage: 'execution_approval',
      label: 'Execution Approval',
      status: !securityVerdict.allowed || validationIssues.length > 0
        ? 'skipped'
        : needsApproval
        ? 'awaiting_approval'
        : 'passed',
      durationMs: Math.round(performance.now() - approvalStart),
      summary: !securityVerdict.allowed
        ? securityVerdict.reason || 'Blocked by security policy'
        : validationIssues.length > 0
        ? 'Blocked due to validation errors'
        : needsApproval
        ? 'Awaiting explicit user confirmation for write/destructive SQL'
        : autoExecute
        ? 'Approved for execution'
        : 'Compiled only (dry compile)',
    });

    // Stage 10-11: Database Execution + Result Interpretation
    let result: SqlQueryResult | undefined;
    let explanation: string;
    if (canExecuteNow) {
      const execStart = performance.now();
      result = await this.dbManager.execute(options.config, sql);
      stages.push({
        stage: 'database_execution',
        label: 'Database Execution',
        status: result.success ? 'passed' : 'failed',
        durationMs: Math.round(performance.now() - execStart),
        summary: result.success
          ? `Executed in ${result.durationMs} ms (${result.rowCount} row${result.rowCount === 1 ? '' : 's'})`
          : result.error || 'Execution failed',
      });

      if (result.success && ['DDL', 'INSERT', 'UPDATE', 'DELETE'].includes(securityVerdict.statementCategory)) {
        this.schemaEngine.invalidate(options.config);
      }

      const interpStart = performance.now();
      const resultIssues = validateQueryResult(intent, result);
      explanation =
        resultIssues.length > 0
          ? `Result verification warning: ${resultIssues.join(' ')}`
          : summarizeQueryResult(options.naturalLanguage, sql, result);

      stages.push({
        stage: 'result_interpretation',
        label: 'Result Interpretation',
        status: result.success && resultIssues.length === 0 ? 'passed' : 'warning',
        durationMs: Math.round(performance.now() - interpStart),
        summary: explanation,
      });
    } else {
      stages.push({
        stage: 'database_execution',
        label: 'Database Execution',
        status: 'skipped',
        durationMs: 0,
        summary: needsApproval ? 'Paused pending confirmation' : 'Not executed',
      });
      stages.push({
        stage: 'result_interpretation',
        label: 'Result Interpretation',
        status: 'skipped',
        durationMs: 0,
        summary: 'Skipped',
      });

      explanation = !securityVerdict.allowed
        ? securityVerdict.reason || 'Blocked by execution policy.'
        : validationIssues.length > 0
        ? `Compilation validation failed: ${validationIssues.join(' ')}`
        : needsApproval
        ? `Compiled ${securityVerdict.statementCategory} statement requires explicit confirmation before execution.`
        : 'SQL compiled and validated.';
    }

    return {
      id: `cmp_${crypto.randomUUID()}`,
      naturalLanguage: options.naturalLanguage,
      engine: options.config.engine,
      intent,
      relevantTables,
      ir,
      sql,
      originalSqlBeforeDialect: originalSqlBeforeDialect !== sql ? originalSqlBeforeDialect : undefined,
      modelUsed,
      providerId,
      validationIssues,
      securityVerdict,
      stages,
      totalCompileMs: Math.round(performance.now() - compileStart),
      affectedPreview,
      result,
      explanation,
      suggestedFollowUps: suggestFollowUps(intent, result),
      repairAttempts,
    };
  }
}

export type { SqlTableSchema };

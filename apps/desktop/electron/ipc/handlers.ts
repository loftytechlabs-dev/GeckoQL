import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  GECKOQL_VERSION,
  DEFAULT_GECKO_PORT,
  DEFAULT_LLAMA_PORT,
  RoutingPolicySchema,
  SqlConnectionConfigSchema,
  getGeckoqlDatabasePath,
  getGeckoqlHomeDir,
  getGeckoqlModelsDir,
  getGeckoqlRuntimesDir,
  getGeckoqlVaultPath,
  type SavedConnectionProfile,
  type SqlConnectionConfig,
} from '@geckoql/shared';
import type { IPCEvents, IPCRoutes } from '@geckoql/protocol';
import { openGeckoqlDatabase, GeckoqlPersistenceStore } from '@geckoql/persistence';
import { CredentialVault, evaluateSqlSecurity, validateDatabaseObjectSql } from '@geckoql/security';
import { HardwareScanner } from '@geckoql/hardware';
import {
  DatabaseManager,
  discoverLocalDatabases,
  startLocalDatabaseService,
  stopLocalDatabaseService,
} from '@geckoql/db-adapters';
import { SchemaIntelligenceEngine } from '@geckoql/schema-engine';
import {
  SqlCompilerPipeline,
  analyzeQueryOptimization,
  cleanSqlFromModelOutput,
  validateQuerySemantics,
  validateSqlAgainstSchema,
} from '@geckoql/compiler';
import { ModelManager } from '@geckoql/models';
import { GeckoRuntime, LlamaRuntime } from '@geckoql/runtime-engines';
import { AdaptiveModelRouter, InferenceService, classifySqlTaskComplexity } from '@geckoql/inference';
import { SystemMonitor } from '@geckoql/monitoring';
import { PipelineRunner } from '@geckoql/pipelines';
import { GeckoValidationService } from './geckoValidation';
import {
  exportHtmlToPdfFile,
  importAnalyticalDatasetFile,
  runStudioAiAnalyze,
} from './studioHandlers';

function handle<K extends keyof IPCRoutes>(
  channel: K,
  fn: (req: IPCRoutes[K]['request']) => Promise<IPCRoutes[K]['response']>
) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, async (_event, args) => {
    return fn(args);
  });
}

export async function registerGeckoqlIpcHandlers(mainWindow: BrowserWindow): Promise<() => Promise<void>> {
  const sendEvent = <K extends keyof IPCEvents>(event: K, payload: IPCEvents[K]) => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send(event, payload);
    }
  };

  const db = await openGeckoqlDatabase(getGeckoqlDatabasePath());
  const store = new GeckoqlPersistenceStore(db);

  const vault = new CredentialVault(getGeckoqlVaultPath());
  if (safeStorage.isEncryptionAvailable()) {
    vault.setSafeStorage(safeStorage);
  }

  const customModelsDir = store.getSetting<string>('models_dir');
  const modelsDir = customModelsDir || getGeckoqlModelsDir();

  const dbManager = new DatabaseManager();
  const schemaEngine = new SchemaIntelligenceEngine(dbManager);
  const llamaRuntime = new LlamaRuntime(getGeckoqlRuntimesDir());
  const geckoRuntime = new GeckoRuntime();
  const inferenceService = new InferenceService(llamaRuntime, vault);
  const modelRouter = new AdaptiveModelRouter();
  const systemMonitor = new SystemMonitor(inferenceService, 1500);
  const modelManager = new ModelManager(store, modelsDir);
  const geckoValidation = new GeckoValidationService();

  // Restore saved external providers
  const savedProviders = store.listProviders();
  if (savedProviders.length > 0) {
    inferenceService.loadProviders(savedProviders);
  }

  const activeConnections = new Map<string, SqlConnectionConfig>();
  systemMonitor.setDatabaseMetricsProviders(
    () => activeConnections.size,
    () => dbManager.getRunningQueries().length
  );

  // Resolve credentials from vault when password isn't explicitly passed
  const resolveEffectiveConfig = (cfg: SqlConnectionConfig): SqlConnectionConfig => {
    const parsed = SqlConnectionConfigSchema.parse(cfg);
    if (!parsed.password && parsed.credentialRef) {
      const secret = vault.getSecret(parsed.credentialRef);
      if (secret !== null) {
        return { ...parsed, password: secret };
      }
    }
    return parsed;
  };

  const compiler = new SqlCompilerPipeline(dbManager, schemaEngine, {
    generateSql: async ({ messages, intent, engine, modelOverride, providerId }) => {
      let provider = inferenceService.getProvider(providerId);
      if (!providerId && provider.kind === 'local_gecko' && !geckoRuntime.isInstalled()) {
        provider = inferenceService.getProvider('local_llama');
      }
      let modelName = modelOverride || provider.modelName || 'default';

      if (provider.kind === 'local_llama' || provider.kind === 'local_gecko') {
        const policy = store.getRoutingPolicy();
        const installed = modelManager.getInstalledModels();
        const activeInst =
          provider.kind === 'local_gecko'
            ? geckoRuntime.getCurrentInstance()
            : llamaRuntime.getCurrentInstance();
        const engineRunning = activeInst?.state === 'RUNNING';
        const loadedInst = engineRunning
          ? installed.find((m) => m.name === activeInst?.modelName) || installed.find((m) => m.isLoaded)
          : undefined;

        const complexity = classifySqlTaskComplexity(intent, engine);
        const decision = modelRouter.selectModel({
          policy,
          complexity,
          installedModels: installed,
          activeInstallationId: loadedInst?.id,
        });

        if (decision.targetInstallationId && (decision.requiresModelSwitch || !engineRunning)) {
          const target = installed.find((m) => m.id === decision.targetInstallationId);
          if (target) {
            systemMonitor.log('INFO', 'Router', decision.reason);
            await startLocalModel(target.id, {
              engine: provider.kind === 'local_gecko' ? 'local_gecko' : 'local_llama',
            });
            modelName = target.name;
          }
        } else if (loadedInst) {
          modelName = loadedInst.name;
        }
      }

      const geckoTimeout = provider.kind === 'local_gecko' ? AbortSignal.timeout(90_000) : undefined;
      let res: Awaited<ReturnType<typeof inferenceService.chat>>;
      try {
        res = await inferenceService.chat({
          providerId: provider.id,
          containsSchemaContext: true,
          signal: geckoTimeout,
          request: {
            model: modelName,
            messages,
            temperature: 0.0,
            repeat_penalty: 1.0,
            max_tokens: provider.kind === 'local_gecko' ? 256 : 512,
            stream: false,
          },
        });
      } catch (error) {
        if (geckoTimeout?.aborted) {
          throw new Error('gecko.cpp took over 90 seconds to generate SQL. Try a more specific question or use a faster inference engine.');
        }
        throw error;
      }
      if (geckoTimeout?.aborted) {
        throw new Error('gecko.cpp took over 90 seconds to generate SQL. Try a more specific question or use a faster inference engine.');
      }
      return {
        text: res.choices[0]?.message?.content || '',
        modelUsed: res.model || modelName,
        providerId: provider.id,
      };
    },
  });

  const pipelineRunner = new PipelineRunner(dbManager, (connId) => {
    const active = activeConnections.get(connId);
    if (active) return active;
    const profile = store.listProfiles().find((p) => p.id === connId);
    return profile ? resolveEffectiveConfig(profile) : null;
  });

  async function startLocalModel(
    installationId: string,
    opts?: {
      engine?: 'local_llama' | 'local_gecko';
      contextSize?: number;
      threads?: number;
      gpuLayers?: number;
      lowMemoryMode?: boolean;
    }
  ) {
    const inst = modelManager.getInstalledModels().find((i) => i.id === installationId);
    if (!inst) {
      throw new Error(`Model installation "${installationId}" not found.`);
    }
    if (opts?.engine === 'local_gecko') {
      await llamaRuntime.stop();
      const instance = await geckoRuntime.start({
        instanceId: `gecko_${inst.id}`,
        modelId: inst.modelId,
        modelName: inst.name,
        modelPath: inst.localPath,
        port: DEFAULT_GECKO_PORT,
        device: process.platform === 'darwin' && process.arch === 'x64' ? 'cpu' : 'auto',
      });
      store.setLoadedInstallation(inst.id);
      sendEvent('models:updated', undefined);
      return instance;
    }
    await geckoRuntime.stop();
    const hwThreads = Math.max(2, Math.min(8, os.cpus().length - 1));
    const instance = await llamaRuntime.start({
      instanceId: `llama_${inst.id}`,
      modelId: inst.modelId,
      modelName: inst.name,
      modelPath: inst.localPath,
      port: DEFAULT_LLAMA_PORT,
      contextSize: opts?.contextSize ?? Math.min(inst.contextLength || 8192, 16384),
      gpuLayers: opts?.gpuLayers ?? 99,
      threads: opts?.threads ?? hwThreads,
      lowMemoryMode: opts?.lowMemoryMode ?? false,
    });
    store.setLoadedInstallation(inst.id);
    sendEvent('models:updated', undefined);
    return instance;
  }

  // Forward monitor & runtime events
  systemMonitor.on('sample', (sample) => sendEvent('metrics:update', sample));
  systemMonitor.on('log', (entry) => sendEvent('logs:new', entry));
  llamaRuntime.on('state-changed', ({ instance }) => sendEvent('runtime:state-changed', { instance }));
  llamaRuntime.on('log', (level, msg) => systemMonitor.log(level, 'LlamaRuntime', msg));
  systemMonitor.start();

  // --- App & Dialogs ---
  handle('app:get-info', async () => ({
    version: GECKOQL_VERSION,
    homeDir: getGeckoqlHomeDir(),
    modelsDir: modelManager.getModelsDir(),
    platform: process.platform,
  }));

  handle('app:select-directory', async ({ defaultPath }) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  handle('app:select-file', async ({ title, filters }) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Select File',
      properties: ['openFile'],
      filters,
    });
    return res.canceled ? null : res.filePaths[0];
  });

  handle('app:save-file', async ({ title, defaultName, content, filters }) => {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: title || 'Save File',
      defaultPath: defaultName,
      filters,
    });
    if (res.canceled || !res.filePath) return null;
    await fs.writeFile(res.filePath, content, 'utf8');
    return res.filePath;
  });

  handle('app:open-external', async ({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      await shell.openExternal(url);
    }
  });

  // --- Hardware & Monitoring ---
  handle('hardware:scan', async () => HardwareScanner.scan());
  handle('metrics:current', async () => systemMonitor.getCurrentSample());
  handle('logs:list', async ({ limit }) => systemMonitor.getLogs(limit));
  handle('logs:clear', async () => {
    systemMonitor.clearLogs();
    return true;
  });

  // --- Database Connectivity & Execution ---
  handle('db:discover', async () => discoverLocalDatabases());

  handle('db:connect', async (rawConfig) => {
    const config = resolveEffectiveConfig(rawConfig);
    const res = await dbManager.connect(config);
    if (res.connected) {
      const connId = res.connectionId || schemaEngine.getConnectionKey(config);
      activeConnections.set(connId, { ...config, id: connId });
      if (config.id) store.touchProfileConnected(config.id);
      schemaEngine.invalidate(config);
      systemMonitor.log('INFO', 'Database', `Connected to ${res.targetLabel} (${res.engine})`);
    } else {
      systemMonitor.log('WARN', 'Database', `Connection failed for ${config.engine}: ${res.error}`);
    }
    return res;
  });

  handle('db:disconnect', async ({ connectionId }) => {
    activeConnections.delete(connectionId);
    return true;
  });

  handle('db:list-profiles', async () => store.listProfiles());

  handle('db:save-profile', async ({ config }) => {
    const parsed = SqlConnectionConfigSchema.parse(config);
    const id = parsed.id || `conn_${crypto.randomUUID()}`;
    const credRef = parsed.credentialRef || (parsed.password ? `db_cred_${id}` : undefined);
    if (parsed.password && credRef) {
      vault.setSecret(credRef, parsed.password);
    }
    const existing = store.listProfiles().find((p) => p.id === id);
    const now = Date.now();
    const profile: SavedConnectionProfile = {
      id,
      name:
        parsed.name ||
        (parsed.filePath ? path.basename(parsed.filePath) : `${parsed.database || parsed.engine} @ ${parsed.host || 'localhost'}`),
      engine: parsed.engine,
      host: parsed.host,
      port: parsed.port,
      database: parsed.database,
      schema: parsed.schema,
      username: parsed.username,
      credentialRef: credRef,
      filePath: parsed.filePath,
      ssl: parsed.ssl,
      readOnlyDefault: parsed.readOnlyDefault ?? true,
      timeoutMs: parsed.timeoutMs ?? 20000,
      maxRows: parsed.maxRows ?? 5000,
      lastConnectedAt: existing?.lastConnectedAt,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    return store.upsertProfile(profile);
  });

  handle('db:delete-profile', async ({ id }) => {
    const existing = store.listProfiles().find((p) => p.id === id);
    if (existing?.credentialRef) vault.deleteSecret(existing.credentialRef);
    return store.deleteProfile(id);
  });

  handle('db:get-schema', async ({ config, forceRefresh }) => {
    return schemaEngine.getSchema(resolveEffectiveConfig(config), Boolean(forceRefresh));
  });

  handle('db:inspect-sql', async ({ sql, engine, readOnly }) => {
    return evaluateSqlSecurity(sql, engine, { readOnly });
  });

  handle('db:execute-object', async ({ config, sql, kind, readOnly, confirmed }) => {
    const effective = resolveEffectiveConfig(config);
    const reason = readOnly ? 'Turn off read-only mode before creating a database object.'
      : !confirmed ? 'Confirm the reviewed definition before creating it.'
      : validateDatabaseObjectSql(sql, kind, effective.engine);
    if (reason) return { success: false, columns: [], rows: [], rowCount: 0, durationMs: 0, statementCategory: 'DDL', error: reason, errorClassification: 'policy' };
    const result = await dbManager.execute(effective, sql);
    store.addAuditLog({ id: `aud_${crypto.randomUUID()}`, timestamp: Date.now(), connectionId: effective.id, engine: effective.engine, sql, statementCategory: 'DDL', decision: 'confirmed', affectedRows: result.rowCount });
    return result;
  });

  handle('db:execute', async ({ config, query, params, readOnly, confirmedDestructive, queryId }) => {
    const effective = resolveEffectiveConfig(config);
    const enforceReadOnly = readOnly ?? effective.readOnlyDefault ?? true;
    const verdict = evaluateSqlSecurity(query, effective.engine, { readOnly: enforceReadOnly });

    if (!verdict.allowed) {
      store.addAuditLog({
        id: `aud_${crypto.randomUUID()}`,
        timestamp: Date.now(),
        connectionId: effective.id,
        engine: effective.engine,
        sql: query,
        statementCategory: verdict.statementCategory,
        decision: verdict.readOnlyModeBlocked ? 'blocked_readonly' : 'blocked_policy',
        reason: verdict.reason,
      });
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: 0,
        statementCategory: verdict.statementCategory,
        error: verdict.reason || 'Blocked by GeckoQL security policy.',
        errorClassification: 'policy',
      };
    }

    if (verdict.requiresConfirmation && !confirmedDestructive) {
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: 0,
        statementCategory: verdict.statementCategory,
        error: `Confirmation required before executing ${verdict.statementCategory} statement.`,
        errorClassification: 'policy',
      };
    }

    const res = await dbManager.execute(effective, query, { params, queryId });
    store.addAuditLog({
      id: `aud_${crypto.randomUUID()}`,
      timestamp: Date.now(),
      connectionId: effective.id,
      engine: effective.engine,
      sql: query,
      statementCategory: verdict.statementCategory,
      decision: verdict.requiresConfirmation ? 'confirmed' : 'allowed',
      affectedRows: res.rowCount,
    });

    if (res.success && ['DDL', 'INSERT', 'UPDATE', 'DELETE'].includes(verdict.statementCategory)) {
      schemaEngine.invalidate(effective);
    }

    return res;
  });

  handle('db:cancel', async ({ queryId }) => dbManager.cancelQuery(queryId));
  handle('db:running-queries', async () => dbManager.getRunningQueries());
  handle('db:explain', async ({ config, query }) => dbManager.explain(resolveEffectiveConfig(config), query));

  handle('db:preview-affected', async ({ config, sql }) => {
    const effective = resolveEffectiveConfig(config);
    const verdict = evaluateSqlSecurity(sql, effective.engine, { readOnly: false });
    if (!verdict.previewAffectedSql) {
      return {
        sampleRows: [],
        note: 'Row preview is only available for single-table UPDATE or DELETE statements.',
      };
    }
    const res = await dbManager.execute(effective, verdict.previewAffectedSql, { maxRows: 25 });
    return {
      estimatedCount: res.success ? res.rowCount : undefined,
      sampleRows: res.success ? res.rows : [],
      note: 'Preview reflects current database state and may change before execution.',
    };
  });

  handle('db:begin-tx', async ({ config }) => {
    const txId = await dbManager.beginTransaction(resolveEffectiveConfig(config));
    return { txId };
  });
  handle('db:commit-tx', async ({ txId }) => dbManager.commitTransaction(txId));
  handle('db:rollback-tx', async ({ txId }) => dbManager.rollbackTransaction(txId));
  handle('db:start-local-service', async ({ engine }) => startLocalDatabaseService(engine));
  handle('db:stop-local-service', async ({ engine }) => stopLocalDatabaseService(engine));

  // --- AI SQL Compiler & Optimization ---
  handle('compiler:compile', async (req) => {
    const effective = resolveEffectiveConfig(req.config);
    const compiled = await compiler.compile({ ...req, config: effective });
    if (compiled.sql) {
      store.addHistory({
        id: `hist_${crypto.randomUUID()}`,
        connectionId: effective.id,
        connectionLabel: compiled.relevantTables.length ? effective.name || effective.database || effective.engine : effective.engine,
        engine: effective.engine,
        naturalLanguage: req.naturalLanguage,
        sql: compiled.sql,
        validationStatus:
          compiled.validationIssues.length > 0
            ? 'rejected'
            : compiled.repairAttempts > 0
            ? 'repaired'
            : 'valid',
        executionStatus: compiled.result
          ? compiled.result.success
            ? 'success'
            : 'error'
          : compiled.securityVerdict.allowed
          ? 'cancelled'
          : 'blocked',
        durationMs: compiled.result?.durationMs ?? compiled.totalCompileMs,
        rowCount: compiled.result?.rowCount ?? 0,
        modelUsed: compiled.modelUsed,
        errorMessage: compiled.result?.error,
        createdAt: Date.now(),
      });
    }
    return compiled;
  });

  handle('compiler:fix-sql', async ({ config, question, failedSql, errorMessage, modelOverride, providerId }) => {
    const effective = resolveEffectiveConfig(config);
    const snapshot = await schemaEngine.getSchema(effective);
    const schemaText = snapshot.tables
      .slice(0, 20)
      .map((t) => `${t.name} (${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')})`)
      .join('\n');

    const provider = inferenceService.getProvider(providerId);
    const modelName = modelOverride || provider.modelName || llamaRuntime.getCurrentInstance()?.modelName || 'default';
    const res = await inferenceService.chat({
      providerId: provider.id,
      containsSchemaContext: true,
      request: {
        model: modelName,
        messages: [
          {
            role: 'system',
            content: `Repair the failed ${effective.engine.toUpperCase()} SQL statement. Output JSON: {"sql": "...", "explanation": "..."}.\nSchema:\n${schemaText}`,
          },
          {
            role: 'user',
            content: `Original question: ${question}\nFailed SQL: ${failedSql}\nDatabase error: ${errorMessage}`,
          },
        ],
        temperature: 0.0,
        repeat_penalty: 1.0,
        max_tokens: 400,
      },
    });
    const raw = res.choices[0]?.message?.content || '';
    let explanation: string | undefined;
    try {
      const parsed = JSON.parse(raw.replace(/^```(?:json)?|```$/gi, '').trim());
      if (parsed.explanation) explanation = String(parsed.explanation);
    } catch {}
    const fixedSql = cleanSqlFromModelOutput(raw);
    const issues = [
      ...validateSqlAgainstSchema(fixedSql, snapshot.tables),
      ...validateQuerySemantics(
        {
          kind: 'retrieve',
          operation: 'list',
          filterValues: [],
          numericFilters: [],
          tieAware: false,
        },
        fixedSql
      ),
    ];
    return { fixedSql, explanation, validationIssues: issues };
  });

  handle('compiler:explain-sql', async ({ config, sql, providerId }) => {
    const effective = resolveEffectiveConfig(config);
    const provider = inferenceService.getProvider(providerId);
    const modelName = provider.modelName || llamaRuntime.getCurrentInstance()?.modelName || 'default';
    const res = await inferenceService.chat({
      providerId: provider.id,
      containsSchemaContext: true,
      request: {
        model: modelName,
        messages: [
          {
            role: 'system',
            content: `Explain this ${effective.engine.toUpperCase()} SQL query concisely in 2-4 sentences, mentioning tables, joins, filters, and performance considerations.`,
          },
          { role: 'user', content: sql },
        ],
        temperature: 0.2,
        max_tokens: 260,
      },
    });
    return { explanation: res.choices[0]?.message?.content || 'No explanation generated.' };
  });

  handle('compiler:optimize-sql', async ({ config, sql }) => {
    const effective = resolveEffectiveConfig(config);
    const snapshot = await schemaEngine.getSchema(effective);
    const explain = await dbManager.explain(effective, sql);
    const recommendations = analyzeQueryOptimization(sql, effective.engine, explain, snapshot.tables);
    return { explain, recommendations };
  });

  // --- Models, Downloads & Local Runtime ---
  handle('models:list-catalog', async () => modelManager.getAvailableModels());
  handle('models:list-installed', async () => modelManager.getInstalledModels());
  handle('models:search-hf', async ({ query, limit }) => modelManager.searchHuggingFace(query, limit));

  handle('models:download', async ({ modelId, variantId, downloadUrl, name, sizeBytes }) => {
    const downloadId = modelManager.startDownload({
      modelId,
      variantId,
      downloadUrl,
      name,
      sizeBytes,
      onProgress: (p) => {
        sendEvent('download:progress', p);
        if (p.status === 'completed') sendEvent('models:updated', undefined);
      },
    });
    return { downloadId };
  });

  handle('models:pause-download', async ({ downloadId }) => modelManager.pauseDownload(downloadId));
  handle('models:cancel-download', async ({ downloadId }) => modelManager.cancelDownload(downloadId));
  handle('models:active-downloads', async () => modelManager.getActiveDownloads());

  handle('models:import-gguf', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Local GGUF Model',
      properties: ['openFile'],
      filters: [{ name: 'GGUF Models', extensions: ['gguf'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const inst = modelManager.importLocalGguf(res.filePaths[0]);
    sendEvent('models:updated', undefined);
    return inst;
  });

  handle('models:delete', async ({ installationId }) => {
    const ok = modelManager.deleteInstallation(installationId);
    sendEvent('models:updated', undefined);
    return ok;
  });

  handle('models:set-storage-dir', async ({ dir }) => {
    store.setSetting('models_dir', dir);
    const updated = modelManager.setModelsDir(dir);
    sendEvent('models:updated', undefined);
    return updated;
  });

  handle('models:record-capability', async ({ installationId, capability, verified, score, tokensPerSec }) => {
    const updated = modelManager.recordCapabilityVerification(
      installationId,
      capability,
      verified,
      score,
      tokensPerSec
    );
    sendEvent('models:updated', undefined);
    return updated;
  });

  handle('runtime:status', async () => {
    const geckoBin = geckoRuntime.findBinary();
    const llamaInstalled = await llamaRuntime.isInstalled();
    return {
      binaryInstalled: Boolean(geckoBin) || llamaInstalled,
      binaryPath: geckoBin || (await llamaRuntime.getBinaryPath()),
      instance: geckoRuntime.getCurrentInstance() || llamaRuntime.getCurrentInstance(),
    };
  });

  handle('runtime:install', async () => llamaRuntime.install());
  handle('runtime:start', async ({ installationId, engine, contextSize, threads, gpuLayers, lowMemoryMode }) => {
    const chosenEngine =
      engine || (geckoRuntime.isInstalled() ? 'local_gecko' : 'local_llama');
    return startLocalModel(installationId, { engine: chosenEngine, contextSize, threads, gpuLayers, lowMemoryMode });
  });
  handle('runtime:stop', async () => {
    await llamaRuntime.stop();
    await geckoRuntime.stop();
    store.setLoadedInstallation(null);
    sendEvent('models:updated', undefined);
    return true;
  });

  handle('inference:chat', async ({ request, providerId, containsSchemaContext, requestId }) => {
    if (request.stream) {
      let full = '';
      let lastChunk: any = null;
      const start = Date.now();
      let firstTok: number | null = null;
      let tokenCount = 0;

      for await (const chunk of inferenceService.chatStream({
        request,
        providerId,
        containsSchemaContext,
        requestId,
      })) {
        lastChunk = chunk;
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) {
          if (!firstTok) firstTok = Date.now();
          full += delta;
          tokenCount++;
        }
        sendEvent('inference:chunk', { requestId: requestId || chunk.id, chunk });
      }
      const totalMs = Math.max(1, Date.now() - start);
      const ttft = firstTok ? firstTok - start : totalMs;
      const genSec = Math.max(0.01, (Date.now() - (firstTok || start)) / 1000);
      return {
        id: requestId || lastChunk?.id || 'dx-stream',
        object: 'chat.completion',
        created: Math.floor(start / 1000),
        model: lastChunk?.model || request.model,
        choices: [{ index: 0, message: { role: 'assistant', content: full }, finish_reason: 'stop' }],
        timings: {
          promptMs: ttft,
          predictedMs: totalMs - ttft,
          timeToFirstTokenMs: ttft,
          tokensPerSecond: tokenCount > 0 ? parseFloat((tokenCount / genSec).toFixed(1)) : 0,
        },
      };
    }
    return inferenceService.chat({ request, providerId, containsSchemaContext, requestId });
  });

  handle('inference:abort', async ({ requestId }) => inferenceService.abortRequest(requestId));

  // --- Providers & Routing ---
  handle('providers:list', async () => inferenceService.listProviders());
  handle('providers:save', async ({ provider, apiKey }) => {
    const credRef = provider.credentialRef || (apiKey ? `prov_cred_${provider.id}` : undefined);
    if (apiKey && credRef) vault.setSecret(credRef, apiKey);
    const saved = store.upsertProvider({
      ...provider,
      credentialRef: credRef,
      hasApiKey: Boolean(credRef && vault.hasSecret(credRef)),
      updatedAt: Date.now(),
    });
    inferenceService.loadProviders(store.listProviders());
    return saved;
  });
  handle('providers:delete', async ({ id }) => {
    const existing = store.listProviders().find((p) => p.id === id);
    if (existing?.credentialRef) vault.deleteSecret(existing.credentialRef);
    const ok = store.deleteProvider(id);
    inferenceService.loadProviders(store.listProviders());
    return ok;
  });
  handle('providers:test', async ({ id }) => {
    const prov = inferenceService.getProvider(id);
    return inferenceService.testProvider(prov);
  });
  handle('routing:get', async () => store.getRoutingPolicy());
  handle('routing:set', async (policy) => {
    const valid = RoutingPolicySchema.parse(policy);
    store.setSetting('routing_policy', valid);
    return valid;
  });

  // --- History, Scripts, Sessions, Workspaces, Charts, Pipelines, Audit ---
  handle('history:list', async (opts) => store.listHistory(opts));
  handle('history:add', async (entry) => store.addHistory(entry));
  handle('history:toggle-pin', async ({ id, field }) => store.toggleHistoryPin(id, field));
  handle('history:delete', async (opts) => store.deleteHistory(opts));
  handle('scripts:list', async () => store.listScripts());
  handle('scripts:save', async (s) => store.saveScript(s));
  handle('scripts:delete', async ({ id }) => store.deleteScript(id));
  handle('sessions:list', async () => store.listSessions());
  handle('sessions:save', async (s) => store.saveSession(s));
  handle('sessions:delete', async ({ id }) => store.deleteSession(id));
  handle('workspaces:list', async () => store.listWorkspaces());
  handle('workspaces:save', async (w) => store.saveWorkspace(w));
  handle('workspaces:delete', async ({ id }) => store.deleteWorkspace(id));
  handle('charts:list', async () => store.listCharts());
  handle('charts:save', async (c) => store.saveChart(c));
  handle('charts:delete', async ({ id }) => store.deleteChart(id));
  handle('pipelines:list', async () => store.listPipelines());
  handle('pipelines:save', async (p) => store.savePipeline(p));
  handle('pipelines:delete', async ({ id }) => store.deletePipeline(id));
  handle('pipelines:run', async ({ pipeline, dryRun, approvedDestructive }) =>
    pipelineRunner.run(pipeline, { dryRun, approvedDestructive })
  );
  handle('pipelines:cancel', async ({ runId }) => pipelineRunner.cancelRun(runId));
  handle('audit:list', async ({ limit }) => store.listAuditLogs(limit));

  handle('settings:get-all', async () => store.getAllSettings());
  handle('settings:set', async ({ key, value }) => {
    store.setSetting(key, value);
    return true;
  });

  handle('data:import-preview', async ({ filePath }) => {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.sql') {
      const sqlText = await fs.readFile(filePath, 'utf8');
      return { format: 'sql' as const, columns: [], rows: [], sqlText, totalRows: 0 };
    }
    if (ext === '.json') {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      const columns = rows[0] ? Object.keys(rows[0]) : [];
      return { format: 'json' as const, columns, rows: rows.slice(0, 100), totalRows: rows.length };
    }
    if (ext === '.xlsx' || ext === '.xls') {
      const buf = await fs.readFile(filePath);
      const wb = XLSX.read(buf, { type: 'buffer' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = ws ? XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: null }) : [];
      const columns = rows[0] ? Object.keys(rows[0]) : [];
      return { format: 'xlsx' as const, columns, rows: rows.slice(0, 100), totalRows: rows.length };
    }
    const text = await fs.readFile(filePath, 'utf8');
    const parsed = Papa.parse<Record<string, unknown>>(text, { header: true, skipEmptyLines: true, dynamicTyping: true });
    const rows = parsed.data;
    const columns = parsed.meta.fields || (rows[0] ? Object.keys(rows[0]) : []);
    return { format: 'csv' as const, columns, rows: rows.slice(0, 100), totalRows: rows.length };
  });

  // --- Gecko Engine Validation Dashboard ---
  handle('gecko:validation-snapshot', async () => geckoValidation.getSnapshot());
  handle('gecko:run-validation-suite', async ({ suite }) => geckoValidation.runSuite(suite));
  handle('gecko:export-validation-report', async ({ format, snapshot }) => {
    const extMap = { json: 'json', csv: 'csv', html: 'html' } as const;
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export gecko.cpp Validation Report',
      defaultPath: `gecko-cpp-validation-report.${extMap[format]}`,
      filters: [{ name: format.toUpperCase(), extensions: [extMap[format]] }],
    });
    if (res.canceled || !res.filePath) return { savedPath: null };
    const content = geckoValidation.formatReport(format, snapshot);
    await fs.writeFile(res.filePath, content, 'utf8');
    return { savedPath: res.filePath };
  });

  // --- Next-Generation Visual Analytics Studio ---
  handle('studio:list-dashboards', async () => store.listStudioDashboards());
  handle('studio:save-dashboard', async ({ project, versionLabel }) => {
    store.saveStudioDashboard(project.id, project.name, project, versionLabel);
    return true;
  });
  handle('studio:delete-dashboard', async ({ id }) => store.deleteStudioDashboard(id));
  handle('studio:list-versions', async ({ dashboardId }) => store.listStudioVersions(dashboardId));
  handle('studio:list-semantic', async () => store.listStudioSemanticModels());
  handle('studio:save-semantic', async (model) => {
    store.saveStudioSemanticModel(model);
    return true;
  });
  handle('studio:list-datasets', async () => store.listStudioDatasets());
  handle('studio:save-dataset', async (d) => {
    store.saveStudioDataset(d);
    return true;
  });
  handle('studio:delete-dataset', async ({ id }) => store.deleteStudioDataset(id));
  handle('studio:import-dataset', async ({ filePath }) => {
    let targetPath = filePath;
    if (!targetPath) {
      const pick = await dialog.showOpenDialog(mainWindow, {
        title: 'Import Analytical Dataset (CSV, Excel, JSON, Parquet)',
        properties: ['openFile'],
        filters: [{ name: 'Datasets', extensions: ['csv', 'xlsx', 'xls', 'json', 'parquet'] }],
      });
      if (pick.canceled || !pick.filePaths[0]) return null;
      targetPath = pick.filePaths[0];
    }
    const ds = await importAnalyticalDatasetFile(targetPath);
    store.saveStudioDataset({ ...ds, prepSteps: [] });
    return ds;
  });
  handle('studio:list-assets', async ({ kind }) => store.listStudioAssets(kind));
  handle('studio:save-asset', async ({ id, kind, name, payload }) => {
    store.saveStudioAsset(id, kind, name, payload);
    return true;
  });
  handle('studio:delete-asset', async ({ id }) => store.deleteStudioAsset(id));
  handle('studio:export-binary', async ({ defaultName, base64Data, filters }) => {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Visualization / Report',
      defaultPath: defaultName,
      filters,
    });
    if (res.canceled || !res.filePath) return null;
    await fs.writeFile(res.filePath, Buffer.from(base64Data, 'base64'));
    return res.filePath;
  });
  handle('studio:export-pdf', async ({ defaultName, htmlContent }) => {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export PDF Report',
      defaultPath: defaultName,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return null;
    await exportHtmlToPdfFile(htmlContent, res.filePath);
    return res.filePath;
  });
  handle('studio:ai-analyze', async (req) =>
    runStudioAiAnalyze({
      ...req,
      compiler,
      dbManager,
      inferenceService,
      resolveEffectiveConfig,
    })
  );

  return async () => {
    systemMonitor.stop();
    await llamaRuntime.stop();
    db.close();
  };
}

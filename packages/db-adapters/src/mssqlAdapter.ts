import type {
  DatabaseCapabilities,
  ExplainPlanResult,
  SqlConnectResult,
  SqlConnectionConfig,
  SqlQueryResult,
  SqlTableSchema,
} from '@geckoql/shared';
import { classifySqlStatement } from '@geckoql/security';
import { classifyConnectError, classifyDbError, type DatabaseAdapter, type ExecuteQueryOptions } from './adapter.js';
import { commandExists, execFilePromise } from './processExec.js';

export class MssqlAdapter implements DatabaseAdapter {
  public readonly engine = 'mssql' as const;

  public getCapabilities(): DatabaseCapabilities {
    return {
      transactions: false,
      explain: true,
      cancellation: true,
      parameterized: false,
      ssl: true,
      ddl: true,
      storedProcedures: true,
      triggers: true,
      schemaSwitch: true,
      unsupportedNotes: ['SQL Server adapter requires `sqlcmd` CLI installed on PATH; multi-step stateful transactions are unavailable over single-shot sqlcmd.'],
    };
  }

  private buildArgs(config: SqlConnectionConfig, query: string): string[] {
    const server = config.port ? `${config.host || '127.0.0.1'},${config.port}` : config.host || '127.0.0.1';
    const args = ['-S', server, '-s', '\t', '-W', '-k', '1', '-h', '0', '-Q', query];
    if (config.database) args.push('-d', config.database);
    if (config.username) args.push('-U', config.username);
    if (config.password) args.push('-P', config.password);
    if (!config.username) args.push('-E');
    if (config.ssl?.enabled && config.ssl.rejectUnauthorized === false) args.push('-C');
    return args;
  }

  public async connect(config: SqlConnectionConfig): Promise<SqlConnectResult> {
    try {
      const hasSqlCmd = await commandExists('sqlcmd');
      if (!hasSqlCmd) {
        return {
          connected: false,
          engine: 'mssql',
          targetLabel: `${config.database || 'master'} @ ${config.host || '127.0.0.1'}`,
          tables: [],
          capabilities: this.getCapabilities(),
          error: 'Microsoft SQL Server `sqlcmd` CLI is not installed on this machine.',
          errorClassification: 'driver_missing',
        };
      }

      const verRes = await execFilePromise('sqlcmd', this.buildArgs(config, 'SET NOCOUNT ON; SELECT @@VERSION;'));
      if (verRes.exitCode !== 0) {
        throw new Error(verRes.stderr.trim() || verRes.stdout.trim() || 'Could not connect to SQL Server.');
      }

      const schemaSql = `
        SET NOCOUNT ON;
        SELECT t.TABLE_SCHEMA, t.TABLE_NAME, t.TABLE_TYPE, c.COLUMN_NAME, c.DATA_TYPE, c.IS_NULLABLE
        FROM INFORMATION_SCHEMA.TABLES t
        JOIN INFORMATION_SCHEMA.COLUMNS c ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
        ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME, c.ORDINAL_POSITION;
      `;
      const schemaRes = await execFilePromise('sqlcmd', this.buildArgs(config, schemaSql));
      const tableMap = new Map<string, SqlTableSchema>();

      for (const line of schemaRes.stdout.split(/\r?\n/).filter(Boolean)) {
        const [schema, name, ttype, colName, dataType, nullable] = line.split('\t');
        if (!name || !colName) continue;
        const key = `${schema}.${name}`;
        if (!tableMap.has(key)) {
          tableMap.set(key, {
            name,
            schema,
            type: ttype?.toLowerCase().includes('view') ? 'view' : 'table',
            columns: [],
            foreignKeys: [],
            indexes: [],
          });
        }
        tableMap.get(key)!.columns.push({
          name: colName,
          type: dataType || 'nvarchar',
          nullable: nullable === 'YES',
        });
      }

      return {
        connected: true,
        connectionId: config.id || `mssql:${config.host || '127.0.0.1'}:${config.port || 1433}/${config.database || 'master'}`,
        engine: 'mssql',
        targetLabel: `${config.database || 'master'} @ ${config.host || '127.0.0.1'}`,
        tables: Array.from(tableMap.values()),
        capabilities: this.getCapabilities(),
        version: verRes.stdout.trim().split(/\r?\n/)[0],
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      return {
        connected: false,
        engine: 'mssql',
        targetLabel: `${config.database || 'master'} @ ${config.host || '127.0.0.1'}`,
        tables: [],
        error: msg,
        errorClassification: classifyConnectError(msg),
      };
    }
  }

  public async execute(
    config: SqlConnectionConfig,
    query: string,
    options?: ExecuteQueryOptions
  ): Promise<SqlQueryResult> {
    const start = Date.now();
    const category = classifySqlStatement(query);
    if (!(await commandExists('sqlcmd'))) {
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: Date.now() - start,
        statementCategory: category,
        error: 'Microsoft SQL Server `sqlcmd` CLI is not installed on this machine.',
        errorClassification: 'connection',
      };
    }

    const server = config.port ? `${config.host || '127.0.0.1'},${config.port}` : config.host || '127.0.0.1';
    const args = ['-S', server, '-s', '\t', '-W', '-k', '1', '-Q', `SET NOCOUNT OFF; ${query}`];
    if (config.database) args.push('-d', config.database);
    if (config.username) args.push('-U', config.username);
    if (config.password) args.push('-P', config.password);
    if (!config.username) args.push('-E');

    const res = await execFilePromise('sqlcmd', args, undefined, undefined, options?.timeoutMs ?? 20000, options?.signal);
    if (res.exitCode !== 0) {
      const msg = res.stderr.trim() || res.stdout.trim() || 'SQL Server query failed.';
      return {
        success: false,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: Date.now() - start,
        statementCategory: category,
        error: msg,
        errorClassification: classifyDbError(msg),
      };
    }

    const lines = res.stdout.split(/\r?\n/).map((l) => l.replace(/\r$/, '')).filter(Boolean);
    if (lines.length < 2) {
      return {
        success: true,
        columns: [],
        rows: [],
        rowCount: 0,
        durationMs: Date.now() - start,
        statementCategory: category,
        message: res.stdout.trim() || `${category} executed successfully.`,
      };
    }

    const columns = lines[0].split('\t');
    const dataLines = lines[1]?.startsWith('---') ? lines.slice(2) : lines.slice(1);
    const rows = dataLines
      .filter((l) => !/^\(\d+\s+rows?\s+affected\)$/i.test(l.trim()))
      .map((line) => {
        const cells = line.split('\t');
        const row: Record<string, unknown> = {};
        columns.forEach((col, i) => {
          row[col] = cells[i] === 'NULL' ? null : cells[i];
        });
        return row;
      });

    return {
      success: true,
      columns,
      rows,
      rowCount: rows.length,
      durationMs: Date.now() - start,
      statementCategory: category,
    };
  }

  public async explain(config: SqlConnectionConfig, query: string): Promise<ExplainPlanResult> {
    const start = Date.now();
    const res = await this.execute(config, `SET SHOWPLAN_TEXT ON;\nGO\n${query}\nGO\nSET SHOWPLAN_TEXT OFF;`);
    return {
      supported: true,
      engine: 'mssql',
      rawPlan: res.error || res.rows.map((r) => Object.values(r).join(' ')).join('\n'),
      nodes: [],
      warnings: [],
      durationMs: Date.now() - start,
      error: res.error,
    };
  }
}

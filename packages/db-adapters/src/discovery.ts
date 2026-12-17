import * as fs from 'node:fs/promises';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import type { DiscoveredDatabase } from '@geckoql/shared';
import { commandExists, execFilePromise } from './processExec.js';

function checkTcpPort(host: string, port: number, timeoutMs = 350): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => finish(true));
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
    socket.connect(port, host);
  });
}

async function scanDatabaseFiles(dirs: string[]): Promise<DiscoveredDatabase[]> {
  const seen = new Set<string>();
  const found: DiscoveredDatabase[] = [];
  const sqliteExts = new Set(['.sqlite', '.sqlite3', '.db']);
  const duckExts = new Set(['.duckdb', '.ddb']);
  const excludedNames = new Set(['geckoql.sqlite', 'local-ai.sqlite', 'zaylo_conversations.db', 'sql-playground.db']);

  async function walk(dir: string, depth: number) {
    if (depth > 2) return;
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        if (['node_modules', 'dist', 'release', 'Library', 'LocalAIServer'].includes(entry.name)) continue;

        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full, depth + 1);
        } else if (entry.isFile()) {
          const lower = entry.name.toLowerCase();
          if (excludedNames.has(lower) || lower.includes('zaylo') || lower.includes('local-ai') || lower.includes('loftydb')) {
            continue;
          }
          const ext = path.extname(entry.name).toLowerCase();
          if ((sqliteExts.has(ext) || duckExts.has(ext)) && !seen.has(full)) {
            seen.add(full);
            try {
              const st = await fs.stat(full);
              if (st.size < 16) continue;
              if (sqliteExts.has(ext)) {
                const fh = await fs.open(full, 'r');
                const buf = Buffer.alloc(16);
                await fh.read(buf, 0, 16, 0);
                await fh.close();
                if (!buf.toString('utf8').startsWith('SQLite format 3')) continue;
              }
              found.push({
                id: `${duckExts.has(ext) ? 'duckdb' : 'sqlite'}:${full}`,
                name: entry.name,
                engine: duckExts.has(ext) ? 'duckdb' : 'sqlite',
                source: full,
                status: 'file',
                filePath: full,
                sizeBytes: st.size,
                driverAvailable: true,
              });
            } catch {}
          }
        }
      }
    } catch {}
  }

  await Promise.all(dirs.map((d) => walk(d, 0)));
  return found.slice(0, 30);
}

export async function isPostgresReachable(): Promise<boolean> {
  const [tcp4, tcp6] = await Promise.all([checkTcpPort('127.0.0.1', 5432), checkTcpPort('::1', 5432)]);
  return tcp4 || tcp6;
}

export async function isMysqlReachable(): Promise<boolean> {
  const [tcp4, tcp6, sockOk] = await Promise.all([
    checkTcpPort('127.0.0.1', 3306),
    checkTcpPort('::1', 3306),
    fs.access('/tmp/mysql.sock').then(() => true).catch(() => false),
  ]);
  return tcp4 || tcp6 || sockOk;
}

export async function discoverLocalDatabases(): Promise<DiscoveredDatabase[]> {
  const home = os.homedir();
  const scanDirs = [
    path.join(home, 'Desktop'),
    path.join(home, 'Documents'),
    path.join(home, 'Downloads'),
    process.cwd(),
  ];

  const [pgOnline, mysqlOnline, mssqlOnline, loftyOnline, hasPsql, hasMysql, hasMariadb, hasDuckdb, hasSqlcmd, brewRes, dbFiles] =
    await Promise.all([
      isPostgresReachable(),
      isMysqlReachable(),
      checkTcpPort('127.0.0.1', 1433),
      checkTcpPort('127.0.0.1', 8090),
      commandExists('psql'),
      commandExists('mysql'),
      commandExists('mariadb'),
      commandExists('duckdb'),
      commandExists('sqlcmd'),
      execFilePromise('brew', ['services', 'list'], undefined, undefined, 2500),
      scanDatabaseFiles(scanDirs),
    ]);

  const brewLines = brewRes.exitCode === 0 ? brewRes.stdout.split(/\r?\n/) : [];
  const mariaBrewLine = brewLines.find((l) => l.toLowerCase().includes('mariadb'));
  const mariaRunning = Boolean(mariaBrewLine && mariaBrewLine.includes('started'));

  const discovered: DiscoveredDatabase[] = [];

  if (pgOnline || hasPsql) {
    discovered.push({
      id: 'postgres:127.0.0.1:5432',
      name: 'PostgreSQL Local',
      engine: 'postgres',
      source: '127.0.0.1:5432',
      status: pgOnline ? 'online' : 'available',
      host: '127.0.0.1',
      port: 5432,
      database: 'postgres',
      defaultUser: os.userInfo().username || 'postgres',
      driverAvailable: true,
    });
  }

  if (mysqlOnline || hasMysql) {
    discovered.push({
      id: 'mysql:127.0.0.1:3306',
      name: 'MySQL Local',
      engine: 'mysql',
      source: '127.0.0.1:3306',
      status: mysqlOnline && !mariaRunning ? 'online' : 'available',
      host: '127.0.0.1',
      port: 3306,
      database: 'mysql',
      defaultUser: 'root',
      driverAvailable: true,
    });
  }

  if (hasMariadb || mariaBrewLine) {
    discovered.push({
      id: 'mariadb:127.0.0.1:3306',
      name: 'MariaDB Local',
      engine: 'mariadb',
      source: '127.0.0.1:3306',
      status: mariaRunning || (mysqlOnline && !hasMysql) ? 'online' : 'available',
      host: '127.0.0.1',
      port: 3306,
      database: 'mysql',
      defaultUser: 'root',
      driverAvailable: true,
    });
  }

  if (mssqlOnline || hasSqlcmd) {
    discovered.push({
      id: 'mssql:127.0.0.1:1433',
      name: 'SQL Server Local',
      engine: 'mssql',
      source: '127.0.0.1:1433',
      status: mssqlOnline ? 'online' : 'available',
      host: '127.0.0.1',
      port: 1433,
      database: 'master',
      defaultUser: 'sa',
      driverAvailable: hasSqlcmd,
      note: hasSqlcmd ? undefined : 'sqlcmd CLI not found on PATH',
    });
  }

  if (loftyOnline) {
    discovered.push({
      id: 'loftydb:127.0.0.1:8090',
      name: 'LoftyDB Local',
      engine: 'loftydb',
      source: '127.0.0.1:8090',
      status: 'online',
      host: '127.0.0.1',
      port: 8090,
      driverAvailable: true,
    });
  }

  if (hasDuckdb) {
    discovered.push({
      id: 'duckdb:memory',
      name: 'DuckDB In-Memory',
      engine: 'duckdb',
      source: ':memory:',
      status: 'available',
      filePath: ':memory:',
      driverAvailable: true,
    });
  }

  discovered.push(...dbFiles);
  return discovered;
}

export async function startLocalDatabaseService(
  engine: 'postgres' | 'mysql' | 'mariadb'
): Promise<{ success: boolean; message: string }> {
  const alreadyUp = engine === 'postgres' ? await isPostgresReachable() : await isMysqlReachable();
  if (alreadyUp) {
    return { success: true, message: `${engine} is already online.` };
  }

  const platform = os.platform();
  if (platform === 'darwin') {
    const brewList = await execFilePromise('brew', ['services', 'list'], undefined, undefined, 4000);
    const rows = brewList.stdout
      .split(/\r?\n/)
      .map((l) => l.trim().split(/\s+/))
      .map((p) => ({ name: p[0] || '', status: (p[1] || '').toLowerCase() }))
      .filter((r) =>
        engine === 'postgres'
          ? r.name.startsWith('postgresql')
          : engine === 'mariadb'
          ? r.name.startsWith('mariadb')
          : r.name.startsWith('mysql')
      );

    const candidates =
      rows.length > 0
        ? rows
        : engine === 'postgres'
        ? [{ name: 'postgresql@16', status: 'none' }, { name: 'postgresql@15', status: 'none' }]
        : engine === 'mariadb'
        ? [{ name: 'mariadb', status: 'none' }]
        : [{ name: 'mysql', status: 'none' }];

    for (const { name: formula, status } of candidates) {
      const action = status === 'none' || status === 'stopped' ? 'start' : 'restart';
      await execFilePromise('brew', ['services', action, formula], undefined, undefined, 15000);
      for (let i = 0; i < 20; i++) {
        const ok = engine === 'postgres' ? await isPostgresReachable() : await isMysqlReachable();
        if (ok) return { success: true, message: `${formula} is now online.` };
        await new Promise((r) => setTimeout(r, 500));
      }
    }

    return {
      success: false,
      message: `Could not auto-start ${engine}. Try "brew services restart ${candidates[0].name}" in Terminal.`,
    };
  }

  const commands =
    engine === 'postgres'
      ? platform === 'linux'
        ? ['sudo systemctl start postgresql', 'sudo service postgresql start']
        : ['net start postgresql-x64-16', 'net start PostgreSQL']
      : platform === 'linux'
      ? [`sudo systemctl start ${engine}`, `sudo service ${engine} start`]
      : ['net start MySQL80', 'net start MariaDB'];

  for (const cmd of commands) {
    const res = await execFilePromise('sh', ['-c', cmd], undefined, undefined, 12000);
    if (res.exitCode === 0) return { success: true, message: `Started ${engine} via ${cmd}` };
  }

  return { success: false, message: `Could not start ${engine}. Try running "${commands[0]}".` };
}

export type StoppableLocalEngine = 'postgres' | 'mysql' | 'mariadb' | 'mssql';

export function matchingLocalServiceNames(engine: StoppableLocalEngine, names: string[]): string[] {
  const pattern = engine === 'postgres' ? /^postgresql(?:-x64-\d+|@\d+)?$/i
    : engine === 'mysql' ? /^mysql(?:\d+|@\d+(?:\.\d+)?)?$/i
    : engine === 'mariadb' ? /^mariadb(?:@\d+(?:\.\d+)?)?$/i
    : /^MSSQLSERVER$|^MSSQL\$[\w-]+$/i;
  return names.filter((name) => pattern.test(name));
}

export async function stopLocalDatabaseService(engine: StoppableLocalEngine): Promise<{ success: boolean; message: string }> {
  const isOnline = async () => engine === 'postgres' ? isPostgresReachable()
    : engine === 'mssql' ? checkTcpPort('127.0.0.1', 1433)
    : isMysqlReachable();
  if (!(await isOnline())) return { success: true, message: `${engine} is already offline.` };

  const platform = os.platform();
  let commands: Array<{ bin: string; args: string[] }> = [];
  if (platform === 'darwin') {
    const list = await execFilePromise('brew', ['services', 'list'], undefined, undefined, 4000);
    if (list.exitCode !== 0) return { success: false, message: 'Homebrew services are unavailable. Stop this service with its own service manager.' };
    const started = list.stdout.split(/\r?\n/).map((line) => line.trim().split(/\s+/)).filter((parts) => parts[1]?.toLowerCase() === 'started').map((parts) => parts[0]);
    const matches = matchingLocalServiceNames(engine, started);
    if (matches.length !== 1) return { success: false, message: matches.length ? `Multiple ${engine} services are running; stop the intended one in Homebrew.` : `No running Homebrew ${engine} service was found. The port may belong to another process.` };
    commands = [{ bin: 'brew', args: ['services', 'stop', matches[0]] }];
  } else if (platform === 'linux') {
    const name = engine === 'postgres' ? 'postgresql' : engine === 'mssql' ? 'mssql-server' : engine;
    commands = [{ bin: 'systemctl', args: ['stop', name] }, { bin: 'service', args: [name, 'stop'] }];
  } else if (platform === 'win32') {
    const list = await execFilePromise('sc.exe', ['query', 'state=', 'all'], undefined, undefined, 5000);
    if (list.exitCode !== 0) return { success: false, message: 'Windows Service Control could not list services.' };
    const names = [...list.stdout.matchAll(/SERVICE_NAME:\s*([^\r\n]+)/g)].map((match) => match[1].trim());
    const matches = matchingLocalServiceNames(engine, names);
    if (matches.length !== 1) return { success: false, message: matches.length ? `Multiple ${engine} services were found; stop the intended one in Windows Services.` : `No Windows ${engine} service was found for the local port.` };
    commands = [{ bin: 'sc.exe', args: ['stop', matches[0]] }];
  } else {
    return { success: false, message: `Service stopping is not available on ${platform}.` };
  }

  let lastError = '';
  for (const { bin, args } of commands) {
    const result = await execFilePromise(bin, args, undefined, undefined, 12000);
    if (result.exitCode !== 0) { lastError = (result.stderr || result.stdout).trim(); continue; }
    for (let i = 0; i < 12; i++) {
      if (!(await isOnline())) return { success: true, message: `${engine} stopped.` };
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return { success: false, message: `${engine} stop was requested, but its local port is still online.` };
  }
  return { success: false, message: `Could not stop ${engine}. ${lastError || 'Administrator permission may be required.'}` };
}

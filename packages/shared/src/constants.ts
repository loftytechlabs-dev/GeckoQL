import os from 'node:os';
import path from 'node:path';

export const GECKOQL_APP_NAME = 'GeckoQL';
export const GECKOQL_APP_ID = 'com.loftytechlabs.geckoql';
export const GECKOQL_VERSION = '1.0.0';
export const GECKOQL_VENDOR = 'LoftyTech Labs';

export const DEFAULT_LLAMA_PORT = 11470;
export const DEFAULT_GECKO_PORT = 11472;
export const DEFAULT_GECKO_ENDPOINT = 'http://127.0.0.1:11472/v1';
export const DEFAULT_ZAYLO_ENDPOINT = 'http://127.0.0.1:4444/v1';
export const DEFAULT_OLLAMA_ENDPOINT = 'http://127.0.0.1:11434';

export function getGeckoqlHomeDir(): string {
  return process.env.GECKOQL_HOME || path.join(os.homedir(), '.geckoql');
}

export function getGeckoqlDatabasePath(): string {
  return path.join(getGeckoqlHomeDir(), 'geckoql.sqlite');
}

export function getGeckoqlModelsDir(): string {
  return path.join(getGeckoqlHomeDir(), 'models');
}

export function getGeckoqlRuntimesDir(): string {
  return path.join(getGeckoqlHomeDir(), 'runtimes');
}

export function getGeckoqlVaultPath(): string {
  return path.join(getGeckoqlHomeDir(), 'vault.json');
}

export function getGeckoqlLogsDir(): string {
  return path.join(getGeckoqlHomeDir(), 'logs');
}

export function getDefaultPlaygroundDbPath(): string {
  return path.join(getGeckoqlHomeDir(), 'databases', 'geckoql-local.sqlite');
}

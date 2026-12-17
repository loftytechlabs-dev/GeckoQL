import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getGeckoqlVaultPath } from '@geckoql/shared';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface StoredVaultEntry {
  scheme: 'electron-safe-storage' | 'aes-256-gcm';
  payload: string;
  updatedAt: number;
}

/**
 * OS-native credential vault. Uses Electron's safeStorage (Keychain on macOS,
 * DPAPI on Windows, libsecret on Linux) when available, and falls back to
 * authenticated AES-256-GCM encryption bound to an OS-specific key in headless/test runs.
 */
export class CredentialVault {
  private vaultPath: string;
  private safeStorage?: SafeStorageLike;

  constructor(vaultPath: string = getGeckoqlVaultPath(), safeStorage?: SafeStorageLike) {
    this.vaultPath = vaultPath;
    this.safeStorage = safeStorage;
  }

  public setSafeStorage(safeStorage: SafeStorageLike): void {
    this.safeStorage = safeStorage;
  }

  private getMachineKey(): Buffer {
    const seed = `geckoql-vault:${os.hostname()}:${os.userInfo().username}:${process.platform}:${process.arch}`;
    return crypto.scryptSync(seed, 'geckoql-loftytech-salt-v1', 32);
  }

  private readStore(): Record<string, StoredVaultEntry> {
    try {
      if (!fs.existsSync(this.vaultPath)) return {};
      const raw = fs.readFileSync(this.vaultPath, 'utf-8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private writeStore(store: Record<string, StoredVaultEntry>): void {
    const dir = path.dirname(this.vaultPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.vaultPath, JSON.stringify(store, null, 2), { mode: 0o600 });
  }

  public setSecret(ref: string, secret: string): void {
    if (!ref) throw new Error('Credential reference is required.');
    const store = this.readStore();

    if (this.safeStorage?.isEncryptionAvailable()) {
      const encrypted = this.safeStorage.encryptString(secret);
      store[ref] = {
        scheme: 'electron-safe-storage',
        payload: encrypted.toString('base64'),
        updatedAt: Date.now(),
      };
      this.writeStore(store);
      return;
    }

    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.getMachineKey(), iv);
    const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    store[ref] = {
      scheme: 'aes-256-gcm',
      payload: Buffer.concat([iv, tag, encrypted]).toString('base64'),
      updatedAt: Date.now(),
    };
    this.writeStore(store);
  }

  public getSecret(ref: string): string | null {
    if (!ref) return null;
    const store = this.readStore();
    const entry = store[ref];
    if (!entry) return null;

    try {
      if (entry.scheme === 'electron-safe-storage') {
        if (!this.safeStorage?.isEncryptionAvailable()) return null;
        return this.safeStorage.decryptString(Buffer.from(entry.payload, 'base64'));
      }

      const data = Buffer.from(entry.payload, 'base64');
      const iv = data.subarray(0, 12);
      const tag = data.subarray(12, 28);
      const ciphertext = data.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.getMachineKey(), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  public deleteSecret(ref: string): boolean {
    const store = this.readStore();
    if (!(ref in store)) return false;
    delete store[ref];
    this.writeStore(store);
    return true;
  }

  public hasSecret(ref: string): boolean {
    const store = this.readStore();
    return Boolean(store[ref]);
  }
}

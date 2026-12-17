import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CredentialVault,
  buildAffectedRowsPreviewSql,
  classifySqlStatement,
  detectMultipleStatements,
  evaluateSqlSecurity,
  redactSensitiveText,
  validateReadOnlySql,
} from '@geckoql/security';

describe('Security policy & credential vault', () => {
  it('allows single read-only statements even when literals contain SQL keywords', () => {
    expect(validateReadOnlySql("SELECT * FROM customers WHERE note = 'DELETE FROM users';")).toBeNull();
    expect(validateReadOnlySql('WITH totals AS (SELECT 1 AS n) SELECT n FROM totals;')).toBeNull();
  });

  it('blocks writes, mutating CTEs, and multi-statement payloads in read-only mode', () => {
    expect(validateReadOnlySql("UPDATE customers SET name = 'x' WHERE id = 1")).toBeTruthy();
    expect(validateReadOnlySql('WITH d AS (DELETE FROM customers RETURNING *) SELECT * FROM d')).toBeTruthy();
    expect(validateReadOnlySql('SELECT 1; DROP TABLE customers')).toBeTruthy();
    expect(detectMultipleStatements('SELECT 1; SELECT 2')).toBe(true);
    expect(detectMultipleStatements("SELECT ';' AS semi")).toBe(false);
  });

  it('detects missing WHERE clauses and builds safe preview SQL for UPDATE/DELETE', () => {
    const verdict = evaluateSqlSecurity('DELETE FROM orders;', 'postgres', { readOnly: false });
    expect(verdict.allowed).toBe(true);
    expect(verdict.requiresConfirmation).toBe(true);
    expect(verdict.missingWhereClause).toBe(true);
    expect(verdict.previewAffectedSql).toBe('SELECT * FROM "orders" LIMIT 25;');

    const upd = buildAffectedRowsPreviewSql('UPDATE employees SET last_name = \'Nufa\' WHERE id = 4;', 'mysql');
    expect(upd).toBe('SELECT * FROM `employees` WHERE id = 4 LIMIT 25;');
  });

  it('classifies statements accurately', () => {
    expect(classifySqlStatement('CREATE TABLE t (id INT);')).toBe('DDL');
    expect(classifySqlStatement('EXPLAIN SELECT * FROM t')).toBe('EXPLAIN');
    expect(classifySqlStatement('BEGIN TRANSACTION')).toBe('TRANSACTION');
  });

  it('encrypts secrets in CredentialVault without plaintext storage', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geckoql-vault-'));
    const vaultPath = path.join(tmpDir, 'vault.json');
    const vault = new CredentialVault(vaultPath);
    vault.setSecret('db_prod', 'super-secret-pw-123');
    const rawFile = fs.readFileSync(vaultPath, 'utf8');
    expect(rawFile).not.toContain('super-secret-pw-123');
    expect(vault.getSecret('db_prod')).toBe('super-secret-pw-123');
    expect(vault.deleteSecret('db_prod')).toBe(true);
    expect(vault.getSecret('db_prod')).toBeNull();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('redacts sensitive credentials and connection URLs from logs', () => {
    const cleaned = redactSensitiveText('Connecting to postgres://admin:s3cr3t@db.host:5432/app with Bearer tok_abc123456');
    expect(cleaned).not.toContain('s3cr3t');
    expect(cleaned).not.toContain('tok_abc123456');
  });
});

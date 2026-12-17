import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DatabaseManager } from '@geckoql/db-adapters';
import { validateDatabaseObjectSql } from '@geckoql/security';

describe('database object authoring', () => {
  it('creates a SQLite trigger with an internal statement and rejects a trailing statement', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geckoql-object-'));
    try {
      const config = { engine: 'sqlite' as const, filePath: path.join(dir, 'objects.sqlite') };
      const manager = new DatabaseManager();
      await manager.execute(config, 'CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT)');
      await manager.execute(config, 'CREATE TABLE audit (employee_id INTEGER)');
      const trigger = 'CREATE TRIGGER employee_audit AFTER INSERT ON employees BEGIN INSERT INTO audit(employee_id) VALUES (NEW.id); END;';
      expect(validateDatabaseObjectSql(trigger, 'trigger', 'sqlite')).toBeNull();
      expect(validateDatabaseObjectSql(`${trigger} DROP TABLE employees;`, 'trigger', 'sqlite')).not.toBeNull();
      expect(validateDatabaseObjectSql('CREATE PROCEDURE p() SELECT 1;', 'procedure', 'sqlite')).not.toBeNull();
      expect((await manager.execute(config, trigger)).success).toBe(true);
      await manager.execute(config, "INSERT INTO employees VALUES (4, 'Nufa')");
      expect((await manager.execute(config, 'SELECT employee_id FROM audit')).rows).toEqual([{ employee_id: 4 }]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('requires a scoped cursor and a matching PostgreSQL procedure body', () => {
    expect(validateDatabaseObjectSql('DECLARE c CURSOR FOR SELECT 1;', 'cursor', 'postgres')).not.toBeNull();
    expect(validateDatabaseObjectSql('CREATE PROCEDURE p() AS $$ BEGIN NULL; END; $$ LANGUAGE plpgsql;', 'procedure', 'postgres')).toBeNull();
    expect(validateDatabaseObjectSql('CREATE PROCEDURE p() AS $$ BEGIN NULL; END; $bad$ LANGUAGE plpgsql;', 'procedure', 'postgres')).not.toBeNull();
  });
});

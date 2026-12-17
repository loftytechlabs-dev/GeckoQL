import { describe, expect, it } from 'vitest';
import { matchingLocalServiceNames } from '@geckoql/db-adapters';

describe('local database service matching', () => {
  const names = ['postgresql@16', 'postgresql-x64-16', 'mysql', 'MySQL80', 'mariadb', 'MSSQLSERVER', 'MSSQL$DEV', 'not-mysql-backup'];
  it('only selects known service names for each database engine', () => {
    expect(matchingLocalServiceNames('postgres', names)).toEqual(['postgresql@16', 'postgresql-x64-16']);
    expect(matchingLocalServiceNames('mysql', names)).toEqual(['mysql', 'MySQL80']);
    expect(matchingLocalServiceNames('mariadb', names)).toEqual(['mariadb']);
    expect(matchingLocalServiceNames('mssql', names)).toEqual(['MSSQLSERVER', 'MSSQL$DEV']);
  });
});

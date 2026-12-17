import { describe, expect, it } from 'vitest';
import { inferPotentialRelationships, rankRelevantTables } from '@geckoql/schema-engine';
import type { SqlTableSchema } from '@geckoql/shared';

describe('Schema intelligence engine', () => {
  const tables: SqlTableSchema[] = [
    {
      name: 'customers',
      type: 'table',
      columns: [
        { name: 'id', type: 'INTEGER', primaryKey: true },
        { name: 'name', type: 'TEXT' },
      ],
    },
    {
      name: 'orders',
      type: 'table',
      columns: [
        { name: 'id', type: 'INTEGER', primaryKey: true },
        { name: 'customer_id', type: 'INTEGER' },
        { name: 'total_amount', type: 'REAL' },
      ],
      foreignKeys: [{ column: 'customer_id', referencesTable: 'customers', referencesColumn: 'id' }],
    },
    {
      name: 'invoices',
      type: 'table',
      columns: [
        { name: 'id', type: 'INTEGER', primaryKey: true },
        { name: 'order_id', type: 'INTEGER' },
      ],
    },
    ...Array.from({ length: 15 }, (_, i) => ({
      name: `archive_log_${i}`,
      type: 'table' as const,
      columns: [{ name: 'id', type: 'INTEGER', primaryKey: true }],
    })),
  ];

  it('distinguishes inferred potential relationships from declared foreign keys', () => {
    const inferred = inferPotentialRelationships(tables);
    expect(inferred.some((r) => r.fromTable === 'invoices' && r.toTable === 'orders' && r.inferred === true)).toBe(true);
    // orders.customer_id already has a declared FK, so it must NOT be duplicated as inferred
    expect(inferred.some((r) => r.fromTable === 'orders' && r.toTable === 'customers')).toBe(false);
  });

  it('ranks relevant tables and preserves 1-hop FK neighbors on large schemas', () => {
    const ranked = rankRelevantTables('total_amount on orders', tables, 2);
    const names = ranked.map((t) => t.name);
    expect(names).toContain('orders');
    expect(names).toContain('customers');
  });
});

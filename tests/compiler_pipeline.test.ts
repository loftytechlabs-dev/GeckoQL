import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseManager } from '@geckoql/db-adapters';
import { SchemaIntelligenceEngine } from '@geckoql/schema-engine';
import {
  SqlCompilerPipeline,
  analyzeIntent,
  analyzeQueryOptimization,
  cleanSqlFromModelOutput,
  parseSqlStructure,
  optimizeSqlForDialect,
  summarizeQueryResult,
  validateSqlAgainstSchema,
} from '@geckoql/compiler';
import type { SqlConnectionConfig } from '@geckoql/shared';

describe('AI SQL Compiler 12-stage pipeline', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geckoql-cmp-'));
  const dbPath = path.join(tmpDir, 'store.sqlite');
  const dbManager = new DatabaseManager();
  const schemaEngine = new SchemaIntelligenceEngine(dbManager);
  const cfg: SqlConnectionConfig = { engine: 'sqlite', filePath: dbPath };

  beforeAll(async () => {
    await dbManager.execute(cfg, 'CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, city TEXT);');
    await dbManager.execute(cfg, 'CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), amount REAL);');
    await dbManager.execute(cfg, "INSERT INTO customers VALUES (1, 'Riya', 'Mumbai'), (2, 'Sam', 'Delhi');");
    await dbManager.execute(cfg, 'INSERT INTO orders VALUES (1, 1, 500), (2, 1, 250), (3, 2, 120);');
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('compiles and executes straightforward queries deterministically via QueryIR', async () => {
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine);
    const res = await compiler.compile({
      naturalLanguage: 'Show customers from Mumbai.',
      config: cfg,
      readOnly: true,
    });
    expect(res.ir.compiledDeterministically).toBe(true);
    expect(res.validationIssues).toEqual([]);
    expect(res.result?.success).toBe(true);
    expect(res.result?.rows).toEqual([{ id: 1, name: 'Riya', city: 'Mumbai' }]);
    expect(res.stages.length).toBeGreaterThanOrEqual(9);
  });

  it('Draft SQL returns schema-grounded SQL without executing it', async () => {
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine);
    const draft = await compiler.compile({
      naturalLanguage: 'Show customer with id 1',
      config: cfg,
      readOnly: true,
      autoExecute: false,
    });
    expect(draft.sql).toContain('customers');
    expect(draft.sql).toContain('WHERE "id" = 1');
    expect(draft.validationIssues).toEqual([]);
    expect(draft.result).toBeUndefined();
  });

  it('sorts by the column named in the request', async () => {
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine);
    const descending = await compiler.compile({
      naturalLanguage: 'Show orders ordered by amount descending.',
      config: cfg,
      readOnly: true,
    });
    expect(descending.ir.compiledDeterministically).toBe(true);
    expect(descending.sql).toContain('ORDER BY "amount" DESC');
    expect(descending.result?.rows.map((row) => row.amount)).toEqual([500, 250, 120]);

    const ascending = await compiler.compile({
      naturalLanguage: 'Show orders sorted by amount.',
      config: cfg,
      readOnly: true,
    });
    expect(ascending.sql).toContain('ORDER BY "amount" ASC');
    expect(ascending.result?.rows.map((row) => row.amount)).toEqual([120, 250, 500]);
  });

  it('maps "employee id 4" to the table primary key when it is named employee_id', () => {
    const intent = analyzeIntent('show data of employee id 4 from employee table', [{
      name: 'employee',
      type: 'table',
      columns: [
        { name: 'employee_id', type: 'INTEGER', primaryKey: true },
        { name: 'name', type: 'TEXT' },
      ],
    }]);
    expect(intent.entity).toBe('employee');
    expect(intent.numericFilters).toEqual([{ column: 'employee_id', operator: '=', value: 4 }]);
  });

  it('keeps browse requests as rows, applies camelCase ID filters, and blocks filters absent from the target table', async () => {
    const fixturePath = path.join(tmpDir, 'observed-queries.sqlite');
    const fixtureConfig: SqlConnectionConfig = { engine: 'sqlite', filePath: fixturePath };
    await dbManager.execute(fixtureConfig, 'CREATE TABLE sales (id INTEGER PRIMARY KEY, amount REAL);');
    await dbManager.execute(fixtureConfig, 'CREATE TABLE Customers (customerID INTEGER PRIMARY KEY, firstName TEXT);');
    await dbManager.execute(fixtureConfig, 'CREATE TABLE Departments (department_id INTEGER PRIMARY KEY, department_name TEXT);');
    await dbManager.execute(fixtureConfig, 'CREATE TABLE employees (employee_id INTEGER PRIMARY KEY, first_name TEXT, department TEXT);');
    await dbManager.execute(fixtureConfig, 'CREATE TABLE salaries (salary_id INTEGER PRIMARY KEY, employee_id INTEGER, amount REAL);');
    await dbManager.execute(fixtureConfig, 'CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price REAL, stock INTEGER);');
    await dbManager.execute(fixtureConfig, "INSERT INTO sales VALUES (1, 10), (2, 20);");
    await dbManager.execute(fixtureConfig, "INSERT INTO Customers VALUES (3, 'Asha'), (4, 'Dev');");
    await dbManager.execute(fixtureConfig, "INSERT INTO employees VALUES (4, 'Nufa', 'Sales');");
    await dbManager.execute(fixtureConfig, "INSERT INTO salaries VALUES (1, 4, 50000), (2, 4, 60000);");
    await dbManager.execute(fixtureConfig, "INSERT INTO products VALUES (1, 'Small', 100, 4), (2, 'Large', 1500, 2);");
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine);

    const sales = await compiler.compile({ naturalLanguage: 'show me the data of sales table', config: fixtureConfig });
    expect(sales.sql).toContain('SELECT *');
    expect(sales.sql).not.toContain('SUM(');
    expect(sales.result?.rowCount).toBe(2);
    const sortedSales = await compiler.compile({ naturalLanguage: 'Show sales ordered by amount descending limit 5', config: fixtureConfig });
    expect(sortedSales.sql).toContain('SELECT *');
    expect(sortedSales.sql).toContain('ORDER BY "amount" DESC');
    expect(sortedSales.sql).not.toContain('SUM(');
    expect(analyzeIntent('sales by region', [{
      name: 'sales', type: 'table', columns: [
        { name: 'amount', type: 'REAL' }, { name: 'region', type: 'TEXT' },
      ],
    }]).aggregation).toBe('sum');

    const averageSalary = await compiler.compile({ naturalLanguage: 'Average salary from salaries table', config: fixtureConfig });
    expect(averageSalary.sql).toContain('AVG("salaries"."amount")');
    expect(averageSalary.result?.rows[0].avg_amount).toBe(55000);

    const expensiveProducts = await compiler.compile({ naturalLanguage: 'Show products where price is greater than 1000', config: fixtureConfig });
    expect(expensiveProducts.sql).toContain('WHERE "price" > 1000');
    expect(expensiveProducts.result?.rows).toEqual([{ id: 2, name: 'Large', price: 1500, stock: 2 }]);

    const byDepartment = await compiler.compile({ naturalLanguage: 'Count employees by department', config: fixtureConfig });
    expect(byDepartment.intent.entity).toBe('employees');
    expect(byDepartment.sql).toContain('GROUP BY "employees"."department"');
    expect(byDepartment.result?.rowCount).toBe(1);

    const customers = await compiler.compile({ naturalLanguage: 'customers table', config: fixtureConfig });
    const customerId = await compiler.compile({
      naturalLanguage: 'data of customerid 3',
      config: fixtureConfig,
      previousSql: customers.sql,
      previousTurns: [{ userText: customers.naturalLanguage, sql: customers.sql, tableName: customers.intent.entity }],
    });
    expect(customerId.sql).toContain('WHERE "customerID" = 3');
    expect(customerId.result?.rows).toEqual([{ customerID: 3, firstName: 'Asha' }]);

    const wrongTable = await compiler.compile({
      naturalLanguage: 'show data of customerid 4 from employee table',
      config: fixtureConfig,
    });
    expect(wrongTable.clarificationRequired).toContain('customerid');
    expect(wrongTable.sql).toBe('');
    expect(wrongTable.result).toBeUndefined();
  });

  it('grounds gecko.cpp in the connected schema and widens context after invalid SQL', async () => {
    const fixtureConfig: SqlConnectionConfig = { engine: 'sqlite', filePath: path.join(tmpDir, 'gecko-context.sqlite') };
    await dbManager.execute(fixtureConfig, 'CREATE TABLE employees (id INTEGER PRIMARY KEY, email TEXT, department_id INTEGER REFERENCES Departments(id));');
    await dbManager.execute(fixtureConfig, 'CREATE TABLE Departments (id INTEGER PRIMARY KEY, name TEXT);');
    for (let i = 0; i < 8; i++) {
      await dbManager.execute(fixtureConfig, `CREATE TABLE auxiliary_${i} (id INTEGER PRIMARY KEY, value TEXT);`);
    }
    const prompts: string[] = [];
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine, {
      generateSql: async ({ messages }) => {
        prompts.push(messages[0].content);
        return {
          text: prompts.length === 1
            ? 'SELECT * FROM missing_table;'
            : 'SELECT email, COUNT(*) AS duplicate_count FROM employees GROUP BY email HAVING COUNT(*) > 1;',
          modelUsed: 'mock-gecko',
          providerId: 'local_gecko',
        };
      },
    });
    const result = await compiler.compile({
      naturalLanguage: 'Find employees whose email appears in multiple rows using a CTE or subquery',
      config: fixtureConfig,
      providerId: 'local_gecko',
      autoExecute: false,
    });
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain('employees(');
    expect(prompts[0]).toContain('Departments(');
    expect(prompts[0]).not.toContain('auxiliary_7(');
    expect(prompts[1]).toContain('auxiliary_7');
    expect(result.validationIssues).toEqual([]);
    expect(result.sql).toContain('GROUP BY email');
  });

  it('rejects truncated model SQL before database execution', async () => {
    expect(parseSqlStructure('SELECT email, COUNT(*) FROM employees GROUP BY email HAVING COUNT(*) >').syntaxIssues)
      .toContain('SQL statement ends with an incomplete expression or clause.');
    const fixtureConfig: SqlConnectionConfig = { engine: 'sqlite', filePath: path.join(tmpDir, 'truncated-model.sqlite') };
    await dbManager.execute(fixtureConfig, 'CREATE TABLE employees (id INTEGER PRIMARY KEY, email TEXT);');
    let calls = 0;
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine, {
      generateSql: async () => ({
        text: ++calls === 1
          ? 'SELECT email, COUNT(*) AS duplicate_count FROM employees GROUP BY email HAVING duplicate_count >'
          : 'SELECT email, COUNT(*) AS duplicate_count FROM employees GROUP BY email HAVING COUNT(*) > 1;',
        modelUsed: 'mock-gecko',
        providerId: 'local_gecko',
      }),
    });
    const result = await compiler.compile({
      naturalLanguage: 'Find duplicate emails in employees using a subquery',
      config: fixtureConfig,
      providerId: 'local_gecko',
    });
    expect(calls).toBe(2);
    expect(result.validationIssues).toEqual([]);
    expect(result.result?.success).toBe(true);
    expect(result.sql).toContain('HAVING COUNT(*) > 1');
  });

  it('rejects a model projection that uses a column absent from its source table', () => {
    const issues = validateSqlAgainstSchema(
      'SELECT department_name, COUNT(*) AS total_count, MAX(hire_date) AS latest_hire_date FROM Departments GROUP BY department_id ORDER BY total_count DESC;',
      [{ name: 'Departments', type: 'table', columns: [
        { name: 'department_id', type: 'INTEGER' },
        { name: 'department_name', type: 'TEXT' },
      ] }]
    );
    expect(issues).toContain('Column "hire_date" does not exist on table "Departments".');
  });

  it('does not describe an all-null field as a numeric measure', () => {
    const summary = summarizeQueryResult('show data of employee id 4', '', {
      success: true,
      columns: ['employee_id', 'first_name', 'department'],
      rows: [{ employee_id: 4, first_name: 'Ayesha', department: null }],
      rowCount: 1,
      durationMs: 2,
    });
    expect(summary).toBe('Returned 1 matching row in 2 ms.');
  });

  it('uses singular wording for a count of one', () => {
    expect(summarizeQueryResult('Count employees', '', {
      success: true,
      columns: ['total_count'],
      rows: [{ total_count: 1 }],
      rowCount: 1,
      durationMs: 2,
    })).toBe('There is 1 matching record.');
  });

  it('asks for clarification on ambiguous best-entity requests without executing SQL', async () => {
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine);
    const res = await compiler.compile({
      naturalLanguage: 'Show the best customers.',
      config: cfg,
    });
    expect(res.clarificationRequired).toContain('highest total spending');
    expect(res.sql).toBe('');
    expect(res.result).toBeUndefined();
  });

  it('blocks model-generated SQL referencing nonexistent tables and repairs via retry', async () => {
    let calls = 0;
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine, {
      generateSql: async () => {
        calls++;
        return {
          text: calls === 1 ? 'SELECT * FROM ghost_table;' : 'SELECT customers.name, SUM(orders.amount) AS total FROM customers JOIN orders ON customers.id = orders.customer_id GROUP BY customers.id, customers.name ORDER BY total DESC;',
          modelUsed: 'test-runner',
          providerId: 'local_llama',
        };
      },
    });
    const res = await compiler.compile({
      naturalLanguage: 'Compare total spending across customers over time',
      config: cfg,
    });
    expect(calls).toBe(2);
    expect(res.repairAttempts).toBe(1);
    expect(res.validationIssues).toEqual([]);
    expect(res.result?.success).toBe(true);
    expect(res.result?.rows[0].name).toBe('Riya');
  });

  it('enforces read-only mode on mutating compiled SQL and supports dialect optimization', async () => {
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine, {
      generateSql: async () => ({
        text: 'DELETE FROM orders WHERE id = 3;',
        modelUsed: 'test-runner',
        providerId: 'local_llama',
      }),
    });
    const blocked = await compiler.compile({
      naturalLanguage: 'Delete order with id 3',
      config: cfg,
      readOnly: true,
    });
    expect(blocked.securityVerdict.readOnlyModeBlocked).toBe(true);
    expect(blocked.result).toBeUndefined();

    expect(optimizeSqlForDialect("SELECT DATE_TRUNC('month', created_at) FROM orders LIMIT 5;", 'sqlite')).toContain("strftime('%Y-%m-01'");
    expect(optimizeSqlForDialect('SELECT * FROM orders LIMIT 5;', 'mssql')).toBe('SELECT TOP 5 * FROM orders;');
  });

  it('analyzes EXPLAIN plans for optimization recommendations without auto-creating indexes', async () => {
    const snapshot = await schemaEngine.getSchema(cfg);
    const explain = await dbManager.explain(cfg, "SELECT * FROM customers WHERE city = 'Mumbai'");
    const recs = analyzeQueryOptimization("SELECT * FROM customers WHERE city = 'Mumbai'", 'sqlite', explain, snapshot.tables);
    expect(recs.some((r) => r.category === 'index' && r.requiresApproval)).toBe(true);
    expect(recs.some((r) => r.category === 'simplification')).toBe(true);
  });

  it('keeps follow-ups scoped to active table unless another table is explicitly named (even singular/plural)', async () => {
    await dbManager.execute(
      cfg,
      'CREATE TABLE ChartData (id INTEGER PRIMARY KEY, category TEXT, val REAL);'
    );
    await dbManager.execute(
      cfg,
      'CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT, salary REAL);'
    );
    await dbManager.execute(cfg, "INSERT INTO employees VALUES (1, 'Asha', 95000), (2, 'Dev', 62000);");
    await schemaEngine.getSchema(cfg, true);

    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine);

    // Turn 1: Ask about ChartData (top 10)
    const t1 = await compiler.compile({
      naturalLanguage: 'Show the top 10 rows from ChartData',
      config: cfg,
    });
    expect(t1.sql).toContain('ChartData');
    expect(t1.intent.entity).toBe('ChartData');

    // Turn 2: Explicitly mention singular "employee" -> must switch to employees (NOT stay on ChartData)
    const t2 = await compiler.compile({
      naturalLanguage: 'show data from employee table',
      config: cfg,
      previousSql: t1.sql,
      previousTurns: [
        { userText: t1.naturalLanguage, sql: t1.sql, tableName: t1.intent.entity },
      ],
    });
    expect(t2.intent.entity).toBe('employees');
    expect(t2.sql).toContain('employees');
    expect(t2.sql).not.toContain('ChartData');
    expect(t2.sql).not.toContain('LIMIT 10');

    // Turn 3: Follow-up WITHOUT mentioning a table -> must stay anchored on employees, NOT ChartData
    const t3 = await compiler.compile({
      naturalLanguage: 'only top 1',
      config: cfg,
      previousSql: t2.sql,
      previousTurns: [
        { userText: t1.naturalLanguage, sql: t1.sql, tableName: t1.intent.entity },
        { userText: t2.naturalLanguage, sql: t2.sql, tableName: t2.intent.entity },
      ],
    });
    expect(t3.intent.entity).toBe('employees');
    expect(t3.sql).toContain('employees');
    expect(t3.sql).toContain('LIMIT 1');

    // Turn 4: Follow-up filter without naming table -> still stays on employees
    const t4 = await compiler.compile({
      naturalLanguage: 'where salary greater than 80000',
      config: cfg,
      previousSql: t3.sql,
      previousTurns: [
        { userText: t1.naturalLanguage, sql: t1.sql, tableName: t1.intent.entity },
        { userText: t2.naturalLanguage, sql: t2.sql, tableName: t2.intent.entity },
        { userText: t3.naturalLanguage, sql: t3.sql, tableName: t3.intent.entity },
      ],
    });
    expect(t4.intent.entity).toBe('employees');
    expect(t4.sql).toContain('employees');
    expect(t4.result?.rows).toEqual([{ id: 1, name: 'Asha', salary: 95000 }]);

    // Turn 5: "show the data of only employee id 4" -> must filter id = 4, NOT return all rows!
    await dbManager.execute(cfg, "INSERT INTO employees VALUES (4, 'Nufa', 88000);");
    const t5 = await compiler.compile({
      naturalLanguage: 'show the data of only employee id 4',
      config: cfg,
      previousSql: t2.sql,
      previousTurns: [
        { userText: t2.naturalLanguage, sql: t2.sql, tableName: t2.intent.entity },
      ],
    });
    expect(t5.ir.compiledDeterministically).toBe(true);
    expect(t5.sql).toContain('WHERE');
    expect(t5.sql).toContain('4');
    expect(t5.result?.rows).toEqual([{ id: 4, name: 'Nufa', salary: 88000 }]);

    const countTurn = await compiler.compile({ naturalLanguage: 'Count employees', config: cfg });
    const freshShow = await compiler.compile({
      naturalLanguage: 'Show employee id 2',
      config: cfg,
      previousSql: countTurn.sql,
      previousTurns: [{ userText: countTurn.naturalLanguage, sql: countTurn.sql, tableName: countTurn.intent.entity }],
    });
    expect(freshShow.intent.kind).toBe('retrieve');
    expect(freshShow.sql).not.toContain('COUNT(');
    expect(freshShow.sql).toContain('WHERE "id" = 2');

    const exactRequest = await compiler.compile({
      naturalLanguage: 'show data of employee id 4 from employee table',
      config: cfg,
    });
    expect(exactRequest.intent.entity).toBe('employees');
    expect(exactRequest.sql).toContain('WHERE "id" = 4');
    expect(exactRequest.result?.rows).toEqual([{ id: 4, name: 'Nufa', salary: 88000 }]);

    // Turn 6: Clicking "Explain the generated query" & "Explain the schema for this table" must NOT execute bogus SQL
    const t6 = await compiler.compile({
      naturalLanguage: 'Explain the generated query',
      config: cfg,
      previousSql: t5.sql,
      previousTurns: [
        { userText: t5.naturalLanguage, sql: t5.sql, tableName: t5.intent.entity },
      ],
    });
    expect(t6.intent.kind).toBe('explain_query');
    expect(t6.sql).toBe('');
    expect(t6.explanation).toContain('employees');

    const t7 = await compiler.compile({
      naturalLanguage: 'Explain the schema for this table',
      config: cfg,
      previousSql: t5.sql,
      previousTurns: [
        { userText: t5.naturalLanguage, sql: t5.sql, tableName: t5.intent.entity },
      ],
    });
    expect(t7.intent.kind).toBe('explain_query');
    expect(t7.sql).toBe('');
    expect(t7.explanation).toContain('salary');

    // Turn 8: "Show sample rows from the target table" after Explain must reset cleanly and query employees (not inherit optimize/explain)
    const t8 = await compiler.compile({
      naturalLanguage: 'Show sample rows from the target table',
      config: cfg,
      previousSql: t5.sql,
      previousTurns: [
        { userText: t5.naturalLanguage, sql: t5.sql, tableName: t5.intent.entity },
        { userText: t6.naturalLanguage, sql: '', tableName: 'employees' },
      ],
    });
    expect(t8.intent.kind).toBe('retrieve');
    expect(t8.sql).toContain('employees');
    expect(t8.sql).not.toContain('WHERE');
    expect(t8.sql).toContain('LIMIT 25');

    // Turn 9: Asking about a nonexistent table must NOT silently fall back to ChartData or employees
    const t9 = await compiler.compile({
      naturalLanguage: 'show data from payroll table',
      config: cfg,
      previousSql: t1.sql,
      previousTurns: [
        { userText: t1.naturalLanguage, sql: t1.sql, tableName: t1.intent.entity },
      ],
    });
    expect(t9.validationIssues.some((v) => /payroll/i.test(v))).toBe(true);
    expect(t9.sql).toBe('');
    expect(t9.result).toBeUndefined();
  });

  it('rejects unqualified nonexistent columns generated by a model instead of running invalid SQL', async () => {
    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine, {
      generateSql: async () => ({
        text: 'SELECT * FROM customers WHERE bogus_salary_col >= 100000;',
        modelUsed: 'mock-model',
        providerId: 'local_llama',
      }),
    });
    const res = await compiler.compile({
      naturalLanguage: 'find customers with high lifetime spend',
      config: cfg,
    });
    expect(res.validationIssues.some((v) => v.includes('bogus_salary_col'))).toBe(true);
    expect(res.result).toBeUndefined();
  });

  it('accurately handles date filters, numeric BETWEEN ranges, duplicate detection, inferred FK joins, exclusions, and replacement follow-ups', async () => {
    const richPath = path.join(tmpDir, 'accuracy-suite.sqlite');
    const richCfg: SqlConnectionConfig = { engine: 'sqlite', filePath: richPath };
    await dbManager.execute(
      richCfg,
      'CREATE TABLE departments (id INTEGER PRIMARY KEY, name TEXT);'
    );
    await dbManager.execute(
      richCfg,
      'CREATE TABLE staff (id INTEGER PRIMARY KEY, name TEXT, email TEXT, department_id INTEGER, salary REAL, hire_date DATE, status TEXT);'
    );
    await dbManager.execute(
      richCfg,
      'CREATE TABLE goods (id INTEGER PRIMARY KEY, title TEXT, revenue REAL, unit_price REAL);'
    );
    await dbManager.execute(richCfg, "INSERT INTO departments VALUES (1, 'Engineering'), (2, 'Sales');");
    await dbManager.execute(
      richCfg,
      "INSERT INTO staff VALUES " +
        "(1, 'Alice', 'alice@co.io', 1, 95000, '2021-03-10', 'active'), " +
        "(2, 'Bob', 'dup@co.io', 1, 75000, '2023-05-12', 'active'), " +
        "(3, 'Cara', 'dup@co.io', 2, 65000, '2024-01-20', 'inactive'), " +
        "(4, 'Dan', NULL, 2, 50000, '2023-11-02', 'active');"
    );
    await dbManager.execute(richCfg, "INSERT INTO goods VALUES (1, 'Alpha', 400, 120), (2, 'Beta', 900, 850), (3, 'Gamma', 1200, 450);");
    await schemaEngine.getSchema(richCfg, true);

    const compiler = new SqlCompilerPipeline(dbManager, schemaEngine);

    // 1. Date year filter: "hired after 2022" -> hire_date >= '2023-01-01'
    const hired = await compiler.compile({
      naturalLanguage: 'Show all staff hired after 2022',
      config: richCfg,
    });
    expect(hired.ir.compiledDeterministically).toBe(true);
    expect(hired.sql).toContain("'2023-01-01'");
    expect(hired.result?.rows.map((r) => r.name)).toEqual(['Bob', 'Cara', 'Dan']);

    // 2. Numeric BETWEEN range (not misclassified as compare_datasets)
    const band = await compiler.compile({
      naturalLanguage: 'Show staff with salary between 60000 and 80000',
      config: richCfg,
    });
    expect(band.intent.kind).toBe('retrieve');
    expect(band.result?.rows.map((r) => r.name)).toEqual(['Bob', 'Cara']);

    // 3. Duplicate email detection
    const dups = await compiler.compile({
      naturalLanguage: 'Find staff with duplicate email addresses',
      config: richCfg,
    });
    expect(dups.ir.compiledDeterministically).toBe(true);
    expect(dups.sql).toContain('HAVING COUNT(*) > 1');
    expect(dups.result?.rows).toEqual([{ email: 'dup@co.io', duplicate_count: 2 }]);

    // 4. Top N by metric (must NOT put revenue into GROUP BY)
    const topGoods = await compiler.compile({
      naturalLanguage: 'Top 2 goods by revenue',
      config: richCfg,
    });
    expect(topGoods.intent.groupBy).toBeUndefined();
    expect(topGoods.sql).not.toContain('GROUP BY');
    expect(topGoods.result?.rows.map((r) => r.title)).toEqual(['Gamma', 'Beta']);

    const topGoodsByUnitPrice = await compiler.compile({
      naturalLanguage: 'Show top 2 goods by unit_price',
      config: richCfg,
    });
    expect(topGoodsByUnitPrice.sql).toContain('ORDER BY "unit_price" DESC');
    expect(topGoodsByUnitPrice.result?.rows.map((r) => r.title)).toEqual(['Beta', 'Gamma']);

    // 5. Inferred FK join without declared REFERENCES: count staff by department
    const byDept = await compiler.compile({
      naturalLanguage: 'Count staff by department',
      config: richCfg,
    });
    expect(byDept.sql).toContain('JOIN "departments"');
    expect(byDept.result?.rowCount).toBe(2);

    // 6. Exclusion & NULL check
    const activeOnly = await compiler.compile({
      naturalLanguage: 'Exclude inactive staff',
      config: richCfg,
    });
    expect(activeOnly.result?.rows.map((r) => r.name)).toEqual(['Alice', 'Bob', 'Dan']);

    const noEmail = await compiler.compile({
      naturalLanguage: 'Show staff missing email',
      config: richCfg,
    });
    expect(noEmail.sql).toContain('IS NULL');
    expect(noEmail.result?.rows.map((r) => r.name)).toEqual(['Dan']);

    // 7. Replacement follow-up replaces city filter instead of producing city = A AND city = B
    const c1 = await compiler.compile({
      naturalLanguage: 'Show customers from Mumbai',
      config: cfg,
    });
    const c2 = await compiler.compile({
      naturalLanguage: 'Instead show customers from Delhi',
      config: cfg,
      previousSql: c1.sql,
      previousTurns: [{ userText: c1.naturalLanguage, sql: c1.sql, tableName: c1.intent.entity }],
    });
    expect(c2.sql).toContain("'Delhi'");
    expect(c2.sql).not.toContain("'Mumbai'");
    expect(c2.result?.rows).toEqual([{ id: 2, name: 'Sam', city: 'Delhi' }]);
  });

  it('extracts SQL cleanly from prose and catches invalid JOIN/UPDATE/INSERT columns', () => {
    const extracted = cleanSqlFromModelOutput(
      'You can use the following SQL statement:\n\nSELECT name, city FROM customers WHERE id = 1;\n\nThis returns row 1.'
    );
    expect(extracted).toBe('SELECT name, city FROM customers WHERE id = 1;');

    const joinIssues = validateSqlAgainstSchema(
      'SELECT customers.name, nonexistent_field FROM customers JOIN orders ON customers.id = orders.customer_id;',
      [
        { name: 'customers', type: 'table', columns: [{ name: 'id', type: 'INTEGER' }, { name: 'name', type: 'TEXT' }] },
        { name: 'orders', type: 'table', columns: [{ name: 'id', type: 'INTEGER' }, { name: 'customer_id', type: 'INTEGER' }] },
      ]
    );
    expect(joinIssues).toContain('Column "nonexistent_field" does not exist on tables [customers, orders].');

    const updateIssues = validateSqlAgainstSchema(
      "UPDATE customers SET bogus_col = 'X' WHERE id = 1;",
      [{ name: 'customers', type: 'table', columns: [{ name: 'id', type: 'INTEGER' }, { name: 'name', type: 'TEXT' }] }]
    );
    expect(updateIssues).toContain('Column "bogus_col" does not exist on table "customers".');
  });
});

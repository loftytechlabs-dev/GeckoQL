# AI SQL Compiler Architecture

GeckoQL's compiler (`@geckoql/compiler`) translates natural language requests into validated, dialect-specific SQL through 12 explicit stages:

1. **Natural Language Input & Session Context**: Detects standalone vs multi-turn follow-up prompts (`isFollowUpPrompt`).
2. **Intent Analysis** (`intentAnalyzer.ts`): Classifies requests into `retrieve`, `aggregate`, `modify`, `insert`, `delete`, `create_object`, `modify_schema`, `analyze_relationships`, `compare_datasets`, or `optimize_query`. Ambiguous requests (such as unqualified "best customers" or vague destructive requests) halt with a clarification prompt instead of guessing.
3. **Schema Context Retrieval** (`@geckoql/schema-engine`): Ranks tables by relevance to the prompt and includes 1-hop foreign-key neighbors so join paths remain intact without overflowing small context windows.
4. **Query Planning (`QueryIR`)** (`queryIr.ts`): Produces a structured Intermediate Query Representation (`targetTables`, `requiredColumns`, `joins`, `filters`, `grouping`, `aggregations`, `sorting`, `limit`) and validates it against live schema metadata.
5. **SQL Generation**: Compiles straightforward single-table and known-FK queries deterministically (`compileIrDeterministically`). Complex analytical queries invoke the configured model runner with schema context and dialect rules.
6. **SQL Parsing** (`sqlValidator.ts`): Verifies balanced quotes/parentheses, detects multi-statement payloads, and extracts referenced table identifiers.
7. **Schema & Semantic Validation**: Rejects nonexistent tables/columns and verifies requested filters, aggregations, joins, sorting, and limits. Runs controlled repair passes (deterministic fixes + up to 2 model repair retries) if issues are found.
8. **Dialect Optimization** (`dialectEngine.ts`): Normalizes identifier quoting, date functions, `ILIKE`/`LIKE`, and `LIMIT`/`TOP` syntax for the active engine.
9. **Security Validation** (`@geckoql/security`): Enforces read-only mode, blocks multi-statements, detects missing `WHERE` clauses on `UPDATE`/`DELETE`, and prepares a read-only affected-row preview query.
10. **Execution Approval**: Pauses writes and destructive DDL/DML for explicit user confirmation.
11. **Database Execution**: Executes via the active `DatabaseAdapter` with timeout and cancellation support, invalidating cached schema on DDL/DML.
12. **Result Interpretation**: Produces result-grounded summaries (`resultSummarizer.ts`) and follow-up suggestions.

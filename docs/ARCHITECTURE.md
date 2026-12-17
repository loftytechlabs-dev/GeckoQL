# GeckoQL Desktop Architecture

GeckoQL Desktop is structured as a modular monorepo with strict separation of concerns between Electron main/backend services, IPC transport, and the React UI shell.

## Package Structure

- `packages/shared` — Shared TypeScript interfaces, typed errors, Zod schemas, and local `~/.geckoql` path constants. The storage path is retained for existing installations; the app ID is `com.loftytechlabs.geckoql`.
- `packages/protocol` — Strictly validated Electron IPC routes (`IPCRoutes`) and push events (`IPCEvents`).
- `packages/security` — OS-native `CredentialVault` (Electron `safeStorage` + AES-256-GCM fallback), `redactSensitiveText`, and the backend SQL Execution Policy Engine (`evaluateSqlSecurity`, `validateReadOnlySql`, `buildAffectedRowsPreviewSql`).
- `packages/persistence` — Local SQLite metadata repository (`~/.geckoql/geckoql.sqlite`) storing connection profiles (without secrets), query history, scripts, compiler sessions, workspaces, charts, pipelines, and audit logs.
- `packages/db-adapters` — Extensible `DatabaseAdapter` implementations for SQLite (`node:sqlite` + CLI fallback), PostgreSQL (`pg`), MySQL & MariaDB (`mysql2`), DuckDB (`duckdb` CLI), SQL Server (`sqlcmd`), and LoftyDB (HTTP).
- `packages/schema-engine` — Schema caching, invalidation, relevance ranking for large schemas, dialect function catalogs, and heuristic relationship inference (`inferred: true`).
- `packages/compiler` — 12-stage AI SQL Compiler (`SqlCompilerPipeline`), 10-intent analyzer, `QueryIR`, deterministic SQL compiler, structural SQL parser/validator, dialect normalizer, and `EXPLAIN` optimization analyzer.
- `packages/models` — Curated database GGUF catalog, Hugging Face API search, resumable HTTP `Range` downloader with SHA-256 verification, and capability registry.
- `packages/runtime-engines` — Native `llama-server` binary manager and process supervisor (Metal, CUDA, CPU).
- `packages/inference` — Unified provider interface (`local_llama`, `zaylo`, `ollama`, `openai_compatible`), explicit schema transmission privacy gate, and `AdaptiveModelRouter`.
- `packages/monitoring` — Real host CPU, RAM, GPU (when supported), active DB queries, and redacted runtime logs.
- `packages/pipelines` — DAG pipeline runner supporting CSV, Excel, JSON, DB sources, in-memory SQL transforms, joins, aggregations, dry runs, and approval-gated DB writes.
- `apps/desktop` — Electron main/preload + React 19 + Vite + Monaco Editor + Apache ECharts + React Flow + `@tanstack/react-virtual`.

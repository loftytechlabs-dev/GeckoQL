# Database Adapters Guide

All engines implement `DatabaseAdapter` in `packages/db-adapters/src/adapter.ts` and report explicit `DatabaseCapabilities`.

| Engine | Driver / Transport | SSL | Transactions | EXPLAIN | Query Cancel |
| --- | --- | --- | --- | --- | --- |
| SQLite | `node:sqlite` + `sqlite3` CLI fallback | N/A (local) | Yes (`BEGIN`/`COMMIT`/`ROLLBACK`) | `EXPLAIN QUERY PLAN` | Yes |
| PostgreSQL | `pg` native client | Yes | Yes | `EXPLAIN (FORMAT JSON)` | Yes (`pg_cancel_backend`) |
| MySQL / MariaDB | `mysql2/promise` | Yes | Yes | `EXPLAIN FORMAT=JSON` | Yes (`KILL QUERY`) |
| DuckDB | `duckdb` CLI | N/A | Single-statement | `EXPLAIN` | Process `SIGTERM` |
| SQL Server | `sqlcmd` CLI | Yes | Single-statement | `SHOWPLAN_TEXT` | Process `SIGTERM` |
| LoftyDB | HTTP (`/collections`, `/sql`) | No | No (reported unsupported) | No (reported unsupported) | `AbortController` |

Passwords are never stored in SQLite; they are stored in `CredentialVault` backed by Electron `safeStorage` (macOS Keychain / Windows DPAPI / Linux Secret Service).

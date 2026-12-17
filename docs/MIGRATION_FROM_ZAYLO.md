# Migration Strategy for Zaylo Query Users

Query functionality previously embedded inside Zaylo's Playground has been extracted into **GeckoQL Desktop** (`com.loftytechlabs.geckoql`) with independent storage (`~/.geckoql/`) and build pipelines. The storage path retains its previous name so existing data remains available.

## What Changed in Zaylo

- The **Query** mode toggle, database connection modal, schema drawer, inline SQL result cards, and `sql:*` IPC handlers were removed from Zaylo's Playground.
- Zaylo's normal AI conversations, personas, RAG, image generation, LoftyDB memory, and historical chat records remain intact.
- Existing historical Zaylo chat messages containing saved SQL blocks render safely as read-only SQL/result summaries inside Zaylo.

## Migrating to GeckoQL Desktop

1. **Databases**: Open **Connect Database** in GeckoQL (`⌘K` → *Connect to Database*). GeckoQL automatically discovers local SQLite files, PostgreSQL (`5432`), MySQL/MariaDB (`3306`), DuckDB, SQL Server, and LoftyDB instances.
2. **Existing GGUF Models**: Instead of re-downloading models stored in `~/.local-ai-server/models` or another directory, open **Model Playground → Storage Dir** or **Import Local GGUF** in GeckoQL to reuse existing `.gguf` weights immediately.
3. **Optional Zaylo Inference Reuse**: To route inference to a running Zaylo desktop server, add Zaylo as an external provider in GeckoQL **Settings → Inference Providers** (`http://127.0.0.1:4444/v1`).

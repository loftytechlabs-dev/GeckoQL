<div align="center">

<img src="assets/logo.png" alt="GeckoQL Logo" width="96" />

# GeckoQL

**AI-Native Database Intelligence Platform by Lofty Tech Labs**

Think in language. Execute in SQL. Combine a 12-stage natural-language-to-SQL compiler, native `gecko.cpp` local C++20 inference, a Monaco SQL Studio, visual ER schema exploration, 120-chart visual analytics, and DAG data pipelines across macOS, Windows, and Linux with zero mandatory cloud dependency.

[![Release](https://img.shields.io/badge/Release-v1.0.0-111827.svg?style=flat-square)](https://github.com/loftytechlabs-dev/GeckoQL/releases)
[![Inference Engine](https://img.shields.io/badge/Inference-gecko.cpp%20C%2B%2B20-107E57.svg?style=flat-square)](#geckocpp-inference-benchmarks)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-18181b.svg?style=flat-square)](#installers)
[![License: MIT](https://img.shields.io/badge/License-MIT-374151.svg?style=flat-square)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6.svg?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Electron](https://img.shields.io/badge/Desktop-Electron%2034-1f2937.svg?style=flat-square&logo=electron&logoColor=white)](#monorepo-architecture)
[![Databases](https://img.shields.io/badge/SQL%20Adapters-7%20Engines-0f766e.svg?style=flat-square)](#database-engines--connectivity)

<br />

[Installers](#installers) | [Highlights](#core-workspaces) | [Architecture](#system-architecture) | [12-Stage Compiler](#12-stage-ai-sql-compiler) | [Visual Interface](#visual-interface) | [Database Engines](#database-engines--connectivity) | [Model Playground](#model-playground--device-intelligence) | [Benchmarks](#geckocpp-inference-benchmarks) | [Development](#cross-platform-build-and-packaging)

</div>

---

## Core Workspaces

| Workspace | Capabilities |
| :--- | :--- |
| **Home** | Live workspace landing view showing active connections, recent SQL executions, compiled queries, saved chats, and the top local model matched to your hardware. |
| **AI Compiler** | Conversational database compiler with session memory, multi-turn follow-up scoping, expandable 12-stage **Compiler Inspector**, schema sidebar, and interactive data grids. |
| **SQL Studio** | Multi-tab Monaco SQL editor with schema-aware autocomplete, formatting, split editors, `BEGIN` / `COMMIT` / `ROLLBACK` transactions, `EXPLAIN` plans, optimization diffs, and Schema-Grounded AI Assist. |
| **Database Explorer** | Tree browser for tables, views, columns, primary/foreign keys, indexes, constraints, triggers, stored procedures, live table data preview, and DDL inspection. |
| **Model Playground** | Curated & Hugging Face GGUF marketplace, **device-based hardware efficiency recommendations** (Metal / CUDA / CPU), resumable SHA-256 verified downloads, SQL testing lab, and adaptive routing policies. |
| **Visual Intelligence** | 120-chart analytics studio powered by Apache ECharts, D3, MapLibre GL, and WebGL alongside interactive React Flow ER diagrams distinguishing declared vs inferred foreign keys. |
| **Data Pipelines** | Visual DAG workflow editor connecting CSV, Excel, JSON, and SQL database sources with transforms, filters, joins, aggregations, dry runs, and approval-gated destination writes. |
| **Procedures & Triggers** | Dialect-aware AI drafting and review workflow for stored procedures, triggers, and cursor snippets across SQLite, PostgreSQL, MySQL, MariaDB, and SQL Server. |
| **System Monitor & Validation** | Real-time OS CPU/RAM/GPU metrics, active query monitoring, structured logs, and the **gecko.cpp Validation** laboratory with JSON/CSV/HTML report exports. |

---

## Installers

Cross-platform desktop bundles are built via [`.github/workflows/ci-release.yml`](.github/workflows/ci-release.yml) and [`scripts/package-desktop.mjs`](scripts/package-desktop.mjs) for macOS, Windows, and Linux:

| Operating System | Architecture | Package Format | Release Artifact |
| :--- | :--- | :---: | :--- |
| **macOS** | Apple Silicon (`arm64`) | `.dmg` / `.zip` | [`GeckoQL-1.0.0-mac-arm64.dmg`](https://github.com/loftytechlabs-dev/GeckoQL/releases/latest) |
| **macOS** | Intel (`x64`) | `.dmg` / `.zip` | [`GeckoQL-1.0.0-mac-x64.dmg`](https://github.com/loftytechlabs-dev/GeckoQL/releases/latest) |
| **Windows** | Windows 10 / 11 (`x64`) | `.exe` (NSIS & Portable) | [Releases — Windows x64](https://github.com/loftytechlabs-dev/GeckoQL/releases/latest) |
| **Linux** | Universal / Debian (`x64`) | `.AppImage` / `.deb` | [Releases — Linux x64](https://github.com/loftytechlabs-dev/GeckoQL/releases/latest) |

---

## System Architecture

GeckoQL separates UI presentation in the sandboxed renderer from database adapters, schema introspection, security policies, SQLite persistence, and native local inference in Electron's main process over a strict IPC allowlist ([`preload.cjs`](apps/desktop/electron/preload.cjs)):

```text
+----------------------------------------------------------------------------------------+
|                        GECKOQL DESKTOP (React 19 + TypeScript + Vite)                  |
|   Home · AI Compiler · SQL Studio · Explorer · Models · Visual Studio · Pipelines     |
+----------------------------------------------------------------------------------------+
                                           |
                        Strict ContextBridge IPC Allowlist (preload.cjs)
                                           |
                                           v
+----------------------------------------------------------------------------------------+
|                         ELECTRON MAIN ORCHESTRATOR (handlers.ts)                       |
+--------------------------+-------------------------------+-----------------------------+
|  12-Stage SQL Compiler   |  Inference & Model Manager    |  Persistence & Vault        |
|  - IntentAnalyzer        |  - gecko.cpp Engine (:11472)  |  - ~/.geckoql/geckoql.sqlite|
|  - SchemaIntelligence    |  - Built-in GGUF Runtime      |  - OS SafeStorage / Vault   |
|  - QueryIR + Dialect     |  - Zaylo / Ollama / OpenAI    |  - History / Scripts / DAGs |
|  - SqlValidator & Policy |  - Device Fit & Router        |  - Security Audit Log       |
+--------------------------+-------------------------------+-----------------------------+
             |                                                             |
             v                                                             v
+-----------------------------------------------+         +------------------------------+
|  Database Adapters (@geckoql/db-adapters)     |         |  Local AI Hardware Layer     |
|  SQLite · PostgreSQL · MySQL · MariaDB        |         |  Metal · CUDA · AVX2 / NEON  |
|  SQL Server (MSSQL) · DuckDB · LoftyDB        |         |  Apple Accelerate BLAS       |
+-----------------------------------------------+         +------------------------------+
```

---

## 12-Stage AI SQL Compiler

Rather than executing raw LLM output directly against live databases, every natural-language request flows through a deterministic-first, validated compilation pipeline ([`compilerPipeline.ts`](packages/compiler/src/compilerPipeline.ts)):

```text
Natural Language Input
  -> [1]  Intent Analysis (retrieve, aggregate, insert, update, delete, DDL, compare, optimize, explain)
  -> [2]  Schema Context Retrieval (ranked tables, column types, declared + inferred FKs)
  -> [3]  Query Planning (structured QueryIR validation)
  -> [4]  SQL Generation (deterministic QueryIR compilation first; model-assisted for complex SQL)
  -> [5]  SQL Parsing (balanced quotes/parens, statement classification, multi-statement detection)
  -> [6]  Schema & Semantic Validation (unknown tables/columns, JOIN/UPDATE/INSERT column checks, controlled repair)
  -> [7]  Dialect Optimization (PostgreSQL, MySQL/MariaDB, SQLite, DuckDB, MSSQL, LoftyDB rules)
  -> [8]  Security Validation (read-only by default, WHERE verification on UPDATE/DELETE, affected-row preview)
  -> [9]  Execution Approval Gate (explicit confirmation required for mutations & DDL)
  -> [10] Database Execution (parameterized, timeout-bounded, cancellable)
  -> [11] Result Verification & Natural-Language Interpretation + Follow-Up Suggestions
```

---

## Visual Interface

### Home Workspace & Live Activity
Real-time workspace pulse, quick-question compiler entry, recent SQL executions, saved chats, active connections, and the top recommended local model for your hardware.

<p align="center">
  <img src="assets/screenshots/home.png" alt="GeckoQL Home Workspace by Lofty Tech Labs" width="100%" />
</p>

### AI Compiler & 12-Stage Pipeline Inspector
Conversational SQL workspace with deterministic/model compilation traces, multi-turn table context retention, interactive data grids, CSV/chart handoffs, and full Compiler Inspector diagnostics.

<p align="center">
  <img src="assets/screenshots/compiler.png" alt="GeckoQL AI Compiler Workspace" width="100%" />
</p>

### Professional SQL Studio
Multi-tab Monaco SQL editor with schema-aware autocomplete, stateful transactions (`BEGIN` / `COMMIT` / `ROLLBACK`), `EXPLAIN` plan analysis, and schema-grounded AI SQL drafting.

<p align="center">
  <img src="assets/screenshots/studio.png" alt="GeckoQL SQL Studio Workspace" width="100%" />
</p>

### Database Explorer
Interactive schema browser for tables, views, columns, indexes, foreign keys, triggers, and live paginated table previews.

<p align="center">
  <img src="assets/screenshots/explorer.png" alt="GeckoQL Database Explorer" width="100%" />
</p>

### Model Playground & Device-Based Suggestions
Hardware-aware compatibility scoring (`Best for This Device`, `Fast & Efficient`, `Balanced Fit`) computed from real host RAM, CPU threads, and Metal/CUDA VRAM budgets alongside live resumable GGUF download tracking.

<p align="center">
  <img src="assets/screenshots/models.png" alt="GeckoQL Model Playground with Device Recommendations" width="100%" />
</p>

### Visual Intelligence Studio
120-chart interactive visual analytics workspace powered by Apache ECharts, D3, MapLibre GL, and WebGL alongside drag-and-drop field mapping, visual inspector, live data preview, and ER schema diagrams.

<p align="center">
  <img src="assets/screenshots/visual.png" alt="GeckoQL Visual Intelligence Studio" width="100%" />
</p>

---

## Database Engines & Connectivity

All database connections default to **Read-Only protection** unless explicitly unlocked by the user, with passwords isolated in the OS credential vault:

| Engine | Schema Introspection | Parameterized Queries | Transactions | Execution Plans (`EXPLAIN`) | SSL / TLS |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **SQLite** | Tables, Views, FKs, Indexes, Triggers | Yes | Yes | `EXPLAIN QUERY PLAN` | Local File |
| **PostgreSQL** | Schemas, Tables, FKs, Indexes, Functions | Yes | Yes | `EXPLAIN (FORMAT JSON)` | Yes |
| **MySQL / MariaDB** | Tables, Views, FKs, Indexes, Routines | Yes | Yes | `EXPLAIN FORMAT=JSON` | Yes |
| **Microsoft SQL Server** | Schemas, Tables, FKs, Indexes, Routines | Yes | Yes | `SET SHOWPLAN_TEXT` | Yes |
| **DuckDB** | Tables, Views, Types | Yes | Yes | `EXPLAIN` | Local / Memory |
| **LoftyDB** | Collections & Schemas | HTTP SQL | Auto | Endpoint Metadata | Optional TLS |

---

## Model Playground & Device Intelligence

- **Curated + Hugging Face GGUF Discovery**: Includes SQL-tuned checkpoints (`Qwen2.5-Coder 1.5B / 3B / 7B`, `Gemma 2 2B`, `Llama 3.2 3B`, `DeepSeek-Coder 6.7B`, `SmolLM2 135M`) plus live Hugging Face GGUF repository search and local `.gguf` file import.
- **Hardware Fit Engine ([`modelCompatibility.ts`](packages/shared/src/modelCompatibility.ts))**: Inspects actual host RAM headroom, CPU core/thread count, and GPU backend/VRAM budget to recommend efficient models and GPU layer offloads without fabricated metrics.
- **Resumable Downloads**: Streams GGUF files to `.downloading` temporary files with pause/resume, cancel, disk-space pre-checks, and optional SHA-256 verification.
- **Privacy-First Providers**: Supports `gecko.cpp`, built-in local GGUF runtime, optional external Zaylo (`:4444/v1`), Ollama (`:11434`), and OpenAI-compatible endpoints — never sending schema metadata externally unless explicitly enabled.

---

## `gecko.cpp` Inference Benchmarks

Measured on real local hardware (`Intel Core i7-9750H`, 16 GB RAM, `AVX2 + FMA + F16C`, `AMD Radeon Pro 5300M` 4,080 MB Metal VRAM) and documented in `gecko.cpp`:

| Model (`GGUF`) | Backend | Load Time | Median Prefill | Median Decode | Median TTFT | Peak RSS |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `SmolLM2-135M-Instruct Q8_0` | `gecko.cpp` CPU (`AVX2`) | `88.31 ms` | `275.59 tok/s` | `72.66 tok/s` | `131.02 ms` | `336.9 MB` |
| `SmolLM2-135M-Instruct Q8_0` | `gecko.cpp` Metal (`5300M`) | `104.28 ms` | `81.53 tok/s` | `17.54 tok/s` | `442.04 ms` | `474.4 MB` |
| `Qwen2.5-Coder 1.5B Q4_K_M` | `gecko.cpp` CPU (`AVX2`) | `190.91 ms` | `20.00 tok/s` | `11.87 tok/s` | `1601.06 ms` | `1206.8 MB` |
| `Qwen2.5-Coder 1.5B Q4_K_M` | `gecko.cpp` Metal (`5300M`) | `176.71 ms` | `20.45 tok/s` | `9.46 tok/s` | `1566.29 ms` | `2145.2 MB` |

- **SQL Execution Accuracy (`Qwen2.5-Coder 1.5B Q4_K_M` + SQLite Read-Only)**: `7/7 (100.0%)` syntax validity and exact row-level match across joins, aggregations, `HAVING` duplicate checks, subqueries, and window functions, with `4/4` destructive-query safety blocks passing.

---

## Monorepo Architecture

```text
geckoql-desktop/
├── apps/
│   └── desktop/
│       ├── electron/
│       │   ├── main/            # BrowserWindow setup, Dock/window icon, app lifecycle
│       │   ├── ipc/             # Validated IPC handlers & gecko.cpp validation suite
│       │   └── preload.cjs      # Strict contextBridge channel allowlist
│       └── src/
│           ├── components/      # CommandPalette, ConnectionModal, SqlResultGrid, Analytics Studio adapters
│           ├── stores/          # Zustand application & download state
│           └── workspaces/      # Home, AI Compiler, SQL Studio, Explorer, Models, Visual, Pipelines, Validation
├── packages/
│   ├── analytics-studio/        # 120-chart visual grammar, semantic calculations, statistics & SQL builder
│   ├── compiler/                # Intent analyzer, QueryIR, Dialect engine, SQL validator, optimizer, pipeline
│   ├── db-adapters/             # SQLite, Postgres, MySQL, MariaDB, MSSQL, DuckDB, LoftyDB adapters
│   ├── hardware/                # Real CPU, RAM, GPU (Metal/CUDA/Vulkan) & disk telemetry scanner
│   ├── inference/               # Unified InferenceService & adaptive complexity model router
│   ├── models/                  # Curated catalog, Hugging Face search, resumable downloader, ModelManager
│   ├── monitoring/              # Live CPU/RAM/GPU metrics sampler & structured diagnostics logger
│   ├── persistence/             # SQLite metadata store (profiles, history, scripts, sessions, pipelines)
│   ├── pipelines/               # DAG pipeline runner (CSV/Excel/JSON/DB sources, transforms, exports)
│   ├── protocol/                # End-to-end typed Electron IPC schemas and route definitions
│   ├── runtime-engines/         # Local GGUF & gecko.cpp process lifecycle managers
│   ├── schema-engine/           # Introspection caching, table ranking, inferred FK heuristics
│   ├── security/                # OS vault encryption, SQL safety evaluator, audit logging
│   └── shared/                  # Shared TypeScript domain types, device fit analyzer, constants
├── gecko.cpp/                   # Standalone C++20 inference engine (tensor core, GGUF, Metal, AVX2, server, CLI)
│   ├── shaders/metal/           # Native Apple Metal compute shaders (F32, F16, Q8_0, Q4_K, Q6_K, RMSNorm, SwiGLU)
│   ├── src/                     # Transformer forward pass, tokenizer, KV cache, quantization, SQL engine
│   └── tests/                   # CTest numerical parity, ASan/UBSan reliability, & stress suites
├── scripts/
│   └── package-desktop.mjs      # Cross-platform build + electron-builder packager + SHA256SUMS generator
├── docs/                        # Architecture, Compiler, Database Adapters, Local Inference & Packaging guides
└── tests/                       # Vitest unit & integration suites across compiler, adapters, IPC, models, and BI
```

---

## Cross-Platform Build and Packaging

### Prerequisites
- Node.js `>= 22.0.0`
- pnpm `>= 9.15.0`
- CMake `>= 3.20`, Ninja/Make, and a C++20 compiler (`clang++` on macOS, MSVC on Windows, `g++` on Linux) to build `gecko.cpp`.

### Build `gecko.cpp` Native Engine

```bash
cd gecko.cpp
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build -j
ctest --test-dir build --output-on-failure
cd ..
```

### Build from Source

```bash
# 1. Clone the repository
git clone https://github.com/loftytechlabs-dev/GeckoQL.git
cd GeckoQL

# 2. Install workspace dependencies
pnpm install

# 3. Build all 15 workspace packages + Electron desktop app
pnpm build

# 4. Run typechecking, linting, and the full test suite (11 files / 49 tests)
pnpm typecheck
pnpm lint
pnpm test

# 5. Launch GeckoQL Desktop in development mode
pnpm dev
```

### Package Installers

```bash
pnpm dist:mac     # macOS DMG + ZIP (arm64, x64) + SHA256SUMS.txt
pnpm dist:win     # Windows NSIS Installer + Portable EXE (x64)
pnpm dist:linux   # Linux AppImage + DEB (x64)
```

---

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [AI SQL Compiler Architecture](docs/COMPILER.md)
- [Database Adapters Guide](docs/DATABASE_ADAPTERS.md)
- [Local Inference & `gecko.cpp` Setup](docs/LOCAL_INFERENCE.md)
- [Zaylo Query Migration Strategy](docs/MIGRATION_FROM_ZAYLO.md)
- [Packaging & Deployment Guide](docs/PACKAGING_AND_DEPLOYMENT.md)
- [`gecko.cpp` Validation & Benchmark Report](gecko.cpp/GECKO_VALIDATION_REPORT.md)

---

## License

Distributed under the **MIT License**. Copyright (c) 2026 **Lofty Tech Labs**.

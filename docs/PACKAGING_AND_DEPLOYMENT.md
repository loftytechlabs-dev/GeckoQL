# Packaging & Deployment Guide — GeckoQL Desktop

This document covers building, signing, verifying, and distributing cross-platform installers for **GeckoQL Desktop** (LoftyTech Labs).

## 1. Prerequisites

- Node.js 22+
- `pnpm` 11+ (`pnpm@11.24.0`)
- Platform build tools:
  - **macOS**: Xcode Command Line Tools (builds `.dmg` and `.zip` for `arm64` and `x64`)
  - **Windows**: Windows 10/11 SDK or GitHub Actions `windows-latest` runner (builds NSIS installer + Portable `.exe`)
  - **Linux**: `ubuntu-latest` or Linux host with FUSE/dpkg tooling (builds `.AppImage` + `.deb`)

## 2. Pre-Packaging Verification

Always run the full verification suite before packaging:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

## 3. Packaging Commands

From the repository root:

```bash
pnpm dist:mac    # Output: apps/desktop/release/GeckoQL-<version>-mac-{arm64,x64}.{dmg,zip}
pnpm dist:win    # Output: apps/desktop/release/GeckoQL-<version>-win-x64.{exe}
pnpm dist:linux  # Output: apps/desktop/release/GeckoQL-<version>-linux-x64.{AppImage,deb}
```

Artifacts are written to `apps/desktop/release/`.

## 4. Bundled Assets & Native Dependencies

- **Renderer & Electron Main**: `dist/**/*` and `dist-electron/**/*` are bundled inside `app.asar`.
- **WASM & Native Binaries**: `**/*.wasm` (including `sql.js/dist/sql-wasm.wasm`) and `**/*.node` are unpacked via `asarUnpack`.
- **Icons & Entitlements**:
  - macOS: `apps/desktop/build/icon.icns`, `apps/desktop/build/entitlements.mac.plist`
  - Windows: `apps/desktop/build/icon.ico`
  - Linux: `apps/desktop/build/icon.png`
- **Local AI Runtime Discovery**:
  - `gecko.cpp` binary lookup checks `GECKO_BINARY_PATH` (and legacy `GECKO_BINARY_PATH`), `~/.geckoql/runtimes/{gecko,gecko}/`, bundled `process.resourcesPath`, and system `PATH`.
  - `llama-server` manages per-user installation inside `~/.geckoql/runtimes/`.

## 5. Code Signing & Notarization (CI / Production)

Set these secrets in CI (`.github/workflows/ci-release.yml`) for signed distribution:

- **macOS**: `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`
- **Windows**: `CSC_LINK` (Authenticode PFX base64), `CSC_KEY_PASSWORD`

When `CSC_LINK` is unset during local development, `electron-builder` performs ad-hoc local packaging without contacting Apple or external signing servers.

## 6. Release Checksums & Verification

Before distributing release artifacts, generate and publish `SHA256SUMS.txt`:

```bash
cd apps/desktop/release
shasum -a 256 GeckoQL-* > SHA256SUMS.txt
```

CI automatically runs `verify` (`typecheck`, `lint`, `build`, `test`) on pushes/PRs to `main`, and runs the cross-platform `package` matrix on `v*` tags.

# MediaShrink Studio — Phase 3 / S-02 Technical Spike Report
**Gate:** Stage 0 — **S-02** (`better-sqlite3` inside Electron + WAL + `@electron/rebuild` + `asarUnpack`)  
**Date:** 2026-11-16  
**Container Status:** **Local Spike & Tests PASS (17/17 across S-01/S-02/UX)**  
**Windows Electron & Packaged `.asar` Status:** **`Blocked by Environment`** *(See `planning/phase-3/S02_WINDOWS_VERIFICATION.md`)*

---

## 1. Official Gate Identification & Roadmap Reconciliation

Per `/planning/phase-2/IMPLEMENTATION_ROADMAP.md` (Stage 0: Technical Spikes):
- **S-01** *(Completed)*: Electron + Vite + TypeScript Security Foundation (`contextIsolation: true`, `sandbox: true`, strict CSP, hardened IPC).
- **S-02** *(This Gate)*: **Technical Spike verifying `better-sqlite3` inside Electron on Windows**:
  - Install `better-sqlite3` (plus `@types/better-sqlite3` and `@electron/rebuild`).
  - Evaluate `@electron/rebuild` and N-API loading against Electron `45.3.2`.
  - Implement an isolated minimal spike table probe inside `userData` using `PRAGMA journal_mode = WAL`, `wal_checkpoint(TRUNCATE)`, and reopen persistence verification.
  - Codify `asarUnpack` configuration to prevent `app.asar` native `.node` load failures on Windows.

### Roadmap Discrepancy Clarified
- `/planning/phase-3/UX_HARDENING_REPORT.md` (Section 3, line 35) previously referred to `"Vertical Slice #1 (S-02 — Real Image Pipeline & SQLite Integration)"`.
- Per the authoritative `/planning/phase-2/IMPLEMENTATION_ROADMAP.md`, **`S-02` is strictly a Technical Spike for `better-sqlite3`**, preceding `S-03` (`sharp`), `S-04` (`mediashrink-file://` + D&D), `S-05` (`ZIP`), Stage 1 (Production SQLite schemas & Repositories), and Stage 2 (Image Vertical Slice #1).
- Accordingly, **zero** production schemas, repositories, `sharp`, ZIP packages, UI changes, or IPC contract changes were introduced in this gate.

---

## 2. Modified & Created Files

| File | Action | Purpose |
|---|---|---|
| `electron/spikes/s02SqliteSpike.ts` | **Created & Hardened** | Isolated Stage 0 `runS02SqliteSpike(storageDir)` probe: creates `s02-spike.sqlite`, enables `PRAGMA journal_mode = WAL`, `synchronous = NORMAL`, `foreign_keys = ON`, writes/reads parameterized row on `s02_spike_probe`, runs `wal_checkpoint(TRUNCATE)`, closes cleanly, reopens readonly to verify `journal_mode = wal` and persisted row (`reopenVerified`), and reports exact `resolvedBinaryPath` + N-API runtime info. |
| `electron/main.ts` | **Modified** | Added opt-in CLI diagnostic flag `--s02-sqlite-spike` (`MEDIASHRINK_S02_SPIKE=1`) inside `app.whenReady()` calling `runS02SqliteSpike(app.getPath('userData'))`, printing structured JSON, and exiting without touching IPC or Renderer. |
| `electron-builder.yml` | **Created (Baseline Only)** | Added S-02 packaging baseline with `asar: true` and `asarUnpack: ["**/node_modules/better-sqlite3/**"]`. Commercial distribution settings and `electron-builder` dependency remain deferred per scope rules. |
| `package.json` | **Modified** | Added `better-sqlite3` (`^13.2.0`) to `dependencies`; `@types/better-sqlite3` (`^9.6.0`) and `@electron/rebuild` (`^4.2.1`) to `devDependencies`; added `"test:s02"` and `"rebuild:electron"` scripts. |
| `tests/s01.test.ts` | **Modified** | Updated S-01 regression dependency guard so `better-sqlite3` is permitted from S-02 onward while `sharp`, `yauzl`, `archiver`, `yazl`, and `ffmpeg-static` remain strictly excluded. |
| `tests/s02.test.ts` | **Created & Updated** | 4-part automated test suite verifying scope/IPC boundaries, N-API v10 & `win32` prebuilds, `electron-builder.yml` `asarUnpack` + `main.ts` hook, and live compiled CJS WAL write/checkpoint/reopen persistence. |
| `planning/phase-3/S02_SPIKE_REPORT.md` | **Updated** | This S-02 spike report. |
| `planning/phase-3/S02_WINDOWS_VERIFICATION.md` | **Created** | Detailed Windows runtime & binary N-API verification audit and remaining Windows test runbook. |

---

## 3. Dependencies Installed & ABI / N-API Verification Findings

- **Installed:** `better-sqlite3@^13.2.0` (MIT, SQLite `3.54.1`), `@types/better-sqlite3@^9.6.0`, `@electron/rebuild@^4.2.1`.
- **Confirmed Absent:** `sharp`, `yauzl`, `archiver`, `yazl`, `ffmpeg-static`, `electron-builder`.
- **Verified Loading & ABI Architecture:**
  - `better-sqlite3@13.2.0` (`lib/index.js` -> `lib/binding.js`) compiles against **`NAPI_VERSION=10`** (`node-addon-api@^8.0.0`, `"gypfile": false`) and bundles `win32-x64.node` (PE32+ x86-64, 62 N-API symbols) and `win32-arm64.node` (PE32+ Aarch64, 62 N-API symbols), with **zero** V8/NAN symbols (`NODE_MODULE_VERSION`, `v8::Isolate`).
  - `node_modules/electron/dist/electron` (`45.3.2`, `abi_version = 150`) exposes 205 N-API symbols covering **100%** of the N-API symbols required by `win32-x64.node` and `win32-arm64.node`.
  - **Rebuild Caveat:** Because `lib/binding.js` checks `build/Debug/` and `build/Release/` before `prebuilds/`, running `electron-rebuild` creates overrides when C++ tools exist and fails when `make`/MSVC is absent (`ENOENT: make` in this container). Thus `electron-rebuild` is kept as an explicit diagnostic/fallback script rather than a forced `postinstall` hook, while Windows runtime verification inside `electron.exe` remains mandatory.

---

## 4. Actual Verification & Test Results

| Check | Command | Outcome | Notes |
|---|---|---|---|
| **TypeScript Lint** | `npm run lint` | **PASS** | Renderer & Electron strict TS checks clean |
| **Production Build** | `npm run build` | **PASS** | Emits `dist/` and `dist-electron/electron/spikes/s02SqliteSpike.js` & `dist-electron/electron/main.js` |
| **S-01 Regression Suite** | `npm run test:s01` | **7 / 7 PASS** | Security invariants, CSP, sender checks, preload isolation preserved |
| **S-02 Spike Suite** | `npm run test:s02` | **4 / 4 PASS** | Scope guard, N-API v10 & `win32-x64`/`win32-arm64` prebuilds, `asarUnpack`, live CJS WAL + `checkpointTruncated` + `reopenVerified` |
| **UX-Hardening Suite** | `npm run test:ux` | **6 / 6 PASS** | Zero UI or UX regressions |
| **Compiled Spike Diagnostic** | `node` -> `dist-electron/electron/spikes/s02SqliteSpike.js` | **PASS** | `walEnabled: true`, `journalMode: "wal"`, `walSidecarObserved: true`, `checkpointTruncated: true`, `reopenVerified: true`, `sqliteVersion: "3.54.1"`, `bindingMode: "prebuild"` |
| **`@electron/rebuild` Check** | `npx electron-rebuild -w better-sqlite3` | **FAIL (Missing `make` in Container)** | `ENOENT: make`; `node_modules/better-sqlite3/build` cleaned afterward |
| **Electron Runtime `--s02-sqlite-spike`** | `./node_modules/.bin/electron . --s02-sqlite-spike --no-sandbox` | **Blocked by Environment** | `EXIT_CODE:127` (`libgtk-3.so.0: cannot open shared object file`) in headless Linux container |
| **Windows `electron.exe` & Packaged `.asar` Launch** | `npx electron . --s02-sqlite-spike` / Windows packager | **Blocked by Environment** | No Windows Desktop OS or `electron-builder` binary packaging runner available in container |

---

## 5. Final Gate Decision

- **Container Verification:** **PASS** (17/17 tests + `lint` + `build` + N-API binary inspection).
- **Windows Runtime & Packaging Verification:** **`Blocked by Environment`** — see `planning/phase-3/S02_WINDOWS_VERIFICATION.md` for the exact Windows PowerShell command list and packaging gaps.
- **Gate Stop:** Stopped cleanly before **S-03**. Do **not** begin `S-03` until Windows verification passes and the project owner approves proceeding.

# MediaShrink Studio — Phase A-03 Closure & Audit Report
## Sharp UtilityProcess Worker Isolation & Image Cancellation

- **Stage:** `A-03`
- **Date:** `2026-11-29`
- **Verdict:** **PASS**
- **Platform Verified:** Windows 11 x64, Node `v24.22.0`, Electron `45.3.3`, Sharp `0.35.5` (`libvips 8.18.7`)

---

## 1. Files Created & Modified

### Created
- `electron/workers/mediaWorker.ts` — Isolated worker entrypoint supporting Electron `utilityProcess` (`process.parentPort`) and Node `child_process.fork` (`process.send` / `process.on('message')`), executing `optimizeImage` and `inspectImageFile` outside the Main Process.
- `electron/services/mediaWorkerClient.ts` — Worker lifecycle manager (`MediaWorkerClient`, `getSharedMediaWorkerClient`, `shutdownSharedMediaWorkerClient`) handling worker spawning, PID inspection, `jobId` correlation, progress streaming, `AbortSignal` cancellation, temp cleanup, retired-adapter exit isolation, and crash recovery / auto-respawn.
- `tests/a03-sharp-worker-isolation.test.ts` — Dedicated A-03 test suite (5 integration/runtime tests).
- `scripts/a03-electron-probe.cjs` — Live Windows `electron.exe` runtime verification script proving real `utilityProcess.fork` isolation, WebP/AVIF/PNG optimization, `AbortSignal` cancellation, and crash recovery.
- `planning/production-audit/A03_SHARP_WORKER_ISOLATION.md` — This closure report.

### Modified
- `electron/services/imageOptimizer.ts` — Added optional `onTempFileCreated?: (tempPath: string) => void` hook on `OptimizationTask` so `mediaWorker` / `mediaWorkerClient` track and clean up active temp files on cancellation or crash.
- `shared/contracts.ts` — Added `MEDIA_CANCEL_FILE: 'media:cancelFile'` (invoke whitelist size `22 -> 23`), `MEDIA_IMAGE_PROGRESS: 'media:imageProgress'` (event-only), `ImageProgressEvent`, `jobId?: string` on `OptimizeFileInput`, `'cancelled'` + `cancelled?: boolean` on `OptimizeFileOutput`, and `cancelFile` + `onImageProgress` on `MediaBridge`.
- `electron/preload.ts` — Exposed `media.cancelFile(jobId)` (validating non-empty `jobId`) and `media.onImageProgress(callback)` (validating payload shape and returning an unsubscribe cleanup function), without exposing `ipcRenderer`.
- `electron/ipc/mediaHandlers.ts` — Routed `MEDIA_OPTIMIZE_FILE` through `getSharedMediaWorkerClient()`, added `activeImageJobs` tracking, `MEDIA_CANCEL_FILE` handler with sender ownership & idempotent completion checks, `MEDIA_IMAGE_PROGRESS` forwarding guarded by `sender.isDestroyed()`, window `destroyed` abort cleanup, and `shutdownSharedMediaWorkerClient()` inside `unregisterMediaIpcHandlers()`.
- `src/services/optimizationService.ts` — Wired `imageJobId`, `onImageProgress`, `AbortSignal` -> `cancelFile(imageJobId)`, `'cancelled'` item status handling, and `finally` listener cleanup.
- `tests/s01.test.ts`, `tests/s06-main-preload.test.ts`, `tests/s08-new-capabilities.test.ts` — Updated IPC channel count (`22 -> 23`) and `MediaBridge` key assertions.

---

## 2. Architecture & Worker Protocol

### Final Design
Image optimization (`sharp` / `libvips`) no longer executes inside the Electron Main Process. Instead:
1. Renderer calls `window.mediashrinkAPI.media.optimizeFile({ jobId, ... })`.
2. `mediaHandlers.ts` validates trusted sender, output directory containment, and `jobId` uniqueness, registers `activeImageJobs`, and delegates to `getSharedMediaWorkerClient().optimizeImage(...)`.
3. `MediaWorkerClient` spawns `dist-electron/electron/workers/mediaWorker.js` via `electron.utilityProcess.fork` in Electron (or `child_process.fork` under Node `tsx --test`).
4. `mediaWorker` runs `optimizeImage(...)`, reports `job_temp` immediately when the staging temp file is created, streams `image_progress` stages (`15% inspecting`, `45% optimizing`, `90% verifying`), and returns `optimize_image_result`.
5. `mediaHandlers.ts` checks `status === 'cancelled' || controller.signal.aborted` **before** calling `saveOptimizedFileAtomic`, ensuring no partial or cancelled output is ever written to the destination directory.

### Main <-> Worker Message Protocol
- **Main -> Worker:**
  - `{ type: 'ping', id }`
  - `{ type: 'optimize_image', id, jobId, task }`
  - `{ type: 'cancel_job', jobId }`
  - `{ type: 'simulate_crash', id, exitCode? }`
  - `{ type: 'shutdown' }`
  - Legacy protocol compatibility preserved for `tests/s07-image-optimizer.test.ts`: `{ type: 'inspect', id, filePath }` and `{ type: 'optimize', id, task }`
- **Worker -> Main:**
  - `{ type: 'pong', id, pid, versions: { sharp, vips } }`
  - `{ type: 'job_temp', id, jobId, tempPath }`
  - `{ type: 'image_progress', id, jobId, progress, stage }`
  - `{ type: 'optimize_image_result', id, jobId, cancelled, result }`

### Lifecycle, Cancellation & Crash Recovery
- **Serialized Client Queue:** `MediaWorkerClient` serializes jobs via `queueTail` so aborting or killing the worker for one cancelled job never terminates an unrelated concurrent job.
- **Cancellation (`AbortSignal`):** When `signal` aborts, `MediaWorkerClient` sends `cancel_job`, cleans any tracked `tempPath`, retires and terminates the worker (`retiredAdapters.add(adapter)` + `adapter.kill()`) so native `libvips` stops immediately, and resolves `{ ok: false, status: 'cancelled' }`.
- **Retired Adapter Guard (verified live in Electron):** Because `utilityProcess.kill()` emits `exit` asynchronously, `retiredAdapters` prevents a killed worker's delayed `exit` event from rejecting pings or jobs on a newly spawned worker.
- **Crash Recovery:** Unexpected non-zero `exit` cleans `activeJob.tempPath`, resolves the active job as `failed` without crashing the Main Process, clears `this.worker = null`, and auto-respawns a fresh worker on the next `ping` or `optimizeImage`.

---

## 3. Verification Results & Exit Codes

### 1. TypeScript Lint & Production Build
- Command: `npm.cmd run lint; npm.cmd run build`
- Result: **`LINT_EXIT=0`**, **`BUILD_EXIT=0`** (Renderer Vite build + `dist-electron` CommonJS build).

### 2. Live Windows Electron Runtime Probe (`electron.exe`)
- Command: `Start-Process -FilePath "node_modules\electron\dist\electron.exe" -ArgumentList "scripts\a03-electron-probe.cjs" -Wait -PassThru -NoNewWindow`
- Exit Code: **`ELECTRON_PROBE_EXIT=0`**
- Observed JSON Output:
  - `mainPid: 21764`, `electronVersion: "45.3.3"`
  - `isolation`: `pass: true`, `workerPid: 3068`, `environment: "electron-utility-process"`, `sharp: "0.35.5"`, `vips: "8.18.7"`
  - `formats`: `pass: true`, `webpSavedPct: 95.2`, `avifSavedPct: 95.9`, `pngSavedPct: 84.7`
  - `cancellation`: `pass: true`, `status: "cancelled"`
  - `crashRecovery`: `pass: true`, `crashTriggered: true`, `beforeCrashPid: 18392`, `crashedStatus: "failed"`, `respawnedPid: 5764`, `recoveredStatus: "done"`
  - `overall: "PASS"`

### 3. Full Sequential Test Suite
- Command: `npx.cmd tsx --test --test-concurrency=1 $files` (all `tests/*.test.ts` sorted)
- Exit Code: **`FULL_SUITE_EXIT=0`**
- Result: **`304 / 304` tests passed**, **`0` failed**, **`0` skipped** (including `A-03-01` through `A-03-05` and all `A-01`..`A-02.5` + `S-01`..`S-08` + `UX` + `G1` tests).

---

## 4. Verification Classification
- **Live Electron Runtime (`utilityProcess.fork` + Real Sharp + Crash + Cancel):** Verified (`ELECTRON_PROBE_EXIT=0`).
- **Node Runtime (`child_process.fork` + Real Sharp + IPC Handlers):** Verified (`A-03-01`..`A-03-04`).
- **Mocked Bridge (Renderer Queue Service `executeBatchOptimization`):** Verified (`A-03-05`), alongside full `A-02.5` UI queue tests.

## 5. Residual Risks
1. Under `tsx --test` in Node, `MediaWorkerClient` exercises the `child_process.fork` fallback; Electron's `utilityProcess.fork` path is verified via `scripts/a03-electron-probe.cjs` inside `electron.exe`.
2. Packaged ASAR (`electron-builder` installer) was not re-built in A-03 (`electron-builder.yml` already unpacks `**/node_modules/sharp/**` and `**/node_modules/@img/**`, verified in S-03).

---

## 6. STOP GATE
A-03 is complete and verified. Execution halts here per STOP GATE rules (A-04 / `QueueManager` / SQLite Session Recovery not started).

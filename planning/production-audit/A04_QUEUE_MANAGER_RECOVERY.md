# MediaShrink Studio — Phase A-04 Closure & Audit Report
## QueueManager, Backpressure & SQLite Session Recovery

- **Stage:** `A-04`
- **Date:** `2026-11-29`
- **Verdict:** **PASS**
- **Platform Verified:** Windows 11 x64, Node `v24.22.0`, Electron `45.3.3`, Sharp `0.35.5` (`libvips 8.18.7`), FFmpeg `9.0.1`
- **Schema & Packages Invariant:** Zero npm packages installed, `package.json` / lockfiles untouched, and SQLite schema (`002_align_schema.sql`) preserved unchanged (no `cancelled_items` column added).

---

## 1. Files Created & Modified

### Created
- `electron/services/queueManager.ts` — Main-process `QueueManager` implementing bounded image/video concurrency, `os.freemem()` backpressure, explicit `job_items.temp_path` tracking, `safeCleanupTrackedTempPath` containment inside `getTempDirectory()`, Pause/Resume/Cancel/CancelItem controls, late-result cancellation protection, Startup Recovery (`recoverInterruptedSessions`), same-`batchId` resumption (`resumeInterruptedBatch`), and `dismissInterruptedBatch`.
- `electron/ipc/queueHandlers.ts` — Trusted IPC handlers (`queue:start`, `queue:pause`, `queue:resume`, `queue:cancel`, `queue:cancelItem`, `queue:resumeInterrupted`, `batches:getInterrupted`, `batches:dismissInterrupted`) with `assertTrustedIpcSender`, `outputDirectory` + `subfolderPath` path containment checks, `queue:stateChanged` push notifications guarded by `!sender.isDestroyed()`, and clean worker shutdown in `unregisterQueueIpcHandlers`.
- `tests/a04-queue-manager-recovery.test.ts` — 6 integration/runtime tests (`A-04-01` .. `A-04-06`).
- `scripts/a04-electron-probe.cjs` — Live Windows `electron.exe` probe testing mixed parallel workers (`utilityProcess` pool + FFmpeg) and SQLite startup recovery with same-`batchId` resumption.
- `planning/production-audit/A04_QUEUE_MANAGER_RECOVERY.md` — This closure report.

### Modified
- `electron/services/mediaWorkerClient.ts` — Added `onTempFileCreated?: (tempPath: string) => void` callback forwarded from worker `job_temp` messages so `QueueManager` persists `temp_path` in SQLite.
- `electron/services/videoOptimizer.ts` — Added `onTempFileCreated?: (tempPath: string) => void` callback right after `firstTempPath` creation.
- `electron/database/repositories/JobItemsRepository.ts` — Added `setTempPath(id, tempPath)` helper.
- `electron/database/repositories/BatchesRepository.ts` — Added `listInterruptedBatches()` helper.
- `electron/database/repositories/BatchTransactionCoordinator.ts` — Added `recordItemCancelled`, `prepareInterruptedBatchForRecovery`, and `dismissInterruptedBatch` atomic SQLite transactions guarded by non-terminal status checks.
- `shared/contracts.ts` — Added 8 approved invoke channels (`31` total in `ALLOWED_INVOKE_CHANNELS`) plus `QUEUE_STATE_CHANGED` event channel, `QueueBridge`, and `BatchesBridge` recovery methods (`getInterrupted`, `dismissInterrupted`).
- `electron/preload.ts` — Mounted `queue` sub-bridge and `batches.getInterrupted` / `batches.dismissInterrupted` without exposing `ipcRenderer`.
- `electron/main.ts` — Runs `recoverInterruptedSessions()` after `databaseLifecycle.initialize()` and before `createMainWindow()`, registers `registerQueueIpcHandlers`, and unregisters on graceful shutdown.
- `src/services/optimizationService.ts` — Delegates Desktop real batches to `window.mediashrinkAPI.queue.start` + `queue.onStateChanged` while preserving compatibility with `media:*` unit mocks and Web Preview separation.
- `prototype/PrototypeApp.tsx` — Connects Desktop startup interrupted-batch detection (`hasRecoveryBanner`), real `Pause/Resume`, real `cancelItem`, and real `onDismissRecovery(resume)` (same-`batchId` resume vs permanent SQLite dismiss) while keeping Web Preview simulation strictly separated.
- `tests/s01.test.ts`, `tests/s06-main-preload.test.ts`, `tests/s08-new-capabilities.test.ts` — Updated IPC channel count (`23 -> 31`) and preload bridge key assertions.

---

## 2. Key Engineering Decisions

1. **Main Process Orchestration (`QueueManager`):** Keeping scheduling, SQLite transactions, backpressure, and cancellation inside Electron Main guarantees batch continuity across UI re-renders and eliminates IPC chatter per item update.
2. **Same-`batchId` Recovery (Model A):** Reusing the interrupted `batchId` fits `002_align_schema.sql` and `BatchTransactionCoordinator` natively. Completed (`done`) and skipped (`skipped`) items are mathematically rejected by SQLite transactions if ever retried, and `QueueManager` schedules only `pending | analyzing | ready` items after resetting crashed `processing` items back to `pending`.
3. **Explicit `temp_path` Containment Cleanup (`safeCleanupTrackedTempPath`):** Only deletes an explicit path stored in `job_items.temp_path` if `path.resolve(tempPath)` strictly resides inside `getTempDirectory()` (`mediashrink-studio-temp`). Never deletes files by filename prefix.
4. **Worker Pool Isolation for Parallel Sharp Jobs:** Each active image slot acquires an independent `MediaWorkerClient` instance from an idle pool up to `min(settings.workersCount, max(1, cpus - 1), 4)`, while `videoConcurrency` stays strictly `1`. Cancelling one image terminates only its own worker without interrupting concurrent image or video jobs.

---

## 3. Mandatory Verification Results & Exit Codes

### 1. Lint & Production Build
- `npm.cmd run lint`: **`LINT_EXIT=0`** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm.cmd run build`: **`BUILD_EXIT=0`** (Renderer Vite build + Electron CommonJS build)

### 2. Full Sequential Test Suite
- Command: `npx.cmd tsx --test --test-concurrency=1 $files` (all `tests/*.test.ts` sorted)
- Result: **`FULL_SUITE_EXIT=0`** — **310 / 310 tests passed**, `0` failed, `0` skipped (`45349.27ms`).
- Includes all **A-04 (`A-04-01` .. `A-04-06`)**, **A-03**, **A-02.1..A-02.5**, **A-01/A-01.1**, **S-01..S-08**, **G1**, and **UX** tests.

### 3. Live Windows Electron Runtime Probe (`electron.exe`)
- Command: `Start-Process -FilePath "node_modules\electron\dist\electron.exe" -ArgumentList "scripts\a04-electron-probe.cjs" -Wait -PassThru -NoNewWindow`
- Result: **`ELECTRON_A04_EXIT=0`**, **`overall: "PASS"`** (`electronVersion: "45.3.3"`, `mainPid: 24440`)
  - Mixed batch (3 Sharp images in parallel `utilityProcess` workers + 1 FFmpeg clip): `status: "completed"`, `completedItems: 4`, `peakImages: 3`, `peakVideos: 1`.
  - SQLite crash recovery probe: `recoveredCount: 1`, `staleTempCleaned: true`, `resumedBatchId: "electron-recover-1795975395604"`, `resumedItemCount: 1`, `finalStatus: "completed"`, `finalCompletedItems: 2`, `remainingInterruptedAfterClose: 0`.

---

## 4. Residual Risks
1. Per-item `customSettings` on an interrupted batch resumed across a full process restart are not stored in `job_items` (only batch-level `mode`, `targetFormat`, and `outputDirectory` are persisted in `batches`), so resumed items use batch-level settings cleanly without schema changes.
2. When interrupting an in-flight batch via `Pause`, items already executing finish normally before entering idle paused state, while pending items remain paused in memory (and `processing` in SQLite for crash recovery).
3. Packaged installer build (`electron-builder`) remains scoped for the commercial packaging gate (`A-05+` / Phase 5).

---

## 5. STOP GATE
A-04 is complete and verified across unit, integration, full sequential suite (`310/310`), lint/build, and live Windows `electron.exe` runtime. Stopping here per STOP GATE rules — awaiting your review and explicit approval before starting the next stage.

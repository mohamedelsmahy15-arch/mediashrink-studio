const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { app } = require('electron');

const { DatabaseLifecycleManager } = require('../dist-electron/electron/database/lifecycle.js');
const { BatchTransactionCoordinator } = require('../dist-electron/electron/database/repositories/BatchTransactionCoordinator.js');
const { QueueManager } = require('../dist-electron/electron/services/queueManager.js');
const { getTempDirectory } = require('../dist-electron/electron/services/storageManager.js');
const { detectFfmpeg } = require('../dist-electron/electron/services/videoOptimizer.js');

async function createSamplePng(filePath, width = 900, height = 700) {
  const sharp = require('sharp');
  const channels = 4;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      raw[idx] = (x * 5 + y) % 256;
      raw[idx + 1] = (y * 3 + (x >> 1)) % 256;
      raw[idx + 2] = ((x ^ y) * 7) % 256;
      raw[idx + 3] = 255;
    }
  }
  await sharp(raw, { raw: { width, height, channels } })
    .png({ compressionLevel: 1 })
    .toFile(filePath);
}

app.whenReady().then(async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a04_e_db_'));
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a04_e_work_'));
  const outDir = path.join(workDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  const lifecycle = new DatabaseLifecycleManager({ userDataPath: userDataDir });
  await lifecycle.initialize();
  const db = lifecycle.getDatabase();
  const coordinator = new BatchTransactionCoordinator(db);

  try {
    const img1 = path.join(workDir, 'e1.png');
    const img2 = path.join(workDir, 'e2.png');
    const img3 = path.join(workDir, 'e3.png');
    await Promise.all([createSamplePng(img1), createSamplePng(img2), createSamplePng(img3)]);

    // Generate real short MP4 if ffmpeg is available
    const ff = await detectFfmpeg();
    const items = [
      { inputPath: img1, mediaType: 'image' },
      { inputPath: img2, mediaType: 'image' },
      { inputPath: img3, mediaType: 'image' },
    ];
    if (ff.available && ff.executablePath) {
      const vidPath = path.join(workDir, 'e_clip.mp4');
      const gen = spawnSync(ff.executablePath, [
        '-y',
        '-f', 'lavfi', '-i', 'testsrc=duration=1.2:size=320x240:rate=24',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
        vidPath,
      ]);
      if (gen.status === 0 && fs.existsSync(vidPath)) {
        items.push({ inputPath: vidPath, mediaType: 'video' });
      }
    }

    let peakImages = 0;
    let peakVideos = 0;
    const manager = new QueueManager(db, {
      getFreeMemBytes: () => 8 * 1024 * 1024 * 1024,
      onStateChange: (snap) => {
        if (snap.activeImageCount > peakImages) peakImages = snap.activeImageCount;
        if (snap.activeVideoCount > peakVideos) peakVideos = snap.activeVideoCount;
      },
    });

    // 1. Live parallel mixed batch in Electron utilityProcess + FFmpeg
    const run1 = manager.startBatch({
      outputDirectory: outDir,
      mode: 'smart_auto',
      targetFormat: 'auto',
      quality: 80,
      items,
    });
    const batch1Done = await run1.completionPromise;

    // 2. Simulate interrupted SQLite session + tracked stale temp + resume SAME batchId
    const staleTemp = path.join(getTempDirectory(), `ms_a04_e_stale_${Date.now()}.webp`);
    fs.writeFileSync(staleTemp, 'stale');

    const recBatchId = `electron-recover-${Date.now()}`;
    const interrupted = coordinator.batchesRepo.createBatch({
      id: recBatchId,
      name: 'Electron Crash Batch',
      sourceType: 'files',
      outputDirectory: outDir,
      mode: 'smart_auto',
      targetFormat: 'webp',
      totalItems: 2,
      totalOriginalBytes: 2000,
    });
    coordinator.batchesRepo.updateBatchStatus(interrupted.id, { status: 'processing', completedAt: null });

    const doneItem = coordinator.jobItemsRepo.createJobItem({
      id: `electron-rec-done-${Date.now()}`,
      batchId: interrupted.id,
      sourcePath: img1,
      fileName: 'e1.png',
      originalSize: 1000,
      originalFormat: 'png',
      status: 'pending',
    });
    coordinator.recordItemSuccess(interrupted.id, doneItem.id, {
      outputPath: path.join(outDir, 'e1.webp'),
      outputSize: 400,
      outputFormat: 'webp',
    });

    coordinator.jobItemsRepo.createJobItem({
      id: `electron-rec-proc-${Date.now()}`,
      batchId: interrupted.id,
      sourcePath: img2,
      fileName: 'e2.png',
      originalSize: 1000,
      originalFormat: 'png',
      tempPath: staleTemp,
      status: 'processing',
    });

    const recovered = manager.recoverInterruptedSessions();
    const staleTempCleaned = !fs.existsSync(staleTemp);
    const resumed = manager.resumeInterruptedBatch(interrupted.id, { quality: 80 });
    const batch2Done = await resumed.completionPromise;

    const pass =
      batch1Done.status === 'completed' &&
      batch1Done.completedItems === items.length &&
      peakImages >= 2 &&
      peakVideos <= 1 &&
      recovered.some((b) => b.id === interrupted.id) &&
      staleTempCleaned &&
      resumed.resumedItemCount === 1 &&
      batch2Done.id === interrupted.id &&
      batch2Done.status === 'completed' &&
      batch2Done.completedItems === 2 &&
      manager.recoverInterruptedSessions().filter((b) => b.id === interrupted.id).length === 0;

    const report = {
      overall: pass ? 'PASS' : 'FAIL',
      electronVersion: process.versions.electron,
      mainPid: process.pid,
      mixedBatch: {
        status: batch1Done.status,
        completedItems: batch1Done.completedItems,
        peakImages,
        peakVideos,
      },
      recovery: {
        recoveredCount: recovered.length,
        staleTempCleaned,
        resumedBatchId: batch2Done.id,
        resumedItemCount: resumed.resumedItemCount,
        finalStatus: batch2Done.status,
        finalCompletedItems: batch2Done.completedItems,
        remainingInterruptedAfterClose: manager.recoverInterruptedSessions().length,
      },
    };

    const reportPath = path.join(os.tmpdir(), 'a04-electron-probe-report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf-8');
    console.log(JSON.stringify(report, null, 2));

    await manager.shutdown();
    await lifecycle.shutdown();
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
    app.exit(pass ? 0 : 1);
  } catch (err) {
    console.error('[A04_ELECTRON_PROBE_ERROR]', err);
    await lifecycle.shutdown().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
    app.exit(1);
  }
});

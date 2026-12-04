const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');

const { MediaWorkerClient } = require('../dist-electron/electron/services/mediaWorkerClient.js');
const { cleanupTempFile } = require('../dist-electron/electron/services/storageManager.js');

async function createSamplePng(filePath, width = 1200, height = 900) {
  const sharp = require('sharp');
  const channels = 4;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      raw[idx] = (x * 3 + y) % 256;
      raw[idx + 1] = (y * 2 + (x >> 2)) % 256;
      raw[idx + 2] = ((x ^ y) * 5) % 256;
      raw[idx + 3] = 255;
    }
  }
  await sharp(raw, { raw: { width, height, channels } })
    .png({ compressionLevel: 1 })
    .toFile(filePath);
}

app.whenReady().then(async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a03_electron_'));
  const client = new MediaWorkerClient();
  const report = {
    mainPid: process.pid,
    electronVersion: process.versions.electron,
    checks: {},
  };

  try {
    // 1. UtilityProcess Ping & PID Isolation
    const pong1 = await client.ping();
    const info1 = client.getWorkerInfo();
    report.checks.isolation = {
      pass: pong1.pid > 0 && pong1.pid !== process.pid && info1.environment === 'electron-utility-process',
      workerPid: pong1.pid,
      environment: info1.environment,
      sharp: pong1.versions.sharp,
      vips: pong1.versions.vips,
    };

    const sourcePng = path.join(tempDir, 'probe_source.png');
    await createSamplePng(sourcePng, 1200, 900);

    // 2. Real WebP, AVIF, PNG optimization inside utilityProcess
    const webpRes = await client.optimizeImage({
      inputPath: sourcePng,
      targetFormat: 'webp',
      quality: 80,
    });
    if (webpRes.tempPath) cleanupTempFile(webpRes.tempPath);

    const avifRes = await client.optimizeImage({
      inputPath: sourcePng,
      targetFormat: 'avif',
      quality: 65,
    });
    if (avifRes.tempPath) cleanupTempFile(avifRes.tempPath);

    const pngRes = await client.optimizeImage({
      inputPath: sourcePng,
      targetFormat: 'png',
      quality: 85,
    });
    if (pngRes.tempPath) cleanupTempFile(pngRes.tempPath);

    report.checks.formats = {
      pass: webpRes.status === 'done' && avifRes.status === 'done' && pngRes.status === 'done',
      webpSavedPct: webpRes.status === 'done' ? webpRes.savingPercent : null,
      avifSavedPct: avifRes.status === 'done' ? avifRes.savingPercent : null,
      pngSavedPct: pngRes.status === 'done' ? pngRes.savingPercent : null,
    };

    // 3. Mid-flight AbortSignal cancellation inside Electron utilityProcess
    const abortCtrl = new AbortController();
    let cancelTriggered = false;
    const cancelRes = await client.optimizeImage(
      {
        inputPath: sourcePng,
        targetFormat: 'avif',
        quality: 60,
      },
      {
        jobId: 'electron-probe-cancel',
        signal: abortCtrl.signal,
        onProgress: () => {
          if (!cancelTriggered) {
            cancelTriggered = true;
            abortCtrl.abort();
          }
        },
      }
    );
    report.checks.cancellation = {
      pass: cancelTriggered && cancelRes.status === 'cancelled',
      status: cancelRes.status,
    };

    // 4. Crash resilience & auto-respawn inside Electron utilityProcess
    const pongBeforeCrash = await client.ping();
    let crashTriggered = false;
    const crashRes = await client.optimizeImage(
      {
        inputPath: sourcePng,
        targetFormat: 'avif',
        quality: 60,
      },
      {
        jobId: 'electron-probe-crash',
        onProgress: () => {
          if (!crashTriggered) {
            crashTriggered = true;
            client.simulateCrash(42);
          }
        },
      }
    );

    const pong2 = await client.ping();
    const recoveredRes = await client.optimizeImage({
      inputPath: sourcePng,
      targetFormat: 'webp',
      quality: 80,
    });
    if (recoveredRes.tempPath) cleanupTempFile(recoveredRes.tempPath);

    report.checks.crashRecovery = {
      pass:
        crashTriggered &&
        crashRes.status === 'failed' &&
        pong2.pid !== pongBeforeCrash.pid &&
        pong2.pid !== process.pid &&
        recoveredRes.status === 'done',
      crashTriggered,
      beforeCrashPid: pongBeforeCrash.pid,
      crashedStatus: crashRes.status,
      crashError: crashRes.errorMessage,
      respawnedPid: pong2.pid,
      recoveredStatus: recoveredRes.status,
    };

    const allPassed = Object.values(report.checks).every((c) => c.pass === true);
    report.overall = allPassed ? 'PASS' : 'FAIL';
    const reportPath = path.join(os.tmpdir(), 'a03-electron-probe-report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf-8');
    console.log(JSON.stringify(report, null, 2));
    await client.shutdown();
    fs.rmSync(tempDir, { recursive: true, force: true });
    app.exit(allPassed ? 0 : 1);
  } catch (err) {
    console.error('[A03_ELECTRON_PROBE_ERROR]', err);
    await client.shutdown().catch(() => {});
    fs.rmSync(tempDir, { recursive: true, force: true });
    app.exit(1);
  }
});

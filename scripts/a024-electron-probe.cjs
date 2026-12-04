/**
 * Live Windows Electron IPC Runtime Probe for A-02.4
 * Tests real `window.mediashrinkAPI.media.onVideoProgress`, `optimizeVideo`,
 * and `cancelVideo` over real contextBridge + sandboxed Electron IPC + real FFmpeg.
 */
const { app } = require('electron');
const fs = require('node:fs');

const userDataDir = process.env.A024_USER_DATA;
const src3s = process.env.A024_SRC_3S;
const src6s = process.env.A024_SRC_6S;
const outDoneDir = process.env.A024_OUT_DONE;
const outCancelDir = process.env.A024_OUT_CANCEL;
const outFile = process.env.A024_OUT_FILE;

if (userDataDir) {
  fs.mkdirSync(userDataDir, { recursive: true });
  app.setPath('userData', userDataDir);
}

let started = false;

app.on('browser-window-created', (_event, win) => {
  const crashEvents = [];
  win.webContents.on('render-process-gone', (_e, details) => {
    crashEvents.push({ type: 'render-process-gone', details });
  });

  win.webContents.once('did-finish-load', async () => {
    if (started) return;
    started = true;
    await new Promise((r) => setTimeout(r, 800));

    try {
      const result = await win.webContents.executeJavaScript(`
        (async () => {
          const media = window.mediashrinkAPI?.media;
          if (!media) return { error: 'mediashrinkAPI.media missing' };

          const eventsA = [];
          const unsubA = media.onVideoProgress((ev) => {
            if (ev.jobId === 'elec_done_1') eventsA.push(ev.progressPercent);
          });

          const doneRes = await media.optimizeVideo({
            jobId: 'elec_done_1',
            inputPath: ${JSON.stringify(src3s)},
            outputDirectory: ${JSON.stringify(outDoneDir)},
            targetFormat: 'mp4',
            mode: 'smallest_size',
          });
          unsubA();

          // Cancelling already-finished job must return ok: true, data: false
          const lateCancel = await media.cancelVideo('elec_done_1');

          // Test 2: Live cancellation over real Electron IPC
          const eventsB = [];
          const unsubB = media.onVideoProgress((ev) => {
            if (ev.jobId === 'elec_cancel_1') eventsB.push(ev.progressPercent);
          });

          const cancelPromise = media.optimizeVideo({
            jobId: 'elec_cancel_1',
            inputPath: ${JSON.stringify(src6s)},
            outputDirectory: ${JSON.stringify(outCancelDir)},
            targetFormat: 'mp4',
            mode: 'best_quality',
          });

          await new Promise((r) => setTimeout(r, 200));
          const cancel1 = await media.cancelVideo('elec_cancel_1');
          const cancel2 = await media.cancelVideo('elec_cancel_1');
          const cancelRes = await cancelPromise;
          unsubB();

          return {
            doneRes,
            eventsA,
            lateCancel,
            cancel1,
            cancel2,
            cancelRes,
            eventsB,
          };
        })()
      `);

      const doneFileExists = Boolean(result?.doneRes?.data?.outputPath && fs.existsSync(result.doneRes.data.outputPath));
      const cancelDirFiles = fs.readdirSync(outCancelDir);

      const report = {
        ...result,
        doneFileExists,
        cancelDirFilesCount: cancelDirFiles.length,
        crashEvents,
      };
      if (outFile) {
        fs.writeFileSync(outFile, JSON.stringify(report, null, 2), 'utf8');
      }
      app.exit(0);
    } catch (err) {
      if (outFile) {
        fs.writeFileSync(outFile, JSON.stringify({ error: String(err) }), 'utf8');
      }
      app.exit(1);
    }
  });
});

require('../dist-electron/electron/main.js');

/**
 * Live Windows Electron Runtime Probe for A-01.1
 * Runs the real compiled Electron main process (dist-electron/electron/main.js),
 * real preload bridge (window.mediashrinkAPI), real SQLite DB, real React UI,
 * and real Windows shell.openPath / shell.showItemInFolder.
 */
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const userDataDir = process.env.A011_USER_DATA;
const phase = process.env.A011_PHASE || '1';
const customDir = process.env.A011_CUSTOM_DIR;
const defaultDir = process.env.A011_DEFAULT_DIR;
const outsideDir = process.env.A011_OUTSIDE_DIR;
const nonExistentDir = process.env.A011_NONEXISTENT_DIR;
const sampleFile = process.env.A011_SAMPLE_FILE;

const outFile = process.env.A011_OUT_FILE;

function writeProbeResult(tag, data) {
  const payload = JSON.stringify(data, null, 2);
  if (outFile) {
    fs.writeFileSync(outFile, payload, 'utf8');
  }
  console.log(tag + payload);
}

if (userDataDir) {
  fs.mkdirSync(userDataDir, { recursive: true });
  app.setPath('userData', userDataDir);
}

let probeStarted = false;

app.on('browser-window-created', (_event, win) => {
  const crashEvents = [];
  win.webContents.on('render-process-gone', (_e, details) => {
    crashEvents.push({ type: 'render-process-gone', details });
  });
  win.webContents.on('unresponsive', () => {
    crashEvents.push({ type: 'unresponsive' });
  });

  win.webContents.once('did-finish-load', async () => {
    if (probeStarted) return;
    probeStarted = true;

    // Allow React root to mount and SettingsContext to fetch initial settings
    await new Promise((r) => setTimeout(r, 800));

    try {
      if (phase === '1') {
        const res = await win.webContents.executeJavaScript(`
          (async () => {
            const api = window.mediashrinkAPI;
            if (!api) return { error: 'mediashrinkAPI missing' };
            const initial = await api.settings.get();
            const updated = await api.settings.update({ outputDirectory: ${JSON.stringify(customDir)} });
            const confirmed = await api.settings.get();
            return { initial, updated, confirmed };
          })()
        `);
        writeProbeResult('[A011_PHASE1_RESULT]', { phase: 1, ...res, crashEvents });
        app.exit(res?.updated?.ok ? 0 : 1);
      } else {
        const res = await win.webContents.executeJavaScript(`
          (async () => {
            const api = window.mediashrinkAPI;
            if (!api) return { error: 'mediashrinkAPI missing' };

            const loadedSettings = await api.settings.get();
            const openDefault = await api.shell.openPath(${JSON.stringify(defaultDir)});
            const openCustomAfterRestart = await api.shell.openPath(${JSON.stringify(customDir)});
            const showItem = await api.shell.showItemInFolder(${JSON.stringify(sampleFile)});
            const rejectWindows = await api.shell.openPath('C:\\\\Windows');
            const rejectOutside = await api.shell.openPath(${JSON.stringify(outsideDir)});
            const rejectNonExistent = await api.shell.openPath(${JSON.stringify(nonExistentDir)});

            const rootEl = document.getElementById('root');
            const uiAlive = Boolean(rootEl && rootEl.innerHTML.length > 0);
            const uiTextLen = document.body ? document.body.innerText.trim().length : 0;

            return {
              loadedSettings,
              openDefault,
              openCustomAfterRestart,
              showItem,
              rejectWindows,
              rejectOutside,
              rejectNonExistent,
              uiAlive,
              uiTextLen,
            };
          })()
        `);

        // Wait briefly for Windows Explorer COM / shell dispatch
        await new Promise((r) => setTimeout(r, 1200));

        const nonExistentCreated = fs.existsSync(nonExistentDir);
        writeProbeResult('[A011_PHASE2_RESULT]', { phase: 2, ...res, nonExistentCreated, crashEvents });
        app.exit(0);
      }
    } catch (err) {
      console.error('[A011_PROBE_ERROR]', err);
      app.exit(1);
    }
  });
});

// Load the real compiled Electron main process
require('../dist-electron/electron/main.js');

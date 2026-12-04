const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const sharp = require('sharp');
const { app, BrowserWindow, net, protocol } = require('electron');

const { DatabaseLifecycleManager } = require('../dist-electron/electron/database/lifecycle.js');
const { MEDIA_PROTOCOL_SCHEME, sanitizeMediaProtocolUrl, buildCspHeader } = require('../dist-electron/electron/ipc/security.js');
const { getOrCreateProxyPreview } = require('../dist-electron/electron/services/proxyService.js');

protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_PROTOCOL_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function toMediaProtocolUrl(filePath) {
  const forward = filePath.trim().replace(/\\/g, '/');
  const rawSegments = forward.split('/').filter((seg, idx) => seg.length > 0 || idx === 0);
  const encodedSegments = rawSegments.map((seg, idx) =>
    idx === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)
  );
  return `${MEDIA_PROTOCOL_SCHEME}://localhost/${encodedSegments.join('/').replace(/^\/+/, '')}`;
}

async function createSampleImage(filePath, format) {
  const buf = await sharp({
    create: {
      width: 160,
      height: 120,
      channels: 4,
      background: { r: 56, g: 189, b: 248, alpha: 1 },
    },
  })
    [format]()
    .toBuffer();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
}

app.whenReady().then(async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_g01_electron_'));
  const dbDir = path.join(workDir, 'db');
  const fakePictures = path.join(workDir, 'Pictures');
  fs.mkdirSync(dbDir, { recursive: true });
  fs.mkdirSync(fakePictures, { recursive: true });

  const lifecycle = new DatabaseLifecycleManager();

  try {
    await lifecycle.initialize({ database: { dbPath: path.join(dbDir, 'g01.db') } });
    const seeded = lifecycle.getRepositories().settings.ensureDefaultOutputDirectory(fakePictures);

    // Register real mediashrink-file handler matching electron/main.ts
    protocol.handle(MEDIA_PROTOCOL_SCHEME, async (request) => {
      const sanitized = sanitizeMediaProtocolUrl(request.url);
      if (!sanitized.valid || !sanitized.resolvedPath) {
        return new Response(sanitized.error ?? 'Forbidden', {
          status: sanitized.statusCode,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      const fileUrl = pathToFileURL(sanitized.resolvedPath).toString();
      const response = await net.fetch(fileUrl);
      const headers = new Headers(response.headers);
      if (sanitized.mimeType) {
        headers.set('Content-Type', sanitized.mimeType);
      }
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    });

    const specialPng = path.join(workDir, 'مجلد عربي #1', 'صورة %50 مع #هاش.png');
    const jpgPath = path.join(workDir, 'sample.jpg');
    const webpPath = path.join(workDir, 'sample.webp');
    const avifPath = path.join(workDir, 'sample.avif');
    const tiffPath = path.join(workDir, 'sample.tiff');

    await Promise.all([
      createSampleImage(specialPng, 'png'),
      createSampleImage(jpgPath, 'jpeg'),
      createSampleImage(webpPath, 'webp'),
      createSampleImage(avifPath, 'avif'),
      createSampleImage(tiffPath, 'tiff'),
    ]);

    const tiffProxy = await getOrCreateProxyPreview(tiffPath, 1280);

    const urls = [
      { label: 'arabic_hash_percent_png', url: toMediaProtocolUrl(specialPng) },
      { label: 'jpeg', url: toMediaProtocolUrl(jpgPath) },
      { label: 'webp', url: toMediaProtocolUrl(webpPath) },
      { label: 'avif', url: toMediaProtocolUrl(avifPath) },
      { label: 'tiff_proxy', url: toMediaProtocolUrl(tiffProxy.proxyPath) },
    ];

    const harnessPath = path.join(workDir, 'harness.html');
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${buildCspHeader({ isDev: false }).replace('; frame-ancestors \'none\'', '')}" />
</head>
<body>
  ${urls.map((u, idx) => `<img id="img_${idx}" src="${u.url}" />`).join('\n  ')}
</body>
</html>`;
    fs.writeFileSync(harnessPath, html, 'utf-8');

    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });

    await win.loadFile(harnessPath);
    const imgResults = await win.webContents.executeJavaScript(`(async () => {
      const results = [];
      const imgs = Array.from(document.querySelectorAll('img'));
      for (const img of imgs) {
        if (!img.complete) {
          await new Promise((resolve) => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
          });
        }
        results.push({
          id: img.id,
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
        });
      }
      return results;
    })()`);
    win.destroy();

    const allImagesLoaded = Array.isArray(imgResults) &&
      imgResults.length === urls.length &&
      imgResults.every((r) => r.complete && r.naturalWidth === 160 && r.naturalHeight === 120);

    const pass =
      fs.realpathSync.native(seeded.outputDirectory).toLowerCase() ===
        fs.realpathSync.native(path.join(fakePictures, 'MediaShrink-Output')).toLowerCase() &&
      fs.existsSync(seeded.outputDirectory) &&
      tiffProxy.ok &&
      allImagesLoaded;

    const report = {
      overall: pass ? 'PASS' : 'FAIL',
      electronVersion: process.versions.electron,
      seededOutputDirectory: seeded.outputDirectory,
      tiffProxyGenerated: tiffProxy.ok,
      renderedImages: imgResults.map((r, i) => ({ label: urls[i].label, ...r })),
    };

    fs.writeFileSync(path.join(os.tmpdir(), 'g01-electron-probe-report.json'), JSON.stringify(report, null, 2), 'utf-8');
    await lifecycle.shutdown();
    fs.rmSync(workDir, { recursive: true, force: true });
    app.exit(pass ? 0 : 1);
  } catch (err) {
    console.error('[G01_ELECTRON_PROBE_ERROR]', err);
    await lifecycle.shutdown().catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
    app.exit(1);
  }
});

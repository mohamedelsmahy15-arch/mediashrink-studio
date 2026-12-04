import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const ROOT_DIR = process.cwd();
const req = createRequire(import.meta.url);

test('S04-01 Scope & Dependency Guard: strict step boundaries, zero premature expansion', () => {
  const pkgPath = path.join(ROOT_DIR, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  const allDeps = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.devDependencies ?? {}),
  };

  // Strictly excluded future packages (MVP-2 / unapproved)
  const forbidden = ['archiver', 'ffmpeg-static'];
  for (const dep of forbidden) {
    assert.equal(
      dep in allDeps,
      false,
      `Package "${dep}" is strictly forbidden before MVP-2`
    );
  }

  // Preload and shared/contracts must have S04-02 getPathForFile correctly typed and implemented
  const preloadSrc = fs.readFileSync(path.join(ROOT_DIR, 'electron', 'preload.ts'), 'utf8');
  const contractsSrc = fs.readFileSync(path.join(ROOT_DIR, 'shared', 'contracts.ts'), 'utf8');

  assert.equal(
    preloadSrc.includes('webUtils.getPathForFile'),
    true,
    'S04-02 webUtils bridge must be implemented in preload.ts'
  );
  assert.equal(
    contractsSrc.includes('getPathForFile'),
    true,
    'shared/contracts.ts must declare getPathForFile signature'
  );

  // Security flags in main.ts must remain intact
  const mainSrc = fs.readFileSync(path.join(ROOT_DIR, 'electron', 'main.ts'), 'utf8');
  assert.match(mainSrc, /webSecurity:\s*true/, 'webSecurity must remain strictly true');
  assert.match(mainSrc, /sandbox:\s*true/, 'sandbox must remain strictly true');
  assert.match(mainSrc, /contextIsolation:\s*true/, 'contextIsolation must remain strictly true');
  assert.match(mainSrc, /nodeIntegration:\s*false/, 'nodeIntegration must remain strictly false');
});

test('S04-01 CSP Header Integrity: mediashrink-file authorized only in img-src', () => {
  const securityModulePath = path.join(ROOT_DIR, 'dist-electron', 'electron', 'ipc', 'security.js');
  assert.equal(fs.existsSync(securityModulePath), true, 'Compiled security.js must exist');

  delete req.cache[securityModulePath];
  const security = req(securityModulePath) as typeof import('../electron/ipc/security.js');

  const prodCsp = security.buildProdMetaCspHeader();
  const devCsp = security.buildCspHeader({ isDev: true, devOrigin: 'http://localhost:3000' });

  // img-src must contain mediashrink-file:
  assert.match(prodCsp, /img-src[^;]*\s+mediashrink-file:\s+/);
  assert.match(devCsp, /img-src[^;]*\s+mediashrink-file:\s+/);

  // connect-src must NOT contain mediashrink-file: (prevents JS XHR/Fetch file exfiltration)
  assert.doesNotMatch(prodCsp, /connect-src[^;]*mediashrink-file:/);
  assert.doesNotMatch(devCsp, /connect-src[^;]*mediashrink-file:/);

  // script-src must NOT contain mediashrink-file:
  assert.doesNotMatch(prodCsp, /script-src[^;]*mediashrink-file:/);
  assert.doesNotMatch(devCsp, /script-src[^;]*mediashrink-file:/);
});

test('S04-01 Security & Path Sanitization: path traversal, UNC rejection & media whitelist', () => {
  const securityModulePath = path.join(ROOT_DIR, 'dist-electron', 'electron', 'ipc', 'security.js');
  delete req.cache[securityModulePath];
  const security = req(securityModulePath) as typeof import('../electron/ipc/security.js');

  const sampleJpg1 = path.join(ROOT_DIR, 'src', 'assets', 'images', 'sample_armchair_product_1794722516863.jpg');
  const sampleJpg2 = path.join(ROOT_DIR, 'src', 'assets', 'images', 'sample_ceramic_vase_1794722517624.jpg');

  assert.equal(fs.existsSync(sampleJpg1), true, 'Sample image 1 must exist on disk');
  assert.equal(fs.existsSync(sampleJpg2), true, 'Sample image 2 must exist on disk');

  // 1. Valid project image 1
  const validUrl1 = `mediashrink-file:///${sampleJpg1.replace(/\\/g, '/')}`;
  const res1 = security.sanitizeMediaProtocolUrl(validUrl1);
  assert.equal(res1.valid, true, 'Sample image 1 must be authorized');
  assert.equal(res1.statusCode, 200);
  assert.equal(res1.mimeType, 'image/jpeg');
  assert.equal(path.resolve(res1.resolvedPath ?? '').toLowerCase(), path.resolve(sampleJpg1).toLowerCase());

  // 2. Valid project image 2
  const validUrl2 = `mediashrink-file:///${sampleJpg2.replace(/\\/g, '/')}`;
  const res2 = security.sanitizeMediaProtocolUrl(validUrl2);
  assert.equal(res2.valid, true, 'Sample image 2 must be authorized');
  assert.equal(res2.statusCode, 200);
  assert.equal(res2.mimeType, 'image/jpeg');

  // 3. Path Traversal Defense (../..)
  const traversalUrl = `mediashrink-file:///${sampleJpg1.replace(/\\/g, '/')}/../../package.json`;
  const resTraversal = security.sanitizeMediaProtocolUrl(traversalUrl);
  assert.equal(resTraversal.valid, false, 'Path traversal must be rejected');
  assert.equal(resTraversal.statusCode, 403);

  // 4. Unauthorized Extensions
  const forbiddenExts = ['.exe', '.env', '.sqlite', '.json', '.ts', '.js', '.cmd', '.bat'];
  for (const ext of forbiddenExts) {
    const fakeUrl = `mediashrink-file:///C:/Users/Public/test${ext}`;
    const resExt = security.sanitizeMediaProtocolUrl(fakeUrl, { checkExists: false });
    assert.equal(resExt.valid, false, `Extension ${ext} must be rejected`);
    assert.equal(resExt.statusCode, 403);
  }

  // 5. Remote SMB / UNC Network Host Rejection
  const uncHostUrl = 'mediashrink-file://evil-server/share/photo.jpg';
  const resUnc = security.sanitizeMediaProtocolUrl(uncHostUrl);
  assert.equal(resUnc.valid, false, 'UNC network host must be rejected');
  assert.equal(resUnc.statusCode, 403);

  // 6. Raw Backslashes UNC Rejection
  const uncBackslashUrl = 'mediashrink-file:////evil-server/share/photo.jpg';
  const resBackslash = security.sanitizeMediaProtocolUrl(uncBackslashUrl);
  assert.equal(resBackslash.valid, false, 'Raw UNC backslash path must be rejected');
  assert.equal(resBackslash.statusCode, 403);

  // 7. Non-existent file rejection
  const nonExistentUrl = `mediashrink-file:///${path.join(ROOT_DIR, 'non_existent_image_12345.png').replace(/\\/g, '/')}`;
  const resMissing = security.sanitizeMediaProtocolUrl(nonExistentUrl);
  assert.equal(resMissing.valid, false, 'Non-existent file must return 404');
  assert.equal(resMissing.statusCode, 404);

  // 8. Encoded Path Traversal Defense (%2e%2e)
  const encodedTraversalUrl = `mediashrink-file:///${sampleJpg1.replace(/\\/g, '/')}/%2e%2e/%2e%2e/package.json`;
  const resEncoded = security.sanitizeMediaProtocolUrl(encodedTraversalUrl);
  assert.equal(resEncoded.valid, false, 'Encoded path traversal must be rejected');
  assert.equal(resEncoded.statusCode, 403);

  // 9. Null Byte Injection Defense (%00)
  const nullByteUrl = `mediashrink-file:///${sampleJpg1.replace(/\\/g, '/')}%00.jpg`;
  const resNull = security.sanitizeMediaProtocolUrl(nullByteUrl);
  assert.equal(resNull.valid, false, 'Null byte injection must be rejected');
  assert.equal(resNull.statusCode, 400);

  // 10. NTFS Alternate Data Stream Defense (:)
  const adsUrl = `mediashrink-file:///${sampleJpg1.replace(/\\/g, '/')}:hidden_stream`;
  const resAds = security.sanitizeMediaProtocolUrl(adsUrl);
  assert.equal(resAds.valid, false, 'NTFS Alternate Data Stream must be rejected');
  assert.equal(resAds.statusCode, 403);
});

test('S04-01 Main Process Registration: privileged scheme & protocol.handle in electron/main.ts', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT_DIR, 'electron', 'main.ts'), 'utf8');

  // Must call protocol.registerSchemesAsPrivileged before whenReady
  assert.match(
    mainSrc,
    /protocol\.registerSchemesAsPrivileged\s*\(\s*\[[\s\S]*?scheme:\s*MEDIA_PROTOCOL_SCHEME/,
    'Must register mediashrink-file scheme as privileged'
  );
  assert.match(
    mainSrc,
    /bypassCSP:\s*false/,
    'mediashrink-file must NOT bypass CSP'
  );
  assert.match(
    mainSrc,
    /standard:\s*true/,
    'mediashrink-file must be registered as standard'
  );
  assert.match(
    mainSrc,
    /secure:\s*true/,
    'mediashrink-file must be registered as secure'
  );

  // Must register protocol.handle inside app.whenReady
  assert.match(
    mainSrc,
    /protocol\.handle\s*\(\s*MEDIA_PROTOCOL_SCHEME\s*,\s*async/,
    'protocol.handle must be registered with MEDIA_PROTOCOL_SCHEME'
  );
  assert.match(
    mainSrc,
    /sanitizeMediaProtocolUrl\s*\(\s*request\.url\s*\)/,
    'protocol.handle must sanitize every request URL'
  );
});

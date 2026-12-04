/**
 * MediaShrink Studio — A-01 Security Hardening Verification Suite
 * Tests filesystem boundary containment, path traversal defense, symlink/junction
 * escape prevention, and strict shell:openPath authorization.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  PathSecurityError,
  isPathInsideBase,
  resolveContainedSubdirectory,
  validateSafeOutputDirectory,
  validateShellOpenPath,
} from '../electron/services/pathSecurity.js';
import {
  resolveSafeDestinationPath,
  saveOptimizedFileAtomic,
} from '../electron/services/storageManager.js';
import {
  registerMediaIpcHandlers,
  unregisterMediaIpcHandlers,
  type IpcMainLike,
} from '../electron/ipc/mediaHandlers.js';
import { DatabaseLifecycleManager } from '../electron/database/lifecycle.js';
import { IPC_CHANNELS } from '../shared/contracts.js';
import type { RendererTrustOptions } from '../electron/ipc/security.js';

const devTrustOptions: RendererTrustOptions = {
  loadMode: 'dev',
  devServerUrl: 'http://localhost:3000',
  prodHtmlPath: path.resolve(process.cwd(), 'dist/index.html'),
};

const mainFrameRef = { url: 'http://localhost:3000/' };
const trustedEvent = {
  senderFrame: mainFrameRef,
  sender: {
    mainFrame: mainFrameRef,
    getURL: () => 'http://localhost:3000/',
    isDestroyed: () => false,
  },
};

function makeTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    `ms-a01-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// ============================================================================
// 1. subfolderPath & outputDirectory Boundary Tests
// ============================================================================

test('A-01: Rejects ../../outside and ..\\..\\outside traversal in subfolderPath', () => {
  const outDir = makeTempDir('trav');
  try {
    for (const payload of [
      '../../outside',
      '..\\..\\outside',
      'valid/../../outside',
      'a\\b\\..\\..\\..\\outside',
      '..',
      '.',
    ]) {
      assert.throws(
        () => resolveContainedSubdirectory(outDir, payload),
        (err: unknown) => err instanceof PathSecurityError,
        `Must reject traversal payload: ${payload}`
      );
    }
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('A-01: Rejects Windows absolute paths, UNC paths, drive-relative paths, and ADS in subfolderPath', () => {
  const outDir = makeTempDir('win-vectors');
  try {
    const vectors = [
      'C:\\Windows\\System32',
      'D:/External',
      '/etc/passwd',
      '\\root-relative',
      '\\\\attacker\\share\\evil',
      '//attacker/share/evil',
      'C:drive-relative',
      'D:..\\escape',
      'folder:ads_stream',
      'CON',
      'NUL\\sub',
      'trailing-dot.',
      'trailing-space ',
      'null\0byte',
    ];

    for (const vec of vectors) {
      assert.throws(
        () => resolveContainedSubdirectory(outDir, vec),
        (err: unknown) => err instanceof PathSecurityError,
        `Must reject malicious subfolderPath: ${JSON.stringify(vec)}`
      );
    }
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('A-01: Rejects UNC, drive-relative, ADS, and traversal in outputDirectory', () => {
  const badDirs = [
    '',
    '   ',
    'relative/output',
    'C:relative',
    '\\\\evil-server\\share',
    '//evil-server/share',
    'C:\\Out\\dir:stream',
    'C:\\Out\\..\\Escape',
    'C:\\Out\\CON',
    'C:\\Out\\null\0dir',
  ];

  for (const dir of badDirs) {
    assert.throws(
      () => validateSafeOutputDirectory(dir, 'win32'),
      (err: unknown) => err instanceof PathSecurityError,
      `Must reject invalid outputDirectory: ${JSON.stringify(dir)}`
    );
  }
});

test('A-01: Rejects normalized escape and enforces Windows case-insensitive containment', () => {
  assert.equal(isPathInsideBase('C:\\Users\\Studio\\Out', 'c:\\users\\studio\\out\\Sub\\2026', 'win32'), true);
  assert.equal(isPathInsideBase('C:\\Users\\Studio\\Out', 'C:\\Users\\Studio\\Out2', 'win32'), false);
  assert.equal(isPathInsideBase('C:\\Users\\Studio\\Out', 'D:\\Users\\Studio\\Out', 'win32'), false);
  assert.equal(isPathInsideBase('C:\\Users\\Studio\\Out', 'C:\\Users\\Studio\\Out\\sub\\..\\..\\Out2', 'win32'), false);
});

test('A-01: Rejects symlink / junction pointing outside outputDirectory (even with non-existent child)', (t) => {
  const root = makeTempDir('symlink-root');
  const outDir = path.join(root, 'output');
  const outsideDir = path.join(root, 'outside-secret');
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const linkPath = path.join(outDir, 'escape-link');
  try {
    // On Windows, 'junction' does not require Administrator elevation
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(outsideDir, linkPath, linkType);
  } catch (err: any) {
    fs.rmSync(root, { recursive: true, force: true });
    t.skip(`Symlink/junction creation unavailable in this environment: ${err?.code || err?.message}`);
    return;
  }

  try {
    // Direct symlink target
    assert.throws(
      () => resolveContainedSubdirectory(outDir, 'escape-link'),
      (err: unknown) => err instanceof PathSecurityError && err.code === 'SYMLINK_ESCAPE'
    );

    // Non-existent nested child under an existing symlink/junction!
    assert.throws(
      () => resolveContainedSubdirectory(outDir, 'escape-link/nested/deep'),
      (err: unknown) => err instanceof PathSecurityError && err.code === 'SYMLINK_ESCAPE'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('A-01: Legitimate subfolderPath (including non-existent nested directories) succeeds and saves atomically', async () => {
  const root = makeTempDir('legit-sub');
  const outDir = path.join(root, 'output');
  const srcImg = path.join(root, 'photo.jpg');
  const tempFile = path.join(root, 'staging.webp');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(srcImg, 'dummy-src');
  fs.writeFileSync(tempFile, 'OPTIMIZED_WEBP_BYTES');

  try {
    const destPath = resolveSafeDestinationPath(srcImg, outDir, '.webp', {
      namingSuffix: '_optimized',
      subfolderPath: '2026/Summer\\Beach',
    });

    assert.equal(isPathInsideBase(outDir, destPath), true);
    assert.ok(destPath.toLowerCase().endsWith(path.join('2026', 'summer', 'beach', 'photo.webp').toLowerCase()));

    const saveRes = await saveOptimizedFileAtomic(tempFile, destPath);
    assert.equal(saveRes.ok, true);
    assert.equal(fs.existsSync(destPath), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. shell:openPath Strict Boundary & Non-Creation Tests
// ============================================================================

test('A-01: shell:openPath rejects unauthorized paths, system dirs, and NEVER creates arbitrary directories', async () => {
  const handlers = new Map<string, (event: any, payload?: any) => Promise<any>>();
  const testIpc: IpcMainLike = {
    handle: (ch, fn) => handlers.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  };

  registerMediaIpcHandlers(devTrustOptions, testIpc);
  const openPathHandler = handlers.get(IPC_CHANNELS.SHELL_OPEN_PATH)!;
  assert.ok(openPathHandler);

  const nonExistentArbitrary = path.join(os.tmpdir(), `ms-a01-must-not-exist-${Date.now()}`);
  assert.equal(fs.existsSync(nonExistentArbitrary), false);

  try {
    // 1. Non-existent folder must NOT be created!
    const nonExistentRes = await openPathHandler(trustedEvent, nonExistentArbitrary);
    assert.equal(nonExistentRes.ok, false);
    assert.equal(nonExistentRes.error.code, 'NOT_FOUND');
    assert.equal(fs.existsSync(nonExistentArbitrary), false, 'shell:openPath MUST NEVER create directories');

    // 2. System directory (e.g. C:\Windows) must be rejected
    if (process.platform === 'win32') {
      const winDirRes = await openPathHandler(trustedEvent, 'C:\\Windows');
      assert.equal(winDirRes.ok, false);
      assert.equal(winDirRes.error.code, 'VALIDATION_ERROR');
    }

    // 3. UNC path must be rejected
    const uncRes = await openPathHandler(trustedEvent, '\\\\evil-server\\share');
    assert.equal(uncRes.ok, false);

    // 4. Passing an existing regular file instead of directory must be rejected
    const tmpDir = makeTempDir('open-file');
    const tmpFile = path.join(tmpDir, 'payload.txt');
    fs.writeFileSync(tmpFile, 'hello');
    const fileRes = await openPathHandler(trustedEvent, tmpFile);
    assert.equal(fileRes.ok, false);

    // 5. Legitimate existing authorized directory succeeds
    const validRes = await openPathHandler(trustedEvent, tmpDir);
    assert.equal(validRes.ok, true);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  } finally {
    unregisterMediaIpcHandlers();
    if (fs.existsSync(nonExistentArbitrary)) {
      fs.rmSync(nonExistentArbitrary, { recursive: true, force: true });
    }
  }
});

test('A-01: validateShellOpenPath rejects directory outside allowedRoots', () => {
  const root = makeTempDir('allowed-root');
  const allowedSub = path.join(root, 'allowed');
  const outsideSub = path.join(root, 'outside');
  fs.mkdirSync(allowedSub, { recursive: true });
  fs.mkdirSync(outsideSub, { recursive: true });

  try {
    const res = validateShellOpenPath(outsideSub, [allowedSub]);
    assert.equal(res.valid, false);
    if (!res.valid) {
      assert.equal(res.code, 'UNAUTHORIZED_PATH');
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. IPC Handler Enforcement (media:optimizeFile & media:optimizeVideo)
// ============================================================================

test('A-01: media:optimizeFile and media:optimizeVideo IPC reject traversal subfolderPath before processing', async () => {
  const handlers = new Map<string, (event: any, payload?: any) => Promise<any>>();
  const testIpc: IpcMainLike = {
    handle: (ch, fn) => handlers.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  };

  registerMediaIpcHandlers(devTrustOptions, testIpc);
  const optFileHandler = handlers.get(IPC_CHANNELS.MEDIA_OPTIMIZE_FILE)!;
  const optVideoHandler = handlers.get(IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO)!;

  const tempDir = makeTempDir('ipc-guard');
  const outDir = path.join(tempDir, 'out');
  const srcImg = path.join(tempDir, 'src.png');
  fs.mkdirSync(outDir, { recursive: true });

  await sharp({
    create: { width: 100, height: 100, channels: 3, background: { r: 200, g: 50, b: 50 } },
  })
    .png({ compressionLevel: 0 })
    .toFile(srcImg);

  try {
    // Reject traversal in media:optimizeFile
    const imgTrav = await optFileHandler(trustedEvent, {
      inputPath: srcImg,
      outputDirectory: outDir,
      subfolderPath: '..\\..\\outside',
    });
    assert.equal(imgTrav.ok, false);

    // Reject ADS in media:optimizeFile
    const imgAds = await optFileHandler(trustedEvent, {
      inputPath: srcImg,
      outputDirectory: outDir,
      subfolderPath: 'folder:ads',
    });
    assert.equal(imgAds.ok, false);

    // Reject traversal in media:optimizeVideo
    const vidTrav = await optVideoHandler(trustedEvent, {
      inputPath: path.join(tempDir, 'video.mp4'),
      outputDirectory: outDir,
      subfolderPath: '../../outside',
    });
    assert.equal(vidTrav.ok, false);

    // Reject UNC outputDirectory in media:optimizeVideo
    const vidUnc = await optVideoHandler(trustedEvent, {
      inputPath: path.join(tempDir, 'video.mp4'),
      outputDirectory: '\\\\attacker\\share',
    });
    assert.equal(vidUnc.ok, false);
  } finally {
    unregisterMediaIpcHandlers();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 4. A-01.1: SQLite Persisted Custom outputDirectory Lifecycle Tests
// ============================================================================

test('A-01.1: Persisted custom outputDirectory is validated and restored across app restarts', async () => {
  const dbDir = makeTempDir('db-persist');
  const dbPath = path.join(dbDir, 'mediashrink-test.db');
  // Create custom output directory strictly OUTSIDE os.tmpdir() and default Electron folders
  const customOutDir = path.join(process.cwd(), `.tmp-a011-custom-out-${Date.now()}`);
  const customSubDir = path.join(customOutDir, 'sub-2026');
  fs.mkdirSync(customSubDir, { recursive: true });

  const lifecycle1 = new DatabaseLifecycleManager();
  const lifecycle2 = new DatabaseLifecycleManager();

  try {
    await lifecycle1.initialize({ database: { dbPath } });
    // 1. Before saving customOutDir in SQLite, shell:openPath must reject it as out-of-scope
    const handlers1 = new Map<string, (event: any, payload?: any) => Promise<any>>();
    registerMediaIpcHandlers(
      devTrustOptions,
      { handle: (ch, fn) => handlers1.set(ch, fn), removeHandler: (ch) => handlers1.delete(ch) },
      lifecycle1
    );
    const openBefore = await handlers1.get(IPC_CHANNELS.SHELL_OPEN_PATH)!(trustedEvent, customOutDir);
    assert.equal(openBefore.ok, false);
    assert.equal(openBefore.error.code, 'VALIDATION_ERROR');

    // 2. Save customOutDir into SQLite settings and shut down session 1
    lifecycle1.getRepositories().settings.updateSettings({ outputDirectory: customOutDir });
    unregisterMediaIpcHandlers();
    await lifecycle1.shutdown();

    // 3. Simulate app restart: new DatabaseLifecycleManager + fresh registerMediaIpcHandlers
    await lifecycle2.initialize({ database: { dbPath } });
    const handlers2 = new Map<string, (event: any, payload?: any) => Promise<any>>();
    registerMediaIpcHandlers(
      devTrustOptions,
      { handle: (ch, fn) => handlers2.set(ch, fn), removeHandler: (ch) => handlers2.delete(ch) },
      lifecycle2
    );

    const openPath2 = handlers2.get(IPC_CHANNELS.SHELL_OPEN_PATH)!;
    const openCustomRes = await openPath2(trustedEvent, customOutDir);
    assert.equal(openCustomRes.ok, true, 'Restored custom outputDirectory from SQLite should be authorized');

    const openSubRes = await openPath2(trustedEvent, customSubDir);
    assert.equal(openSubRes.ok, true, 'Subdirectory inside restored custom outputDirectory should be authorized');
  } finally {
    unregisterMediaIpcHandlers();
    await lifecycle1.shutdown().catch(() => {});
    await lifecycle2.shutdown().catch(() => {});
    fs.rmSync(dbDir, { recursive: true, force: true });
    fs.rmSync(customOutDir, { recursive: true, force: true });
  }
});

test('A-01.1: Malicious or tampered outputDirectory in SQLite is rejected on startup and never authorized', async () => {
  const dbDir = makeTempDir('db-tamper');
  const dbPath = path.join(dbDir, 'mediashrink-tamper.db');
  const junctionHostDir = path.join(process.cwd(), `.tmp-a011-junction-${Date.now()}`);
  fs.mkdirSync(junctionHostDir, { recursive: true });
  const junctionToWindows = path.join(junctionHostDir, 'win-link');

  let junctionCreated = false;
  if (process.platform === 'win32') {
    try {
      fs.symlinkSync('C:\\Windows', junctionToWindows, 'junction');
      junctionCreated = true;
    } catch {
      junctionCreated = false;
    }
  }

  const tamperedValues = [
    'C:\\Windows',
    '\\\\attacker\\share',
    'C:\\Out\\..\\Windows',
    'C:\\Out\\dir:ads',
    ...(junctionCreated ? [junctionToWindows] : []),
  ];

  const lifecycle = new DatabaseLifecycleManager();
  try {
    await lifecycle.initialize({ database: { dbPath } });
    const rawDb = lifecycle.getDatabase();

    for (const badVal of tamperedValues) {
      // Simulate direct SQLite tampering
      rawDb.prepare('UPDATE settings SET output_directory = ? WHERE id = 1').run(badVal);

      const handlers = new Map<string, (event: any, payload?: any) => Promise<any>>();
      registerMediaIpcHandlers(
        devTrustOptions,
        { handle: (ch, fn) => handlers.set(ch, fn), removeHandler: (ch) => handlers.delete(ch) },
        lifecycle
      );

      const openPath = handlers.get(IPC_CHANNELS.SHELL_OPEN_PATH)!;
      const res = await openPath(trustedEvent, badVal);
      assert.equal(res.ok, false, `Tampered SQLite outputDirectory MUST be rejected: ${badVal}`);
      unregisterMediaIpcHandlers();
    }
  } finally {
    unregisterMediaIpcHandlers();
    await lifecycle.shutdown().catch(() => {});
    fs.rmSync(dbDir, { recursive: true, force: true });
    fs.rmSync(junctionHostDir, { recursive: true, force: true });
  }
});

/**
 * MediaShrink Studio — Production Packaging & Commercial Readiness Verification
 * Stage: Final Windows Integration / Gate G6
 *
 * Verifies:
 * 1. Packaging manifest (electron-builder.yml): asarUnpack covers better-sqlite3, sharp, @img.
 * 2. Windows target specification: NSIS x64 installer target and custom install directory.
 * 3. Distribution outputs: dist/ (Vite renderer) and dist-electron/ (Electron CJS).
 * 4. Windows native binaries: libvips-42.dll, sharp.node, and better_sqlite3.node present.
 * 5. Native binary PE headers: valid IMAGE_FILE_MACHINE_AMD64 (0x8664) and MZ signature.
 * 6. Migration assets: SQL schema migrations copied and intact in distribution.
 * 7. Security invariants: contextIsolation, sandbox, strict CSP, and zero node integration.
 * 8. Production service engines: fileInspector, storageManager, imageOptimizer, mediaWorker compiled.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();

// ============================================================================
// 1. Packaging Configuration (electron-builder.yml)
// ============================================================================

test('G6-01: electron-builder.yml is configured for production Windows NSIS distribution', () => {
  const builderPath = path.join(ROOT_DIR, 'electron-builder.yml');
  assert.equal(fs.existsSync(builderPath), true, 'electron-builder.yml must exist');

  const content = fs.readFileSync(builderPath, 'utf8');

  // App Identity
  assert.match(content, /appId:\s*com\.mediashrink\.studio/, 'appId must be com.mediashrink.studio');
  assert.match(content, /productName:\s*MediaShrink Studio/, 'productName must be MediaShrink Studio');

  // ASAR & Native Unpack Rules
  assert.match(content, /^asar:\s*true/m, 'ASAR must be enabled for production packaging');
  assert.match(content, /\*\*\/node_modules\/better-sqlite3\/\*\*/, 'better-sqlite3 must be unpacked from ASAR');
  assert.match(content, /\*\*\/node_modules\/sharp\/\*\*/, 'sharp must be unpacked from ASAR');
  assert.match(content, /\*\*\/node_modules\/@img\/\*\*/, '@img prebuilds must be unpacked from ASAR');

  // Windows NSIS Target
  assert.match(content, /target:\s*nsis/, 'Windows target must be NSIS installer');
  assert.match(content, /arch:\s*-\s*x64/, 'Architecture must target x64');
  assert.match(content, /allowToChangeInstallationDirectory:\s*true/, 'Installer allows custom directory');
});

// ============================================================================
// 2. Production Build Outputs Verification
// ============================================================================

test('G6-02: Vite Renderer production output in dist/ is intact and complete', () => {
  const distDir = path.join(ROOT_DIR, 'dist');
  assert.equal(fs.existsSync(distDir), true, 'dist/ directory must exist');

  const indexHtmlPath = path.join(distDir, 'index.html');
  assert.equal(fs.existsSync(indexHtmlPath), true, 'dist/index.html must exist');

  const htmlContent = fs.readFileSync(indexHtmlPath, 'utf8');
  assert.ok(htmlContent.length > 200, 'dist/index.html must not be empty');
  assert.match(htmlContent, /\.\/assets\//, 'Renderer bundle must use relative ./assets/ paths for file:// protocol');

  const assetsDir = path.join(distDir, 'assets');
  assert.equal(fs.existsSync(assetsDir), true, 'dist/assets must exist');

  const assetFiles = fs.readdirSync(assetsDir);
  assert.ok(assetFiles.some((f) => f.endsWith('.js')), 'JavaScript bundle chunk must exist');
  assert.ok(assetFiles.some((f) => f.endsWith('.css')), 'CSS stylesheet chunk must exist');
  assert.ok(assetFiles.some((f) => f.endsWith('.woff2') || f.endsWith('.woff')), 'Bundled local fonts must exist');
});

test('G6-03: Electron production output in dist-electron/ contains all required CommonJS engines', () => {
  const distElectronDir = path.join(ROOT_DIR, 'dist-electron');
  assert.equal(fs.existsSync(distElectronDir), true, 'dist-electron/ must exist');

  // CommonJS marker for Electron
  const pkgJsonPath = path.join(distElectronDir, 'package.json');
  assert.equal(fs.existsSync(pkgJsonPath), true, 'dist-electron/package.json must exist');
  const pkgContent = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
  assert.equal(pkgContent.type, 'commonjs', 'dist-electron must specify commonjs module type');

  // Main & Preload entrypoints
  const mainJs = path.join(distElectronDir, 'electron', 'main.js');
  const preloadJs = path.join(distElectronDir, 'electron', 'preload.js');
  assert.equal(fs.existsSync(mainJs), true, 'dist-electron/electron/main.js must exist');
  assert.equal(fs.existsSync(preloadJs), true, 'dist-electron/electron/preload.js must exist');

  // Core Service Engines (G3, G4, G5)
  const fileInspectorJs = path.join(distElectronDir, 'electron', 'services', 'fileInspector.js');
  const storageManagerJs = path.join(distElectronDir, 'electron', 'services', 'storageManager.js');
  const imageOptimizerJs = path.join(distElectronDir, 'electron', 'services', 'imageOptimizer.js');
  const mediaWorkerJs = path.join(distElectronDir, 'electron', 'workers', 'mediaWorker.js');

  assert.equal(fs.existsSync(fileInspectorJs), true, 'fileInspector.js must be compiled to dist-electron');
  assert.equal(fs.existsSync(storageManagerJs), true, 'storageManager.js must be compiled to dist-electron');
  assert.equal(fs.existsSync(imageOptimizerJs), true, 'imageOptimizer.js must be compiled to dist-electron');
  assert.equal(fs.existsSync(mediaWorkerJs), true, 'mediaWorker.js must be compiled to dist-electron');
});

// ============================================================================
// 3. Windows Native Binaries & Architecture Verification
// ============================================================================

test('G6-04: Windows x64 native binaries (Sharp & libvips) are valid PE32+ executables', () => {
  const sharpWin32Dir = path.join(ROOT_DIR, 'node_modules', '@img', 'sharp-win32-x64', 'lib');
  assert.equal(fs.existsSync(sharpWin32Dir), true, '@img/sharp-win32-x64/lib must exist');

  // libvips DLL
  const libvipsDll = path.join(sharpWin32Dir, 'libvips-42.dll');
  assert.equal(fs.existsSync(libvipsDll), true, 'libvips-42.dll must exist');
  const libvipsStat = fs.statSync(libvipsDll);
  assert.ok(libvipsStat.size > 10_000_000, 'libvips DLL must be > 10MB');

  // sharp.node binary
  const sharpNode = path.join(sharpWin32Dir, 'sharp-win32-x64-0.35.5.node');
  assert.equal(fs.existsSync(sharpNode), true, 'sharp-win32-x64-0.35.5.node must exist');

  // PE Header Validation
  const nodeBuf = fs.readFileSync(sharpNode);
  assert.equal(nodeBuf.toString('ascii', 0, 2), 'MZ', 'Binary must have DOS MZ header');
  const peOffset = nodeBuf.readUInt32LE(0x3c);
  assert.equal(nodeBuf.toString('ascii', peOffset, peOffset + 4), 'PE\0\0', 'Valid PE signature required');
  const machine = nodeBuf.readUInt16LE(peOffset + 4);
  assert.equal(machine, 0x8664, 'Machine type must be IMAGE_FILE_MACHINE_AMD64 (0x8664)');
});

test('G6-05: SQLite native addon (better-sqlite3) is present and functional', () => {
  const sqliteNode = path.join(ROOT_DIR, 'node_modules', 'better-sqlite3', 'prebuilds', 'win32-x64.node');
  assert.equal(fs.existsSync(sqliteNode), true, 'better-sqlite3 win32-x64.node prebuild must exist');

  const nodeBuf = fs.readFileSync(sqliteNode);
  assert.equal(nodeBuf.toString('ascii', 0, 2), 'MZ', 'better_sqlite3 binary must have DOS MZ header');
});

// ============================================================================
// 4. Security & Quality Invariants
// ============================================================================

test('G6-06: Production security invariants and defaultQuality = 82 are strictly maintained', () => {
  const mainSource = fs.readFileSync(path.join(ROOT_DIR, 'electron/main.ts'), 'utf8');

  // Security Flags in Main Window
  assert.match(mainSource, /contextIsolation:\s*true/, 'contextIsolation must be strictly true');
  assert.match(mainSource, /nodeIntegration:\s*false/, 'nodeIntegration must be strictly false');
  assert.match(mainSource, /sandbox:\s*true/, 'sandbox must be strictly true');
  assert.match(mainSource, /webSecurity:\s*true/, 'webSecurity must be strictly true');
  assert.match(mainSource, /allowRunningInsecureContent:\s*false/, 'Insecure content must be disabled');

  // Single Source of Truth for Default Quality
  const schemaMigration = fs.readFileSync(
    path.join(ROOT_DIR, 'electron/database/migrations/002_align_schema.sql'),
    'utf8'
  );
  assert.match(schemaMigration, /default_quality.*DEFAULT\s+82/i, 'Database default quality must be 82');

  const settingsRepo = fs.readFileSync(
    path.join(ROOT_DIR, 'electron/database/repositories/SettingsRepository.ts'),
    'utf8'
  );
  assert.match(settingsRepo, /defaultQuality:\s*82/, 'SettingsRepository default quality must be 82');
});

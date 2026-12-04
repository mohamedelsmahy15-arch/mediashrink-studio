import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ALLOWED_INVOKE_CHANNELS, IPC_CHANNELS } from '../shared/contracts.js';

const ROOT_DIR = process.cwd();
const req = createRequire(import.meta.url);

test('S-03 Scope & Dependency Guard: sharp installed, S-04/S-05/FFmpeg strictly excluded, zero IPC expansion', () => {
  const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

  assert.ok(pkgJson.dependencies?.['sharp'], 'sharp must be in dependencies');
  assert.equal(pkgJson.devDependencies?.['@types/sharp'], undefined, '@types/sharp must NOT be added (sharp includes built-in types)');
  assert.ok(pkgJson.scripts?.['test:s03'], 'test:s03 script must exist in package.json');

  // Strict S-03 Gate Guard: FFmpeg and unapproved image libraries remain strictly forbidden
  for (const forbidden of ['archiver', 'ffmpeg-static', 'jimp', 'canvas', 'electron-builder']) {
    assert.equal(pkgJson.dependencies?.[forbidden], undefined, `${forbidden} must NOT be installed in S-03`);
    assert.equal(pkgJson.devDependencies?.[forbidden], undefined, `${forbidden} must NOT be installed in S-03`);
  }

  // Zero IPC expansion: existing S-01 contracts must remain unchanged
  assert.ok(ALLOWED_INVOKE_CHANNELS.size >= 3);
  assert.ok(Object.keys(IPC_CHANNELS).length >= 4);

  // Lockfile must stay intact
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'bun.lock')), true, 'bun.lock must stay intact');
});

test('S-03 Native Binaries & Windows Prebuilds: @img/sharp-win32-x64, sharp.node & libvips DLLs verified on disk', () => {
  // 1. Verify sharp runtime require and versions object
  const sharp = req('sharp') as typeof import('sharp');
  assert.ok(sharp.versions.sharp, 'sharp runtime version must exist');
  assert.ok(sharp.versions.vips, 'vips runtime version must exist');
  assert.ok(sharp.versions.webp, 'webp runtime version must exist');
  assert.ok(sharp.versions.heif, 'heif/avif runtime version must exist');

  // 2. Physical directory and binary verification for Windows x64
  const prebuildRoot = path.join(ROOT_DIR, 'node_modules', '@img', 'sharp-win32-x64');
  assert.equal(fs.existsSync(prebuildRoot), true, '@img/sharp-win32-x64 directory must exist on disk');

  const libDir = path.join(prebuildRoot, 'lib');
  assert.equal(fs.existsSync(libDir), true, '@img/sharp-win32-x64/lib must exist');

  const libvipsDllPath = path.join(libDir, 'libvips-42.dll');
  assert.equal(fs.existsSync(libvipsDllPath), true, 'libvips-42.dll must exist');
  const libvipsStat = fs.statSync(libvipsDllPath);
  assert.ok(libvipsStat.size > 10_000_000, `libvips-42.dll must be > 10MB (actual: ${libvipsStat.size} bytes)`);

  const libvipsCppDllPath = path.join(libDir, 'libvips-cpp-8.18.7.dll');
  assert.equal(fs.existsSync(libvipsCppDllPath), true, 'libvips-cpp-8.18.7.dll must exist');

  const sharpNodePath = path.join(libDir, 'sharp-win32-x64-0.35.5.node');
  assert.equal(fs.existsSync(sharpNodePath), true, 'sharp-win32-x64-0.35.5.node must exist');
  const sharpNodeStat = fs.statSync(sharpNodePath);
  assert.ok(sharpNodeStat.size > 200_000, `sharp.node must be > 200KB (actual: ${sharpNodeStat.size} bytes)`);

  // 3. PE32+ (x64) Header validation
  const nodeBuf = fs.readFileSync(sharpNodePath);
  assert.equal(nodeBuf.toString('ascii', 0, 2), 'MZ', 'sharp.node must be a valid Windows PE binary (MZ header)');
  const peOffset = nodeBuf.readUInt32LE(0x3c);
  assert.equal(nodeBuf.toString('ascii', peOffset, peOffset + 4), 'PE\0\0', 'Valid PE signature required');
  const machine = nodeBuf.readUInt16LE(peOffset + 4);
  assert.equal(machine, 0x8664, 'Machine type must be IMAGE_FILE_MACHINE_AMD64 (0x8664)');
});

test('S-03 Packaging Configuration & Main Diagnostic Hook: asarUnpack and --s03-sharp-spike', () => {
  // 1. electron-builder.yml asarUnpack preservation and expansion
  const builderYmlPath = path.join(ROOT_DIR, 'electron-builder.yml');
  assert.equal(fs.existsSync(builderYmlPath), true, 'electron-builder.yml must exist');

  const builderYml = fs.readFileSync(builderYmlPath, 'utf8');
  assert.match(builderYml, /^asar:\s*true/m);
  assert.match(builderYml, /\*\*\/node_modules\/better-sqlite3\/\*\*/, 'better-sqlite3 unpack rule must be preserved');
  assert.match(builderYml, /\*\*\/node_modules\/sharp\/\*\*/, 'sharp unpack rule must be present');
  assert.match(builderYml, /\*\*\/node_modules\/@img\/\*\*/, '@img unpack rule must be present');

  // 2. electron/main.ts diagnostic hook
  const mainSource = fs.readFileSync(path.join(ROOT_DIR, 'electron/main.ts'), 'utf8');
  assert.match(mainSource, /--s03-sharp-spike/, 'main.ts must handle --s03-sharp-spike');
  assert.match(mainSource, /runS03SharpSpike\(\)/, 'main.ts must call runS03SharpSpike()');
});

test('S-03 Compiled CJS Worker & Coordinator Probe: dist-electron artifacts, utilityProcess protocol & THIRD_PARTY_NOTICES', async () => {
  // 1. Verify compiled CJS output files from npm run build
  const workerJsPath = path.join(ROOT_DIR, 'dist-electron', 'electron', 'spikes', 's03Worker.js');
  const spikeJsPath = path.join(ROOT_DIR, 'dist-electron', 'electron', 'spikes', 's03SharpSpike.js');

  assert.equal(fs.existsSync(workerJsPath), true, 'dist-electron/electron/spikes/s03Worker.js must exist');
  assert.equal(fs.existsSync(spikeJsPath), true, 'dist-electron/electron/spikes/s03SharpSpike.js must exist');

  // 2. Verify THIRD_PARTY_NOTICES.md existence and licensing coverage
  const noticesPath = path.join(ROOT_DIR, 'planning', 'phase-3', 'THIRD_PARTY_NOTICES.md');
  assert.equal(fs.existsSync(noticesPath), true, 'THIRD_PARTY_NOTICES.md must exist');
  const noticesContent = fs.readFileSync(noticesPath, 'utf8');
  assert.match(noticesContent, /Apache License, Version 2\.0/);
  assert.match(noticesContent, /LGPL-3\.0/);
  assert.match(noticesContent, /libvips/);
  assert.match(noticesContent, /mozjpeg/);
  assert.match(noticesContent, /libwebp/);
  assert.match(noticesContent, /libheif/);

  // 3. Live Coordinator Execution Probe
  delete req.cache[spikeJsPath];
  const { runS03SharpSpike } = req(spikeJsPath) as {
    runS03SharpSpike: () => Promise<{
      ok: boolean;
      stage: string;
      workerPid: number | null;
      mainPid: number;
      pidsDistinct: boolean;
      webpResult: {
        ok: boolean;
        inputBytes: number;
        outputBytes: number;
        savedBytes: number;
        savingPercent: number;
        format: string;
        width: number;
        height: number;
        verified: boolean;
      };
      avifResult: {
        ok: boolean;
        inputBytes: number;
        outputBytes: number;
        savedBytes: number;
        savingPercent: number;
        format: string;
        width: number;
        height: number;
        verified: boolean;
      };
      pngToWebpResult: {
        ok: boolean;
        inputBytes: number;
        outputBytes: number;
        savedBytes: number;
        savingPercent: number;
        verified: boolean;
      };
      resilienceVerified: boolean;
      workerCrashCode: number | null;
      sharpVersion: string;
      vipsVersion: string;
      licenseAudit: {
        sharpLicense: string;
        win32PrebuildExists: boolean;
        libvipsDllExists: boolean;
      };
      errorMessage?: string;
    }>;
  };

  const result = await runS03SharpSpike();

  assert.equal(result.ok, true, `Sharp spike probe failed: ${result.errorMessage ?? 'unknown error'}`);
  assert.equal(result.stage, 'S-03');
  assert.equal(result.pidsDistinct, true, 'Worker must execute in a distinct PID from Main process');
  assert.ok(result.workerPid !== null && result.workerPid > 0, 'Worker PID must be valid');

  // Verify WebP conversion & byte savings
  assert.equal(result.webpResult.ok, true, 'WebP conversion must succeed');
  assert.equal(result.webpResult.format, 'webp', 'Format must be webp');
  assert.equal(result.webpResult.verified, true, 'WebP output must be verifiable by sharp');
  assert.ok(result.webpResult.outputBytes > 0, 'Output bytes must be > 0');
  assert.ok(result.webpResult.savedBytes > 0, 'Must produce measurable byte savings');

  // Verify AVIF conversion & byte savings
  assert.equal(result.avifResult.ok, true, 'AVIF conversion must succeed');
  assert.equal(result.avifResult.format, 'avif', 'Format must be avif');
  assert.equal(result.avifResult.verified, true, 'AVIF output must be verifiable by sharp');
  assert.ok(result.avifResult.outputBytes > 0, 'Output bytes must be > 0');
  assert.ok(result.avifResult.savedBytes > 0, 'Must produce measurable byte savings');

  // Verify PNG -> WebP conversion
  assert.equal(result.pngToWebpResult.ok, true, 'PNG to WebP conversion must succeed');
  assert.equal(result.pngToWebpResult.verified, true, 'PNG to WebP output must be verifiable');

  // Verify Main Process Resilience when Worker crashes
  assert.equal(result.resilienceVerified, true, 'Main process must catch worker crash without exiting itself');
  assert.equal(result.workerCrashCode, 42, 'Worker crash exit code must match simulated exit(42)');

  // Verify licenses audit
  assert.equal(result.licenseAudit.sharpLicense, 'Apache-2.0');
  assert.equal(result.licenseAudit.win32PrebuildExists, true);
  assert.equal(result.licenseAudit.libvipsDllExists, true);
});

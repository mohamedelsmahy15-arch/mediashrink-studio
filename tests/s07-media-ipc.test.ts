/**
 * MediaShrink Studio — S-07 Media IPC Test Suite
 * Stage: S-07-C (End-to-End Media IPC, Native Dialogs, and Real Optimization)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  IPC_CHANNELS,
  type FileInspectionResult,
  type IpcResult,
  type OptimizeFileOutput,
} from '../shared/contracts.js';
import {
  registerMediaIpcHandlers,
  unregisterMediaIpcHandlers,
  type IpcMainLike,
} from '../electron/ipc/mediaHandlers.js';
import { type RendererTrustOptions } from '../electron/ipc/security.js';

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

const untrustedEvent = {
  senderFrame: { url: 'https://attacker.evil.com/' },
  sender: {
    mainFrame: mainFrameRef,
    getURL: () => 'http://localhost:3000/',
    isDestroyed: () => false,
  },
};

const handlers = new Map<string, (event: any, payload?: any) => Promise<any>>();

const testIpc: IpcMainLike = {
  handle: (channel: string, listener: (event: any, payload?: any) => Promise<any>) => {
    handlers.set(channel, listener);
  },
  removeHandler: (channel: string) => {
    handlers.delete(channel);
  },
};

function createTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    `mediashrink-media-test-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

test('S-07 Media IPC: Security - untrusted senders are strictly rejected', async () => {
  registerMediaIpcHandlers(devTrustOptions, testIpc);

  const inspectHandler = handlers.get(IPC_CHANNELS.MEDIA_INSPECT_FILE);
  assert.ok(inspectHandler);

  const res = (await inspectHandler(untrustedEvent, 'any-path.jpg')) as IpcResult<FileInspectionResult>;
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.error.code, 'UNTRUSTED_SENDER');
  }

  unregisterMediaIpcHandlers();
});

test('S-07 Media IPC: File Inspection on real image returns accurate metadata', async () => {
  registerMediaIpcHandlers(devTrustOptions, testIpc);

  const tempDir = createTempDir('inspect');
  const testImg = path.join(tempDir, 'test.jpg');
  await sharp({
    create: {
      width: 320,
      height: 240,
      channels: 3,
      background: { r: 100, g: 150, b: 200 },
    },
  })
    .jpeg({ quality: 90 })
    .toFile(testImg);

  const inspectHandler = handlers.get(IPC_CHANNELS.MEDIA_INSPECT_FILE);
  assert.ok(inspectHandler);

  const res = (await inspectHandler(trustedEvent, testImg)) as IpcResult<FileInspectionResult>;
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.isValid, true);
    assert.equal(res.data.detectedFormat, 'jpeg');
    assert.equal(res.data.width, 320);
    assert.equal(res.data.height, 240);
    assert.ok(res.data.fileSizeBytes > 0);
  }

  unregisterMediaIpcHandlers();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('S-07 Media IPC: Real Image Optimization end-to-end atomic writing to output dir', async () => {
  registerMediaIpcHandlers(devTrustOptions, testIpc);

  const tempDir = createTempDir('optimize');
  const sourceImg = path.join(tempDir, 'photo.png');
  const outDir = path.join(tempDir, 'output');

  // Create uncompressed raw PNG to guarantee compression savings
  await sharp({
    create: {
      width: 400,
      height: 400,
      channels: 3,
      background: { r: 255, g: 128, b: 64 },
    },
  })
    .png({ compressionLevel: 0 })
    .toFile(sourceImg);

  const optHandler = handlers.get(IPC_CHANNELS.MEDIA_OPTIMIZE_FILE);
  assert.ok(optHandler);

  const res = (await optHandler(trustedEvent, {
    inputPath: sourceImg,
    outputDirectory: outDir,
    mode: 'smart_auto',
    targetFormat: 'webp',
    quality: 82,
  })) as IpcResult<OptimizeFileOutput>;

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.status, 'done');
    assert.ok(res.data.outputPath);
    assert.ok(fs.existsSync(res.data.outputPath));
    assert.ok(res.data.outputBytes < res.data.originalBytes);
    assert.ok(res.data.savedBytes > 0);
    assert.equal(res.data.outputFormat, 'webp');
  }

  unregisterMediaIpcHandlers();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('S-07 Media IPC: shell:openPath and shell:showItemInFolder security and execution', async () => {
  const handlers = new Map<string, (event: any, payload: any) => Promise<any>>();
  const testIpc: IpcMainLike = {
    handle(channel: string, listener: (event: any, ...args: any[]) => any) {
      handlers.set(channel, listener);
    },
    removeHandler(channel: string) {
      handlers.delete(channel);
    },
  };

  registerMediaIpcHandlers(devTrustOptions, testIpc);

  const openPathHandler = handlers.get(IPC_CHANNELS.SHELL_OPEN_PATH);
  const showItemHandler = handlers.get(IPC_CHANNELS.SHELL_SHOW_ITEM);
  assert.ok(openPathHandler);
  assert.ok(showItemHandler);

  // 1. Untrusted sender rejected
  const untrustedOpen = await openPathHandler(untrustedEvent, 'C:\\dummy');
  assert.equal(untrustedOpen.ok, false);
  assert.equal(untrustedOpen.error.code, 'UNTRUSTED_SENDER');

  const untrustedShow = await showItemHandler(untrustedEvent, 'C:\\dummy\\file.png');
  assert.equal(untrustedShow.ok, false);
  assert.equal(untrustedShow.error.code, 'UNTRUSTED_SENDER');

  // 2. Empty payload rejected
  const emptyOpen = await openPathHandler(trustedEvent, '');
  assert.equal(emptyOpen.ok, false);
  assert.equal(emptyOpen.error.code, 'INVALID_PAYLOAD');

  const emptyShow = await showItemHandler(trustedEvent, '   ');
  assert.equal(emptyShow.ok, false);
  assert.equal(emptyShow.error.code, 'INVALID_PAYLOAD');

  // 3. Trusted call with valid folder succeeds
  const tempDir = createTempDir('shell-test');
  const validOpen = await openPathHandler(trustedEvent, tempDir);
  assert.equal(validOpen.ok, true);
  assert.equal(validOpen.data, true);

  const validShow = await showItemHandler(trustedEvent, path.join(tempDir, 'nonexistent.png'));
  assert.equal(validShow.ok, true);
  assert.equal(validShow.data, true);

  unregisterMediaIpcHandlers();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

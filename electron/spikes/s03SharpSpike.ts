import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type {
  S03WorkerIncomingMessage,
  S03WorkerOutgoingMessage,
  S03WorkerPongResponse,
  S03WorkerOptimizeResponse,
} from './s03Worker.js';

export interface S03SpikeResult {
  ok: boolean;
  stage: 'S-03';
  workerPid: number | null;
  mainPid: number;
  pidsDistinct: boolean;
  executionEnvironment: 'electron-utility-process' | 'node-child-process';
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
}

interface WorkerHandle {
  pid: number | null;
  postMessage: (msg: S03WorkerIncomingMessage) => void;
  onMessage: (handler: (msg: S03WorkerOutgoingMessage) => void) => void;
  onExit: (handler: (code: number | null) => void) => void;
  terminate: () => void;
}

function resolveWorkerScriptPath(): string {
  const compiledJs = path.resolve(__dirname, 's03Worker.js');
  if (fs.existsSync(compiledJs)) {
    return compiledJs;
  }
  const distJs = path.resolve(process.cwd(), 'dist-electron', 'electron', 'spikes', 's03Worker.js');
  if (fs.existsSync(distJs)) {
    return distJs;
  }
  return path.resolve(__dirname, 's03Worker.ts');
}

function spawnWorker(workerPath: string): { handle: WorkerHandle; env: 'electron-utility-process' | 'node-child-process' } {
  // Use Electron utilityProcess when running inside Electron
  if (process.versions.electron) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { utilityProcess } = require('electron') as typeof import('electron');
    const child = utilityProcess.fork(workerPath, [], {
      serviceName: 's03-sharp-worker',
      stdio: 'inherit',
    });

    const handle: WorkerHandle = {
      get pid() {
        return child.pid ?? null;
      },
      postMessage: (msg) => child.postMessage(msg),
      onMessage: (handler) => {
        child.on('message', (data) => handler(data as S03WorkerOutgoingMessage));
      },
      onExit: (handler) => {
        child.on('exit', (code) => handler(code));
      },
      terminate: () => {
        try {
          child.kill();
        } catch {
          // Ignore kill errors on closed processes
        }
      },
    };
    return { handle, env: 'electron-utility-process' };
  }

  // Fallback to child_process.fork for Node.js test runner execution
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cp = require('node:child_process') as typeof import('node:child_process');
  const child = cp.fork(workerPath, [], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });

  const handle: WorkerHandle = {
    get pid() {
      return child.pid ?? null;
    },
    postMessage: (msg) => child.send(msg),
    onMessage: (handler) => {
      child.on('message', (data) => handler(data as S03WorkerOutgoingMessage));
    },
    onExit: (handler) => {
      child.on('exit', (code) => handler(code));
    },
    terminate: () => {
      try {
        child.kill();
      } catch {
        // Ignore kill errors
      }
    },
  };
  return { handle, env: 'node-child-process' };
}

function sendWorkerMessage<T extends S03WorkerOutgoingMessage>(
  worker: WorkerHandle,
  message: S03WorkerIncomingMessage,
  expectedType: T['type'],
  timeoutMs = 15000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Worker message timeout (${timeoutMs}ms) for type: ${message.type}`));
    }, timeoutMs);

    worker.onMessage((msg) => {
      if (msg.id === message.id && msg.type === expectedType) {
        clearTimeout(timer);
        resolve(msg as T);
      }
    });

    worker.postMessage(message);
  });
}

export async function runS03SharpSpike(): Promise<S03SpikeResult> {
  const mainPid = process.pid;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediashrink-s03-spike-'));
  const workerScript = resolveWorkerScriptPath();

  let primaryWorker: WorkerHandle | null = null;
  let crashTestWorker: WorkerHandle | null = null;

  try {
    // 1. Audit license and Windows native binaries presence on disk
    const prebuildPkgPath = path.resolve(
      process.cwd(),
      'node_modules',
      '@img',
      'sharp-win32-x64'
    );
    const win32PrebuildExists = fs.existsSync(prebuildPkgPath);
    const libvipsDllPath = path.join(prebuildPkgPath, 'lib', 'libvips-42.dll');
    const libvipsDllExists = fs.existsSync(libvipsDllPath);

    // 2. Launch Primary Worker via utilityProcess (or Node fallback)
    const { handle, env } = spawnWorker(workerScript);
    primaryWorker = handle;

    // 3. Handshake with worker (ping / pong)
    const pong = await sendWorkerMessage<S03WorkerPongResponse>(
      primaryWorker,
      { type: 'ping', id: 'probe-handshake' },
      'pong'
    );

    const workerPid = primaryWorker.pid ?? pong.pid;
    const pidsDistinct = workerPid !== null && workerPid !== mainPid;

    // 4. Prepare real test input files
    // Use bundled project sample image or generate test source
    const projectSampleJpeg = path.resolve(
      process.cwd(),
      'src',
      'assets',
      'images',
      'sample_armchair_product_1794722516863.jpg'
    );
    let testJpegPath = path.join(tempDir, 'sample-input.jpg');

    if (fs.existsSync(projectSampleJpeg)) {
      fs.copyFileSync(projectSampleJpeg, testJpegPath);
    } else {
      // Create high-detail photographic pattern JPEG if sample file is absent
      await sharp({
        create: {
          width: 800,
          height: 600,
          channels: 3,
          background: { r: 180, g: 120, b: 60 },
        },
      })
        .jpeg({ quality: 90 })
        .toFile(testJpegPath);
    }

    // Create high-resolution test PNG with transparency
    const testPngPath = path.join(tempDir, 'sample-input.png');
    await sharp({
      create: {
        width: 600,
        height: 400,
        channels: 4,
        background: { r: 30, g: 140, b: 220, alpha: 0.85 },
      },
    })
      .png({ compressionLevel: 6 })
      .toFile(testPngPath);

    // 5. Test Optimization 1: JPEG -> WebP
    const webpOutPath = path.join(tempDir, 'optimized.webp');
    const webpRes = await sendWorkerMessage<S03WorkerOptimizeResponse>(
      primaryWorker,
      {
        type: 'optimize',
        id: 'opt-webp',
        inputPath: testJpegPath,
        outputPath: webpOutPath,
        targetFormat: 'webp',
        quality: 80,
      },
      'optimize_result'
    );

    // 6. Test Optimization 2: JPEG -> AVIF
    const avifOutPath = path.join(tempDir, 'optimized.avif');
    const avifRes = await sendWorkerMessage<S03WorkerOptimizeResponse>(
      primaryWorker,
      {
        type: 'optimize',
        id: 'opt-avif',
        inputPath: testJpegPath,
        outputPath: avifOutPath,
        targetFormat: 'avif',
        quality: 65,
      },
      'optimize_result'
    );

    // 7. Test Optimization 3: PNG -> WebP
    const pngWebpOutPath = path.join(tempDir, 'png-optimized.webp');
    const pngWebpRes = await sendWorkerMessage<S03WorkerOptimizeResponse>(
      primaryWorker,
      {
        type: 'optimize',
        id: 'opt-png-webp',
        inputPath: testPngPath,
        outputPath: pngWebpOutPath,
        targetFormat: 'webp',
        quality: 80,
      },
      'optimize_result'
    );

    // Terminate primary worker cleanly
    primaryWorker.terminate();
    primaryWorker = null;

    // 8. Test Main Process Resilience against Worker Crash
    // Spawn a separate worker and order it to simulate a fatal crash
    let crashCode: number | null = null;
    const crashTest = spawnWorker(workerScript);
    crashTestWorker = crashTest.handle;

    const crashPromise = new Promise<number | null>((resolve) => {
      crashTestWorker?.onExit((code) => {
        resolve(code);
      });
    });

    // Fire fatal crash instruction to worker
    crashTestWorker.postMessage({ type: 'simulate_crash', id: 'crash-probe' });

    // Await worker exit with timeout
    crashCode = await Promise.race([
      crashPromise,
      new Promise<null>((r) => setTimeout(() => r(null), 5000)),
    ]);

    const resilienceVerified = crashCode === 42;
    crashTestWorker = null;

    const allSuccessful =
      webpRes.ok &&
      webpRes.verified &&
      webpRes.outputBytes > 0 &&
      avifRes.ok &&
      avifRes.verified &&
      avifRes.outputBytes > 0 &&
      pngWebpRes.ok &&
      pngWebpRes.verified &&
      pidsDistinct &&
      resilienceVerified;

    return {
      ok: allSuccessful,
      stage: 'S-03',
      workerPid,
      mainPid,
      pidsDistinct,
      executionEnvironment: env,
      webpResult: {
        ok: webpRes.ok,
        inputBytes: webpRes.inputBytes,
        outputBytes: webpRes.outputBytes,
        savedBytes: webpRes.savedBytes,
        savingPercent: webpRes.savingPercent,
        format: webpRes.outputFormat,
        width: webpRes.width,
        height: webpRes.height,
        verified: webpRes.verified,
      },
      avifResult: {
        ok: avifRes.ok,
        inputBytes: avifRes.inputBytes,
        outputBytes: avifRes.outputBytes,
        savedBytes: avifRes.savedBytes,
        savingPercent: avifRes.savingPercent,
        format: avifRes.outputFormat,
        width: avifRes.width,
        height: avifRes.height,
        verified: avifRes.verified,
      },
      pngToWebpResult: {
        ok: pngWebpRes.ok,
        inputBytes: pngWebpRes.inputBytes,
        outputBytes: pngWebpRes.outputBytes,
        savedBytes: pngWebpRes.savedBytes,
        savingPercent: pngWebpRes.savingPercent,
        verified: pngWebpRes.verified,
      },
      resilienceVerified,
      workerCrashCode: crashCode,
      sharpVersion: pong.versions.sharp,
      vipsVersion: pong.versions.vips,
      licenseAudit: {
        sharpLicense: 'Apache-2.0',
        win32PrebuildExists,
        libvipsDllExists,
      },
    };
  } catch (error) {
    return {
      ok: false,
      stage: 'S-03',
      workerPid: null,
      mainPid,
      pidsDistinct: false,
      executionEnvironment: 'electron-utility-process',
      webpResult: {
        ok: false,
        inputBytes: 0,
        outputBytes: 0,
        savedBytes: 0,
        savingPercent: 0,
        format: 'webp',
        width: 0,
        height: 0,
        verified: false,
      },
      avifResult: {
        ok: false,
        inputBytes: 0,
        outputBytes: 0,
        savedBytes: 0,
        savingPercent: 0,
        format: 'avif',
        width: 0,
        height: 0,
        verified: false,
      },
      pngToWebpResult: {
        ok: false,
        inputBytes: 0,
        outputBytes: 0,
        savedBytes: 0,
        savingPercent: 0,
        verified: false,
      },
      resilienceVerified: false,
      workerCrashCode: null,
      sharpVersion: sharp.versions.sharp,
      vipsVersion: sharp.versions.vips,
      licenseAudit: {
        sharpLicense: 'Apache-2.0',
        win32PrebuildExists: false,
        libvipsDllExists: false,
      },
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  } finally {
    // Ensure both workers are cleanly shut down
    primaryWorker?.terminate();
    crashTestWorker?.terminate();

    // Clean up temporary files
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore temp dir cleanup errors
    }
  }
}

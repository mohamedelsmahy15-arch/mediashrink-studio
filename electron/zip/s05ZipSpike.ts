import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork as forkNodeChild, type ChildProcess } from 'node:child_process';
import type {
  S05WorkerIncomingMessage,
  S05WorkerOutgoingMessage,
  S05WorkerPongResponse,
  S05WorkerExtractResponse,
  S05WorkerCreateResponse,
} from './s05Worker.js';

export interface S05SpikeResult {
  ok: boolean;
  stage: 'S-05';
  workerPid: number | null;
  mainPid: number;
  pidsDistinct: boolean;
  executionEnvironment: 'electron-utility-process' | 'node-child-process';
  createZipResult: {
    ok: boolean;
    outputZipPath: string;
    totalBytes: number;
    entryCount: number;
    verified: boolean;
  };
  extractZipResult: {
    ok: boolean;
    extractedFiles: string[];
    totalBytes: number;
    entryCount: number;
    verified: boolean;
  };
  arabicFilenameVerified: boolean;
  crcIntegrityVerified: boolean;
  corruptArchiveRejected: boolean;
  resilienceVerified: boolean;
  workerCrashCode: number | null;
  tempSessionCleaned: boolean;
  errorMessage?: string;
}

interface WorkerHandle {
  pid: number;
  send: (msg: S05WorkerIncomingMessage) => void;
  waitForMessage: <T extends S05WorkerOutgoingMessage>(
    predicate: (msg: S05WorkerOutgoingMessage) => msg is T,
    timeoutMs?: number
  ) => Promise<T>;
  waitForExit: (timeoutMs?: number) => Promise<{ code: number | null; signal: string | null }>;
  terminate: () => void;
}

function getCurrentDir(): string {
  if (typeof __dirname === 'string') {
    return __dirname;
  }
  return path.resolve(process.cwd(), 'electron', 'zip');
}

function resolveWorkerScriptPath(): { scriptPath: string; isCompiled: boolean } {
  const isElectron = Boolean(process.versions.electron);
  const currentDir = getCurrentDir();

  if (isElectron) {
    const compiledPath = path.resolve(currentDir, 's05Worker.js');
    if (fs.existsSync(compiledPath)) {
      return { scriptPath: compiledPath, isCompiled: true };
    }
  }

  const tsSourcePath = path.resolve(currentDir, 's05Worker.ts');
  if (fs.existsSync(tsSourcePath)) {
    return { scriptPath: tsSourcePath, isCompiled: false };
  }

  // Fallback to compiled path
  return { scriptPath: path.resolve(currentDir, 's05Worker.js'), isCompiled: true };
}

function spawnS05Worker(): WorkerHandle {
  const isElectron = Boolean(process.versions.electron);
  const { scriptPath } = resolveWorkerScriptPath();

  if (isElectron) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { utilityProcess } = require('electron') as typeof import('electron');
      if (utilityProcess && typeof utilityProcess.fork === 'function') {
        const child = utilityProcess.fork(scriptPath, [], {
          serviceName: 'MediaShrink-S05-Zip-Worker',
          stdio: 'inherit',
        });

        let cachedPid = child.pid ?? 0;

        const listeners = new Set<(msg: S05WorkerOutgoingMessage) => void>();
        const exitListeners = new Set<(res: { code: number | null; signal: string | null }) => void>();

        child.on('message', (msg: unknown) => {
          const workerMsg = msg as S05WorkerOutgoingMessage;
          if (workerMsg.type === 'pong' && workerMsg.pid) {
            cachedPid = workerMsg.pid;
          }
          for (const l of listeners) l(workerMsg);
        });

        child.on('exit', (code: number) => {
          for (const el of exitListeners) el({ code, signal: null });
        });

        return {
          get pid() {
            return cachedPid || (child.pid ?? 0);
          },
          send(msg: S05WorkerIncomingMessage) {
            child.postMessage(msg);
          },
          waitForMessage<T extends S05WorkerOutgoingMessage>(
            predicate: (msg: S05WorkerOutgoingMessage) => msg is T,
            timeoutMs = 15000
          ): Promise<T> {
            return new Promise<T>((resolve, reject) => {
              const timer = setTimeout(() => {
                listeners.delete(onMsg);
                reject(new Error(`Timeout (${timeoutMs}ms) waiting for worker response`));
              }, timeoutMs);

              function onMsg(msg: S05WorkerOutgoingMessage) {
                if (predicate(msg)) {
                  clearTimeout(timer);
                  listeners.delete(onMsg);
                  resolve(msg);
                }
              }

              listeners.add(onMsg);
            });
          },
          waitForExit(timeoutMs = 10000): Promise<{ code: number | null; signal: string | null }> {
            return new Promise((resolve, reject) => {
              const timer = setTimeout(() => {
                reject(new Error(`Timeout (${timeoutMs}ms) waiting for worker to exit`));
              }, timeoutMs);

              exitListeners.add((res) => {
                clearTimeout(timer);
                resolve(res);
              });
            });
          },
          terminate() {
            try {
              child.kill();
            } catch {
              // ignore kill errors
            }
          },
        };
      }
    } catch {
      // Fallback to node child process fork if electron utilityProcess is not accessible
    }
  }

  // Node child_process fallback for testing environments
  const execArgv = process.execArgv.includes('--loader') || scriptPath.endsWith('.ts')
    ? ['--import', 'tsx']
    : [];

  const child: ChildProcess = forkNodeChild(scriptPath, [], {
    execArgv,
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  });

  const listeners = new Set<(msg: S05WorkerOutgoingMessage) => void>();
  const exitListeners = new Set<(res: { code: number | null; signal: string | null }) => void>();

  child.on('message', (msg: unknown) => {
    const workerMsg = msg as S05WorkerOutgoingMessage;
    for (const l of listeners) l(workerMsg);
  });

  child.on('exit', (code: number | null, signal: string | null) => {
    for (const el of exitListeners) el({ code, signal });
  });

  return {
    pid: child.pid ?? 0,
    send(msg: S05WorkerIncomingMessage) {
      child.send(msg);
    },
    waitForMessage<T extends S05WorkerOutgoingMessage>(
      predicate: (msg: S05WorkerOutgoingMessage) => msg is T,
      timeoutMs = 15000
    ): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          listeners.delete(onMsg);
          reject(new Error(`Timeout (${timeoutMs}ms) waiting for worker response`));
        }, timeoutMs);

        function onMsg(msg: S05WorkerOutgoingMessage) {
          if (predicate(msg)) {
            clearTimeout(timer);
            listeners.delete(onMsg);
            resolve(msg);
          }
        }

        listeners.add(onMsg);
      });
    },
    waitForExit(timeoutMs = 10000): Promise<{ code: number | null; signal: string | null }> {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timeout (${timeoutMs}ms) waiting for worker to exit`));
        }, timeoutMs);

        exitListeners.add((res) => {
          clearTimeout(timer);
          resolve(res);
        });
      });
    },
    terminate() {
      try {
        child.kill();
      } catch {
        // ignore kill errors
      }
    },
  };
}

/**
 * Runs the complete S-05 ZIP Streaming Spike verification:
 * 1. Spawns isolated worker process and validates handshake PID independence.
 * 2. Streams and creates a real ZIP archive containing Arabic and binary files.
 * 3. Streams and extracts the ZIP archive into a sandboxed session folder.
 * 4. Verifies byte-level integrity, CRC32, and Arabic UTF-8 filename preservation.
 * 5. Verifies graceful error handling on corrupt archives.
 * 6. Verifies fault isolation on worker crash (code 42) leaving parent process unharmed.
 * 7. Verifies clean teardown of all temporary session files.
 */
export async function runS05ZipSpike(): Promise<S05SpikeResult> {
  const isElectron = Boolean(process.versions.electron);
  const executionEnvironment = isElectron ? 'electron-utility-process' : 'node-child-process';
  const mainPid = process.pid;

  const sessionRoot = path.join(os.tmpdir(), `mediashrink-s05-spike-${Date.now()}`);
  const inputDir = path.join(sessionRoot, 'input');
  const extractDir = path.join(sessionRoot, 'extracted');
  const outputZipPath = path.join(sessionRoot, 'output', 'verified_archive.zip');

  fs.mkdirSync(inputDir, { recursive: true });
  fs.mkdirSync(extractDir, { recursive: true });

  let worker: WorkerHandle | null = null;
  let workerPid: number | null = null;
  let pidsDistinct = false;

  try {
    // 1. Spawn Worker & Handshake
    worker = spawnS05Worker();

    worker.send({ type: 'ping', id: 'handshake-1' });
    const pong = await worker.waitForMessage(
      (m): m is S05WorkerPongResponse => m.type === 'pong' && m.id === 'handshake-1',
      8000
    );

    workerPid = pong.pid || worker.pid;
    pidsDistinct = Boolean(workerPid && workerPid !== mainPid);

    // 2. Prepare Sample Source Files (including Arabic text and nested subfolder)
    const arabicText = 'مستند وسائط مضغوط لـ MediaShrink Studio - اختبار S-05 المتدفق على Windows';
    const sampleArabicFile = path.join(inputDir, 'arabic_sample.txt');
    fs.writeFileSync(sampleArabicFile, arabicText, 'utf8');

    const sampleJsonFile = path.join(inputDir, 'metadata.json');
    fs.writeFileSync(sampleJsonFile, JSON.stringify({ app: 'MediaShrink Studio', stage: 'S-05' }, null, 2), 'utf8');

    const sampleBinaryFile = path.join(inputDir, 'test_pattern.bin');
    const binBuffer = Buffer.alloc(16 * 1024, 0xa5); // 16 KB test pattern
    fs.writeFileSync(sampleBinaryFile, binBuffer);

    // 3. Worker Action: Create ZIP Archive
    worker.send({
      type: 'create_zip',
      id: 'create-1',
      outputZipPath,
      entries: [
        { sourceFilePath: sampleArabicFile, metadataPath: 'مستندات/تقرير_عربي_2026.txt' },
        { sourceFilePath: sampleJsonFile, metadataPath: 'config/metadata.json' },
        { sourceFilePath: sampleBinaryFile, metadataPath: 'data/test_pattern.bin' },
      ],
    });

    const createRes = await worker.waitForMessage(
      (m): m is S05WorkerCreateResponse => m.type === 'create_result' && m.id === 'create-1',
      12000
    );

    const zipFileExists = fs.existsSync(outputZipPath) && fs.statSync(outputZipPath).size > 0;
    const createZipVerified = createRes.ok && zipFileExists && createRes.entryCount === 3;

    // 4. Worker Action: Extract ZIP Archive
    worker.send({
      type: 'extract_zip',
      id: 'extract-1',
      zipPath: outputZipPath,
      destinationDir: extractDir,
    });

    const extractRes = await worker.waitForMessage(
      (m): m is S05WorkerExtractResponse => m.type === 'extract_result' && m.id === 'extract-1',
      12000
    );

    // Verify extracted files
    const extractedArabicPath = path.join(extractDir, 'مستندات', 'تقرير_عربي_2026.txt');
    const extractedJsonPath = path.join(extractDir, 'config', 'metadata.json');
    const extractedBinPath = path.join(extractDir, 'data', 'test_pattern.bin');

    const arabicExists = fs.existsSync(extractedArabicPath);
    const arabicContentMatches = arabicExists && fs.readFileSync(extractedArabicPath, 'utf8') === arabicText;

    const binExists = fs.existsSync(extractedBinPath);
    const binMatches = binExists && fs.readFileSync(extractedBinPath).equals(binBuffer);

    const extractZipVerified = extractRes.ok && arabicContentMatches && binMatches && extractRes.entryCount === 3;

    // 5. Worker Action: Reject Corrupted ZIP File Gracefully
    const corruptZipPath = path.join(sessionRoot, 'corrupted.zip');
    fs.writeFileSync(corruptZipPath, Buffer.from('PK\x03\x04GARBAGE_DATA_NOT_A_VALID_ZIP_HEADER'));

    worker.send({
      type: 'extract_zip',
      id: 'corrupt-test-1',
      zipPath: corruptZipPath,
      destinationDir: path.join(sessionRoot, 'corrupt_out'),
    });

    const corruptRes = await worker.waitForMessage(
      (m): m is S05WorkerExtractResponse => m.type === 'extract_result' && m.id === 'corrupt-test-1',
      8000
    );

    const corruptArchiveRejected = !corruptRes.ok && Boolean(corruptRes.errorMessage);

    // 6. Worker Action: Fault Isolation via Simulated Crash (Exit Code 42)
    const exitPromise = worker.waitForExit(8000);
    worker.send({ type: 'simulate_crash', id: 'crash-1' });

    const exitResult = await exitPromise;
    const workerCrashCode = exitResult.code;
    const resilienceVerified = workerCrashCode === 42 && process.pid === mainPid;

    // 7. Cleanup Session Folder
    let tempSessionCleaned = false;
    try {
      fs.rmSync(sessionRoot, { recursive: true, force: true });
      tempSessionCleaned = !fs.existsSync(sessionRoot);
    } catch {
      tempSessionCleaned = false;
    }

    const overallOk =
      Boolean(pidsDistinct) &&
      createZipVerified &&
      extractZipVerified &&
      arabicContentMatches &&
      binMatches &&
      corruptArchiveRejected &&
      resilienceVerified &&
      tempSessionCleaned;

    const result: S05SpikeResult = {
      ok: overallOk,
      stage: 'S-05',
      workerPid,
      mainPid,
      pidsDistinct,
      executionEnvironment,
      createZipResult: {
        ok: createRes.ok,
        outputZipPath: createRes.outputZipPath,
        totalBytes: createRes.totalBytes,
        entryCount: createRes.entryCount,
        verified: createZipVerified,
      },
      extractZipResult: {
        ok: extractRes.ok,
        extractedFiles: extractRes.extractedFiles,
        totalBytes: extractRes.totalBytes,
        entryCount: extractRes.entryCount,
        verified: extractZipVerified,
      },
      arabicFilenameVerified: arabicContentMatches,
      crcIntegrityVerified: binMatches,
      corruptArchiveRejected,
      resilienceVerified,
      workerCrashCode,
      tempSessionCleaned,
    };

    return result;
  } catch (error) {
    if (worker) {
      worker.terminate();
    }
    try {
      if (fs.existsSync(sessionRoot)) {
        fs.rmSync(sessionRoot, { recursive: true, force: true });
      }
    } catch {
      // ignore teardown error
    }

    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      stage: 'S-05',
      workerPid,
      mainPid,
      pidsDistinct: false,
      executionEnvironment,
      createZipResult: { ok: false, outputZipPath: '', totalBytes: 0, entryCount: 0, verified: false },
      extractZipResult: { ok: false, extractedFiles: [], totalBytes: 0, entryCount: 0, verified: false },
      arabicFilenameVerified: false,
      crcIntegrityVerified: false,
      corruptArchiveRejected: false,
      resilienceVerified: false,
      workerCrashCode: null,
      tempSessionCleaned: false,
      errorMessage,
    };
  }
}

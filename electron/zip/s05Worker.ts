import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import yazl from 'yazl';
import {
  validateZipEntry,
  createZipByteTracker,
  ZipCumulativeTracker,
} from './zipSecurity.js';

// --- Worker Message Protocol Contracts ---

export interface S05WorkerPingMessage {
  type: 'ping';
  id: string;
}

export interface S05WorkerExtractMessage {
  type: 'extract_zip';
  id: string;
  zipPath: string;
  destinationDir: string;
}

export interface S05WorkerCreateMessage {
  type: 'create_zip';
  id: string;
  outputZipPath: string;
  entries: Array<{
    sourceFilePath: string;
    metadataPath: string;
  }>;
}

export interface S05WorkerCancelMessage {
  type: 'cancel';
  id: string;
}

export interface S05WorkerCrashMessage {
  type: 'simulate_crash';
  id: string;
}

export type S05WorkerIncomingMessage =
  | S05WorkerPingMessage
  | S05WorkerExtractMessage
  | S05WorkerCreateMessage
  | S05WorkerCancelMessage
  | S05WorkerCrashMessage;

export interface S05WorkerPongResponse {
  type: 'pong';
  id: string;
  pid: number;
  versions: {
    node: string;
    yauzl: string;
    yazl: string;
  };
}

export interface S05WorkerExtractResponse {
  type: 'extract_result';
  id: string;
  ok: boolean;
  zipPath: string;
  destinationDir: string;
  extractedFiles: string[];
  totalBytes: number;
  entryCount: number;
  errorMessage?: string;
}

export interface S05WorkerCreateResponse {
  type: 'create_result';
  id: string;
  ok: boolean;
  outputZipPath: string;
  totalBytes: number;
  entryCount: number;
  errorMessage?: string;
}

export interface S05WorkerCancelledResponse {
  type: 'cancelled';
  id: string;
}

export interface S05WorkerErrorResponse {
  type: 'error';
  id: string;
  code: string;
  message: string;
}

export type S05WorkerOutgoingMessage =
  | S05WorkerPongResponse
  | S05WorkerExtractResponse
  | S05WorkerCreateResponse
  | S05WorkerCancelledResponse
  | S05WorkerErrorResponse;

// Active operations map for graceful cancellation
const activeAbortControllers = new Map<string, AbortController>();

function postToParent(message: S05WorkerOutgoingMessage): void {
  // Support Electron utilityProcess parentPort or Node.js child_process IPC
  const electronProcess = process as unknown as {
    parentPort?: { postMessage: (msg: unknown) => void };
  };

  if (electronProcess.parentPort && typeof electronProcess.parentPort.postMessage === 'function') {
    electronProcess.parentPort.postMessage(message);
  } else if (typeof process.send === 'function') {
    process.send(message);
  }
}

function openZipFile(zipPath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true }, (err, zipfile) => {
      if (err || !zipfile) {
        return reject(err ?? new Error(`Failed to open zip file: ${zipPath}`));
      }
      resolve(zipfile);
    });
  });
}

function openEntryReadStream(
  zipfile: yauzl.ZipFile,
  entry: yauzl.Entry
): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        return reject(
          err ?? new Error(`Failed to open read stream for entry: ${entry.fileName}`)
        );
      }
      resolve(stream);
    });
  });
}

/**
 * Extracts a ZIP archive safely using true streaming backpressure.
 * Validates each entry against Zip Slip, Zip Bomb, and Windows device names.
 */
async function executeExtractZip(
  zipPath: string,
  destinationDir: string,
  signal?: AbortSignal
): Promise<{ extractedFiles: string[]; totalBytes: number; entryCount: number }> {
  // Ensure target root directory exists
  fs.mkdirSync(destinationDir, { recursive: true });

  const cumulativeTracker = new ZipCumulativeTracker();
  const extractedFiles: string[] = [];

  const zipfile = await openZipFile(zipPath);

  return new Promise((resolve, reject) => {
    let isTerminated = false;

    const cleanupAndReject = (err: Error) => {
      if (isTerminated) return;
      isTerminated = true;
      try {
        zipfile.close();
      } catch {
        // ignore close error during teardown
      }
      reject(err);
    };

    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          cleanupAndReject(new Error('ZIP_OPERATION_ABORTED'));
        },
        { once: true }
      );
    }

    zipfile.on('error', (err) => {
      cleanupAndReject(err instanceof Error ? err : new Error(String(err)));
    });

    zipfile.on('entry', async (entry: yauzl.Entry) => {
      if (isTerminated) return;

      try {
        // 1. Record entry count limit
        cumulativeTracker.recordEntry();

        // 2. Validate entry metadata & extract path
        const { isDir, safePath } = validateZipEntry(entry, destinationDir);
        if (!safePath) {
          throw new Error(`Failed to resolve safe path for entry: ${entry.fileName}`);
        }

        // 3. Directory entry
        if (isDir) {
          fs.mkdirSync(safePath, { recursive: true });
          zipfile.readEntry();
          return;
        }

        // 4. Regular file entry
        const parentDir = path.dirname(safePath);
        fs.mkdirSync(parentDir, { recursive: true });

        // Open entry stream
        const readStream = await openEntryReadStream(zipfile, entry);

        // Tracker stream guards against Zip Bomb and ratio overflow
        const tracker = createZipByteTracker({
          compressedSize: entry.compressedSize,
          cumulativeTracker,
        });

        const writeStream = fs.createWriteStream(safePath);

        // Stream pipeline handles backpressure cleanly
        await pipeline(readStream, tracker, writeStream);

        extractedFiles.push(safePath);

        // Crucial: backpressure pull - read next entry ONLY after previous file finishes
        zipfile.readEntry();
      } catch (err) {
        cleanupAndReject(err instanceof Error ? err : new Error(String(err)));
      }
    });

    zipfile.on('end', () => {
      if (!isTerminated) {
        isTerminated = true;
        resolve({
          extractedFiles,
          totalBytes: cumulativeTracker.getTotalBytes(),
          entryCount: cumulativeTracker.getEntryCount(),
        });
      }
    });

    // Kick off lazy entry reading
    zipfile.readEntry();
  });
}

/**
 * Creates a ZIP archive by sequentially streaming source files into yazl.
 * Honors UTF-8 encoding for Arabic and international filenames.
 */
async function executeCreateZip(
  outputZipPath: string,
  entries: Array<{ sourceFilePath: string; metadataPath: string }>,
  signal?: AbortSignal
): Promise<{ outputZipPath: string; totalBytes: number; entryCount: number }> {
  const parentDir = path.dirname(outputZipPath);
  fs.mkdirSync(parentDir, { recursive: true });

  const zipfile = new yazl.ZipFile();
  const writeStream = fs.createWriteStream(outputZipPath);

  let totalBytes = 0;
  let entryCount = 0;

  for (const item of entries) {
    if (signal?.aborted) {
      zipfile.end();
      throw new Error('ZIP_OPERATION_ABORTED');
    }

    const normalizedMeta = item.metadataPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalizedMeta || normalizedMeta.includes('\0') || normalizedMeta.includes(':')) {
      throw new Error(`Invalid entry metadata path: ${item.metadataPath}`);
    }

    const stat = fs.statSync(item.sourceFilePath);
    if (!stat.isFile()) {
      throw new Error(`Source path is not a file: ${item.sourceFilePath}`);
    }

    totalBytes += stat.size;
    entryCount++;

    // yazl automatically encodes metadataPath in UTF-8 and sets generalPurposeBitFlag Bit 11
    zipfile.addFile(item.sourceFilePath, normalizedMeta);
  }

  zipfile.end();

  await pipeline(zipfile.outputStream, writeStream);

  return {
    outputZipPath,
    totalBytes,
    entryCount,
  };
}

async function handleIncomingMessage(msg: S05WorkerIncomingMessage): Promise<void> {
  if (!msg || typeof msg !== 'object' || !msg.type) {
    return;
  }

  if (msg.type === 'ping') {
    postToParent({
      type: 'pong',
      id: msg.id,
      pid: process.pid,
      versions: {
        node: process.versions.node,
        yauzl: '3.4.0',
        yazl: '3.3.1',
      },
    });
    return;
  }

  if (msg.type === 'simulate_crash') {
    // Deliberate exit for Fault Isolation verification
    process.exit(42);
  }

  if (msg.type === 'cancel') {
    const controller = activeAbortControllers.get(msg.id);
    if (controller) {
      controller.abort();
      activeAbortControllers.delete(msg.id);
      postToParent({
        type: 'cancelled',
        id: msg.id,
      });
    }
    return;
  }

  if (msg.type === 'extract_zip') {
    const controller = new AbortController();
    activeAbortControllers.set(msg.id, controller);

    try {
      const res = await executeExtractZip(msg.zipPath, msg.destinationDir, controller.signal);
      activeAbortControllers.delete(msg.id);
      postToParent({
        type: 'extract_result',
        id: msg.id,
        ok: true,
        zipPath: msg.zipPath,
        destinationDir: msg.destinationDir,
        extractedFiles: res.extractedFiles,
        totalBytes: res.totalBytes,
        entryCount: res.entryCount,
      });
    } catch (error) {
      activeAbortControllers.delete(msg.id);
      const errorMessage = error instanceof Error ? error.message : String(error);
      postToParent({
        type: 'extract_result',
        id: msg.id,
        ok: false,
        zipPath: msg.zipPath,
        destinationDir: msg.destinationDir,
        extractedFiles: [],
        totalBytes: 0,
        entryCount: 0,
        errorMessage,
      });
    }
    return;
  }

  if (msg.type === 'create_zip') {
    const controller = new AbortController();
    activeAbortControllers.set(msg.id, controller);

    try {
      const res = await executeCreateZip(msg.outputZipPath, msg.entries, controller.signal);
      activeAbortControllers.delete(msg.id);
      postToParent({
        type: 'create_result',
        id: msg.id,
        ok: true,
        outputZipPath: res.outputZipPath,
        totalBytes: res.totalBytes,
        entryCount: res.entryCount,
      });
    } catch (error) {
      activeAbortControllers.delete(msg.id);
      const errorMessage = error instanceof Error ? error.message : String(error);
      postToParent({
        type: 'create_result',
        id: msg.id,
        ok: false,
        outputZipPath: msg.outputZipPath,
        totalBytes: 0,
        entryCount: 0,
        errorMessage,
      });
    }
  }
}

// Attach listeners for both Electron utilityProcess and Node child_process
const electronProc = process as unknown as {
  parentPort?: { on: (event: string, listener: (ev: { data: S05WorkerIncomingMessage }) => void) => void };
};

if (electronProc.parentPort && typeof electronProc.parentPort.on === 'function') {
  electronProc.parentPort.on('message', (event: { data: S05WorkerIncomingMessage }) => {
    void handleIncomingMessage(event.data);
  });
} else {
  process.on('message', (msg: S05WorkerIncomingMessage) => {
    void handleIncomingMessage(msg);
  });
}

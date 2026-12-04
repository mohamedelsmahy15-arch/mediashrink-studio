import fs from 'node:fs';
import sharp from 'sharp';

export interface S03WorkerPingMessage {
  type: 'ping';
  id: string;
}

export interface S03WorkerOptimizeMessage {
  type: 'optimize';
  id: string;
  inputPath: string;
  outputPath: string;
  targetFormat: 'webp' | 'avif';
  quality?: number;
}

export interface S03WorkerCrashMessage {
  type: 'simulate_crash';
  id: string;
}

export type S03WorkerIncomingMessage =
  | S03WorkerPingMessage
  | S03WorkerOptimizeMessage
  | S03WorkerCrashMessage;

export interface S03WorkerPongResponse {
  type: 'pong';
  id: string;
  pid: number;
  versions: {
    sharp: string;
    vips: string;
  };
}

export interface S03WorkerOptimizeResponse {
  type: 'optimize_result';
  id: string;
  ok: boolean;
  inputPath: string;
  outputPath: string;
  inputFormat: string;
  outputFormat: 'webp' | 'avif';
  inputBytes: number;
  outputBytes: number;
  savedBytes: number;
  savingPercent: number;
  width: number;
  height: number;
  verified: boolean;
  errorMessage?: string;
}

export type S03WorkerOutgoingMessage =
  | S03WorkerPongResponse
  | S03WorkerOptimizeResponse;

function postToParent(message: S03WorkerOutgoingMessage): void {
  // Support Electron utilityProcess parentPort
  if (process.parentPort) {
    process.parentPort.postMessage(message);
    return;
  }
  // Fallback for Node child_process.fork
  if (typeof process.send === 'function') {
    process.send(message);
  }
}

async function handleOptimize(
  msg: S03WorkerOptimizeMessage
): Promise<S03WorkerOptimizeResponse> {
  try {
    if (!fs.existsSync(msg.inputPath)) {
      return {
        type: 'optimize_result',
        id: msg.id,
        ok: false,
        inputPath: msg.inputPath,
        outputPath: msg.outputPath,
        inputFormat: 'unknown',
        outputFormat: msg.targetFormat,
        inputBytes: 0,
        outputBytes: 0,
        savedBytes: 0,
        savingPercent: 0,
        width: 0,
        height: 0,
        verified: false,
        errorMessage: `Input file not found: ${msg.inputPath}`,
      };
    }

    const inputStat = fs.statSync(msg.inputPath);
    const inputBytes = inputStat.size;

    // Strict pixel limit safeguard against decompression bomb attacks
    const pipeline = sharp(msg.inputPath, {
      failOn: 'none',
      limitInputPixels: 268402689, // ~16384 x 16384
    });

    const meta = await pipeline.metadata();
    const inputFormat = meta.format ?? 'unknown';
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;

    if (msg.targetFormat === 'webp') {
      const q = msg.quality ?? 80;
      pipeline.webp({ quality: q, effort: 4 });
    } else if (msg.targetFormat === 'avif') {
      const q = msg.quality ?? 65;
      pipeline.avif({ quality: q, effort: 4 });
    }

    await pipeline.toFile(msg.outputPath);

    const outputStat = fs.statSync(msg.outputPath);
    const outputBytes = outputStat.size;
    const savedBytes = Math.max(0, inputBytes - outputBytes);
    const savingPercent =
      inputBytes > 0
        ? Math.round(((inputBytes - outputBytes) / inputBytes) * 1000) / 10
        : 0;

    // Reopen output file independently to verify decoding integrity
    const verifyMeta = await sharp(msg.outputPath).metadata();

    const formatMatches =
      msg.targetFormat === 'webp'
        ? verifyMeta.format === 'webp'
        : msg.targetFormat === 'avif'
          ? (verifyMeta.format as string) === 'avif' ||
            (verifyMeta.format === 'heif' &&
              verifyMeta.compression === 'av1')
          : verifyMeta.format === msg.targetFormat;

    const verified =
      Boolean(formatMatches) &&
      verifyMeta.width === width &&
      verifyMeta.height === height;

    return {
      type: 'optimize_result',
      id: msg.id,
      ok: true,
      inputPath: msg.inputPath,
      outputPath: msg.outputPath,
      inputFormat,
      outputFormat: msg.targetFormat,
      inputBytes,
      outputBytes,
      savedBytes,
      savingPercent,
      width,
      height,
      verified,
    };
  } catch (error) {
    return {
      type: 'optimize_result',
      id: msg.id,
      ok: false,
      inputPath: msg.inputPath,
      outputPath: msg.outputPath,
      inputFormat: 'unknown',
      outputFormat: msg.targetFormat,
      inputBytes: 0,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      width: 0,
      height: 0,
      verified: false,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}

async function handleIncomingMessage(rawMessage: unknown): Promise<void> {
  const msg = rawMessage as S03WorkerIncomingMessage | undefined;
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'ping': {
      postToParent({
        type: 'pong',
        id: msg.id,
        pid: process.pid,
        versions: {
          sharp: sharp.versions.sharp,
          vips: sharp.versions.vips,
        },
      });
      break;
    }
    case 'optimize': {
      const result = await handleOptimize(msg);
      postToParent(result);
      break;
    }
    case 'simulate_crash': {
      // Deliberate exit to test Main Process resilience when worker dies
      process.exit(42);
      break;
    }
    default:
      break;
  }
}

// Register listeners on parentPort (Electron) or process (Node)
if (process.parentPort) {
  process.parentPort.on('message', (event) => {
    void handleIncomingMessage(event.data);
  });
} else if (typeof process.on === 'function') {
  process.on('message', (data) => {
    void handleIncomingMessage(data);
  });
}

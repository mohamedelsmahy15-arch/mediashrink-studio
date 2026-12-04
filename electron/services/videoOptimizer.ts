/**
 * MediaShrink Studio — Isolated Video Optimizer Service
 * Hardware-accelerated, non-destructive video compression engine via child process.
 * Supports MP4, WebM, MOV, MKV with real progress reporting and mathematical honesty.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createTempFilePath, cleanupTempFile } from './storageManager.js';
import {
  markGpuEncoderUnusableInCache,
  probeEncoderCapabilities,
  sanitizeEncoderFailureReason,
  selectVideoEncoder,
  type KnownGpuEncoder,
  type SupportedVideoCodec,
  type VideoEncoderCapabilities,
} from './videoEncoderCapabilities.js';

export interface VideoOptimizeOptions {
  inputPath: string;
  targetFormat?: 'auto' | 'mp4' | 'webm';
  mode?: 'smart_auto' | 'balanced' | 'best_quality' | 'smallest_size' | 'custom_target';
  crf?: number;
  maxWidth?: number;
  maxHeight?: number;
  audioBitrateKbps?: number;
  cpuPreset?: 'medium' | 'slow';
  onProgress?: (progressPercent: number) => void;
  onTempFileCreated?: (tempPath: string) => void;
  signal?: AbortSignal;
}

export interface VideoOptimizeResult {
  ok: boolean;
  status: 'done' | 'skipped' | 'failed' | 'cancelled';
  cancelled?: boolean;
  inputPath: string;
  originalBytes: number;
  outputBytes: number;
  savedBytes: number;
  savingPercent: number;
  tempPath: string | null;
  durationSeconds?: number;
  codecUsed?: string;
  selectionReason?: string;
  fallbackExecuted?: boolean;
  fallbackReason?: string;
  errorMessage?: string;
}

export interface FfmpegInfo {
  available: boolean;
  executablePath: string | null;
  version: string | null;
  hardwareAcceleration: {
    nvenc: boolean;
    amf: boolean;
    qsv: boolean;
  };
}

let cachedFfmpegInfo: FfmpegInfo | null = null;

/**
 * Detects FFmpeg on the system, probing PATH and known Windows installation locations.
 */
export async function detectFfmpeg(): Promise<FfmpegInfo> {
  if (cachedFfmpegInfo) {
    return cachedFfmpegInfo;
  }

  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'bin', 'ffmpeg.exe') : '',
    path.join(path.dirname(process.execPath), 'resources', 'bin', 'ffmpeg.exe'),
    path.resolve(process.cwd(), 'build-resources', 'bin', 'ffmpeg.exe'),
    'ffmpeg',
    'ffmpeg.exe',
    path.join(
      os.homedir(),
      'AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg.Essentials_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.1-essentials_build/bin/ffmpeg.exe'
    ),
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      const versionOutput = await new Promise<string>((resolve, reject) => {
        const proc = spawn(candidate, ['-version'], { shell: false, windowsHide: true });
        let stdout = '';
        proc.stdout.on('data', (d) => {
          stdout += d.toString();
        });
        proc.on('close', (code) => {
          if (code === 0) resolve(stdout);
          else reject(new Error(`Exit code ${code}`));
        });
        proc.on('error', reject);
      });

      const versionMatch = versionOutput.match(/ffmpeg version ([^\s]+)/i);
      const version = versionMatch ? versionMatch[1] : 'unknown';

      // Check hardware acceleration flags in build configuration
      const hasNvenc = versionOutput.includes('--enable-nvenc') || versionOutput.includes('--enable-ffnvcodec');
      const hasAmf = versionOutput.includes('--enable-amf');
      const hasQsv = versionOutput.includes('--enable-libvpl') || versionOutput.includes('--enable-libmfx');

      cachedFfmpegInfo = {
        available: true,
        executablePath: candidate,
        version,
        hardwareAcceleration: {
          nvenc: hasNvenc,
          amf: hasAmf,
          qsv: hasQsv,
        },
      };

      return cachedFfmpegInfo;
    } catch {
      // Continue searching next candidate
    }
  }

  cachedFfmpegInfo = {
    available: false,
    executablePath: null,
    version: null,
    hardwareAcceleration: {
      nvenc: false,
      amf: false,
      qsv: false,
    },
  };

  return cachedFfmpegInfo;
}

/**
 * Extracts duration in seconds using ffprobe or ffmpeg info banner.
 */
async function probeVideoDuration(ffmpegBin: string, filePath: string): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegBin, ['-i', filePath], { shell: false, windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    proc.on('close', () => {
      const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (match) {
        const hours = parseFloat(match[1]);
        const minutes = parseFloat(match[2]);
        const seconds = parseFloat(match[3]);
        resolve(hours * 3600 + minutes * 60 + seconds);
      } else {
        resolve(0);
      }
    });
    proc.on('error', () => resolve(0));
  });
}

/**
 * Validates an optional video dimension (width or height) as a finite positive integer >= 2.
 */
export function validateVideoDimension(value: unknown, fieldName: string): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < 2 ||
    value > 16384
  ) {
    throw new Error(`${fieldName} must be a finite integer between 2 and 16384.`);
  }
  return value;
}

/**
 * Rounds a validated positive integer bound (>= 2) down to the nearest even integer
 * so codec-required even dimensions never exceed the user's requested maximum.
 */
function floorEvenBound(bound: number): number {
  return Math.floor(bound / 2) * 2;
}

/**
 * Builds a safe, aspect-preserving, no-upscale FFmpeg video filter string.
 * - When maxWidth/maxHeight are specified, odd bounds are floored to the nearest even
 *   integer so output dimensions NEVER exceed the requested maximum.
 * - When neither is specified (no resize), odd source dimensions are padded up to even
 *   via `pad=ceil(iw/2)*2:ceil(ih/2)*2` for H.264/yuv420p compatibility.
 */
export function buildVideoScaleFilter(maxWidth?: number, maxHeight?: number): string {
  const w = validateVideoDimension(maxWidth, 'maxWidth');
  const h = validateVideoDimension(maxHeight, 'maxHeight');

  if (w !== undefined && h !== undefined) {
    const evenW = floorEvenBound(w);
    const evenH = floorEvenBound(h);
    return `scale='min(iw,${evenW})':'min(ih,${evenH})':force_original_aspect_ratio=decrease:force_divisible_by=2`;
  }
  if (w !== undefined) {
    const evenW = floorEvenBound(w);
    return `scale='min(trunc(iw/2)*2,${evenW})':-2`;
  }
  if (h !== undefined) {
    const evenH = floorEvenBound(h);
    return `scale=-2:'min(trunc(ih/2)*2,${evenH})'`;
  }
  return 'pad=ceil(iw/2)*2:ceil(ih/2)*2';
}

export interface BuildFfmpegArgsParams {
  inputPath: string;
  outputPath: string;
  targetFormat: 'mp4' | 'webm';
  crf: number;
  maxWidth?: number;
  maxHeight?: number;
  audioBitrateKbps?: number;
  codecOverride?: SupportedVideoCodec;
  cpuPreset?: 'medium' | 'slow';
}

/**
 * Builds a strictly validated FFmpeg arguments array (for spawn with shell: false).
 */
export function buildFfmpegArgs(params: BuildFfmpegArgsParams): string[] {
  if (typeof params.inputPath !== 'string' || !params.inputPath.trim() || params.inputPath.includes('\0')) {
    throw new Error('inputPath must be a valid non-empty file path.');
  }
  if (typeof params.outputPath !== 'string' || !params.outputPath.trim() || params.outputPath.includes('\0')) {
    throw new Error('outputPath must be a valid non-empty file path.');
  }
  if (!Number.isFinite(params.crf) || !Number.isInteger(params.crf) || params.crf < 0 || params.crf > 63) {
    throw new Error('crf must be a finite integer between 0 and 63.');
  }

  const audioBitrate = params.audioBitrateKbps ?? 128;
  if (
    typeof audioBitrate !== 'number' ||
    !Number.isFinite(audioBitrate) ||
    !Number.isInteger(audioBitrate) ||
    audioBitrate < 32 ||
    audioBitrate > 512
  ) {
    throw new Error('audioBitrateKbps must be a finite integer between 32 and 512.');
  }

  const defaultCodec: SupportedVideoCodec = params.targetFormat === 'webm' ? 'libvpx-vp9' : 'libx264';
  const videoCodec: SupportedVideoCodec = params.codecOverride ?? defaultCodec;

  if (params.targetFormat === 'webm' && videoCodec !== 'libvpx-vp9') {
    throw new Error(`Unsupported codec '${videoCodec}' for WebM container.`);
  }
  if (params.targetFormat === 'mp4' && videoCodec === 'libvpx-vp9') {
    throw new Error(`Unsupported codec '${videoCodec}' for MP4 container.`);
  }

  const vfFilter = buildVideoScaleFilter(params.maxWidth, params.maxHeight);

  const args: string[] = [
    '-y',
    '-nostats',
    '-progress',
    'pipe:1',
    '-i',
    params.inputPath,
    '-c:v',
    videoCodec,
  ];

  if (videoCodec === 'libvpx-vp9') {
    args.push('-crf', String(params.crf), '-b:v', '0');
  } else if (videoCodec === 'h264_nvenc') {
    args.push('-cq', String(params.crf), '-preset', 'p4', '-pix_fmt', 'yuv420p');
  } else if (videoCodec === 'h264_qsv') {
    args.push('-global_quality', String(params.crf), '-preset', 'medium', '-pix_fmt', 'yuv420p');
  } else if (videoCodec === 'h264_amf') {
    args.push('-rc', 'cqp', '-qp_i', String(params.crf), '-qp_p', String(params.crf), '-pix_fmt', 'yuv420p');
  } else {
    args.push('-crf', String(params.crf), '-preset', params.cpuPreset ?? 'medium', '-pix_fmt', 'yuv420p');
  }

  args.push('-vf', vfFilter);

  if (params.targetFormat === 'webm') {
    args.push('-c:a', 'libopus', '-b:a', `${audioBitrate}k`);
  } else {
    args.push('-c:a', 'aac', '-b:a', `${audioBitrate}k`);
  }

  if (params.targetFormat === 'mp4') {
    args.push('-movflags', '+faststart');
  }

  args.push(params.outputPath);
  return args;
}

export interface VideoRunAttemptResult {
  ok: boolean;
  cancelled?: boolean;
  exitCode: number | null;
  stderr: string;
  errorMessage?: string;
}

export interface VideoOptimizerDeps {
  detectFfmpeg: () => Promise<FfmpegInfo>;
  probeCapabilities: (ffmpegPath: string | null) => Promise<VideoEncoderCapabilities>;
  probeDuration: (ffmpegBin: string, filePath: string) => Promise<number>;
  runEncode: (
    ffmpegBin: string,
    args: string[],
    durationSeconds: number,
    onProgress?: (percent: number) => void,
    signal?: AbortSignal
  ) => Promise<VideoRunAttemptResult>;
  createTempPath: (prefix: string, extension: string) => string;
  cleanupTemp: (filePath: string | null | undefined) => void;
  fileExists: (p: string) => boolean;
  fileSize: (p: string) => number;
  markGpuFailed: (encoder: KnownGpuEncoder, reason: string) => void;
}

/**
 * Line-buffered parser for FFmpeg `-progress pipe:1` key=value stdout output.
 * Emits monotonic percentages capped at 99% (100% is emitted ONLY after verified completion).
 */
export function createFfmpegProgressParser(
  durationSeconds: number,
  onProgress?: (percent: number) => void
): (chunk: string) => void {
  let buffer = '';
  let lastPercent = -1;

  return (chunk: string) => {
    if (!onProgress || durationSeconds <= 0) return;
    buffer += chunk;

    let newlineIdx = buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);

      let currentSec: number | null = null;
      if (line.startsWith('out_time_us=')) {
        const us = Number(line.slice('out_time_us='.length));
        if (Number.isFinite(us) && us >= 0) {
          currentSec = us / 1_000_000;
        }
      } else if (line.startsWith('out_time_ms=')) {
        // FFmpeg -progress reports out_time_ms in microseconds
        const us = Number(line.slice('out_time_ms='.length));
        if (Number.isFinite(us) && us >= 0) {
          currentSec = us / 1_000_000;
        }
      } else if (line.startsWith('out_time=')) {
        const match = line.slice('out_time='.length).match(/^(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (match) {
          currentSec =
            parseFloat(match[1]) * 3600 +
            parseFloat(match[2]) * 60 +
            parseFloat(match[3]);
        }
      }

      if (currentSec !== null) {
        const pct = Math.min(99, Math.max(0, Math.round((currentSec / durationSeconds) * 100)));
        if (pct > lastPercent) {
          lastPercent = pct;
          onProgress(pct);
        }
      }

      newlineIdx = buffer.indexOf('\n');
    }
  };
}

function runFfmpegEncodeProcess(
  ffmpegBin: string,
  args: string[],
  durationSeconds: number,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal
): Promise<VideoRunAttemptResult> {
  if (signal?.aborted) {
    return Promise.resolve({
      ok: false,
      cancelled: true,
      exitCode: null,
      stderr: '',
      errorMessage: 'Cancelled before process start.',
    });
  }

  return new Promise<VideoRunAttemptResult>((resolve) => {
    const proc = spawn(ffmpegBin, args, {
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stderr = '';
    let settled = false;
    let cancelRequested = false;
    let killEscalationTimer: NodeJS.Timeout | null = null;
    let treeKillTimer: NodeJS.Timeout | null = null;

    const parseStdoutProgress = createFfmpegProgressParser(durationSeconds, onProgress);

    const requestTermination = () => {
      if (cancelRequested || settled) return;
      cancelRequested = true;

      // 1. Ask FFmpeg to quit gracefully first
      try {
        if (proc.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
          proc.stdin.write('q\n');
          proc.stdin.end();
        }
      } catch {
        // Ignore stdin write error if process already closing
      }

      // 2. Escalate to SIGTERM if still running after 150ms
      killEscalationTimer = setTimeout(() => {
        if (settled) return;
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore
        }
      }, 150);

      // 3. On Windows, force-kill process tree if still alive after 600ms
      if (process.platform === 'win32' && proc.pid) {
        const pid = proc.pid;
        treeKillTimer = setTimeout(() => {
          if (settled) return;
          try {
            const killProc = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
              shell: false,
              windowsHide: true,
            });
            killProc.on('error', () => {});
          } catch {
            // ignore
          }
        }, 600);
      }
    };

    const cleanupListeners = () => {
      if (killEscalationTimer) clearTimeout(killEscalationTimer);
      if (treeKillTimer) clearTimeout(treeKillTimer);
      signal?.removeEventListener('abort', requestTermination);
    };

    signal?.addEventListener('abort', requestTermination, { once: true });

    // Drain stdout and stderr concurrently to prevent pipe buffer deadlocks
    proc.stdout?.on('data', (chunk) => {
      if (!cancelRequested && !signal?.aborted) {
        parseStdoutProgress(chunk.toString());
      }
    });

    proc.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 65536) {
        stderr = stderr.slice(-32768);
      }
    });

    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanupListeners();

      const wasCancelled = cancelRequested || Boolean(signal?.aborted);
      if (wasCancelled) {
        resolve({
          ok: false,
          cancelled: true,
          exitCode: code,
          stderr,
          errorMessage: 'FFmpeg process cancelled.',
        });
        return;
      }

      resolve({
        ok: code === 0,
        cancelled: false,
        exitCode: code,
        stderr,
        errorMessage:
          code === 0
            ? undefined
            : `FFmpeg exited with code ${code}: ${sanitizeEncoderFailureReason(stderr)}`,
      });
    });

    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanupListeners();

      const wasCancelled = cancelRequested || Boolean(signal?.aborted);
      resolve({
        ok: false,
        cancelled: wasCancelled,
        exitCode: null,
        stderr,
        errorMessage: wasCancelled ? 'FFmpeg process cancelled.' : err.message,
      });
    });
  });
}

const defaultOptimizerDeps: VideoOptimizerDeps = {
  detectFfmpeg,
  probeCapabilities: (ffmpegPath) => probeEncoderCapabilities(ffmpegPath),
  probeDuration: probeVideoDuration,
  runEncode: runFfmpegEncodeProcess,
  createTempPath: createTempFilePath,
  cleanupTemp: cleanupTempFile,
  fileExists: (p) => fs.existsSync(p),
  fileSize: (p) => fs.statSync(p).size,
  markGpuFailed: markGpuEncoderUnusableInCache,
};

/**
 * Returns full runtime-verified encoder capabilities (cached per session).
 */
export async function detectVideoCapabilities(): Promise<VideoEncoderCapabilities> {
  const ffmpegInfo = await detectFfmpeg();
  if (!ffmpegInfo.available || !ffmpegInfo.executablePath) {
    return probeEncoderCapabilities(null);
  }
  return probeEncoderCapabilities(ffmpegInfo.executablePath);
}

/**
 * Core testable video optimization pipeline with runtime GPU probing & guaranteed CPU fallback.
 */
export async function executeVideoOptimization(
  options: VideoOptimizeOptions,
  deps: VideoOptimizerDeps = defaultOptimizerDeps
): Promise<VideoOptimizeResult> {
  if (options.signal?.aborted) {
    return {
      ok: false,
      status: 'cancelled',
      cancelled: true,
      inputPath: String(options.inputPath ?? ''),
      originalBytes: 0,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      errorMessage: 'تم إلغاء العملية قبل البدء (Cancelled).',
    };
  }

  if (typeof options.inputPath !== 'string' || !options.inputPath.trim() || options.inputPath.includes('\0')) {
    return {
      ok: false,
      status: 'failed',
      inputPath: String(options.inputPath ?? ''),
      originalBytes: 0,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      errorMessage: 'مسار الفيديو المدخل غير صالح (Invalid inputPath).',
    };
  }

  const resolvedInput = path.resolve(options.inputPath);
  if (!fs.existsSync(resolvedInput)) {
    return {
      ok: false,
      status: 'failed',
      inputPath: options.inputPath,
      originalBytes: 0,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      errorMessage: `الملف المدخل غير موجود: ${resolvedInput}`,
    };
  }

  const stat = fs.statSync(resolvedInput);
  if (!stat.isFile()) {
    return {
      ok: false,
      status: 'failed',
      inputPath: options.inputPath,
      originalBytes: 0,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      errorMessage: `المسار المدخل ليس ملفاً: ${resolvedInput}`,
    };
  }
  const originalBytes = stat.size;

  const targetFormat = options.targetFormat === 'webm' ? 'webm' : 'mp4';

  // Strategy, CRF, Audio Bitrate & CPU Preset Selection
  let crf = options.crf;
  let effectiveAudioBitrate = options.audioBitrateKbps;
  let effectiveCpuPreset = options.cpuPreset;

  if (crf === undefined) {
    switch (options.mode) {
      case 'smallest_size':
        crf = 33;
        effectiveAudioBitrate = effectiveAudioBitrate ?? 96;
        effectiveCpuPreset = effectiveCpuPreset ?? 'slow';
        break;
      case 'best_quality':
        crf = 20;
        effectiveAudioBitrate = effectiveAudioBitrate ?? 160;
        effectiveCpuPreset = effectiveCpuPreset ?? 'medium';
        break;
      case 'smart_auto':
        crf = 28;
        effectiveAudioBitrate = effectiveAudioBitrate ?? 112;
        effectiveCpuPreset = effectiveCpuPreset ?? 'slow';
        break;
      case 'balanced':
      default:
        crf = 26;
        effectiveAudioBitrate = effectiveAudioBitrate ?? 128;
        effectiveCpuPreset = effectiveCpuPreset ?? 'medium';
        break;
    }
  }

  // Validate args before probing or spawning
  try {
    buildFfmpegArgs({
      inputPath: resolvedInput,
      outputPath: path.join(os.tmpdir(), `validate_only.${targetFormat}`),
      targetFormat,
      crf,
      maxWidth: options.maxWidth,
      maxHeight: options.maxHeight,
      audioBitrateKbps: effectiveAudioBitrate,
      cpuPreset: effectiveCpuPreset,
    });
  } catch (validationError) {
    return {
      ok: false,
      status: 'failed',
      inputPath: resolvedInput,
      originalBytes,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      errorMessage:
        validationError instanceof Error ? validationError.message : String(validationError),
    };
  }

  const ffmpegInfo = await deps.detectFfmpeg();
  if (!ffmpegInfo.available || !ffmpegInfo.executablePath) {
    return {
      ok: false,
      status: 'failed',
      inputPath: options.inputPath,
      originalBytes,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      errorMessage: 'محرك FFmpeg غير متوفر على النظام (FFmpeg not available on system)',
    };
  }

  const capabilities = await deps.probeCapabilities(ffmpegInfo.executablePath);
  if (options.signal?.aborted) {
    return {
      ok: false,
      status: 'cancelled',
      cancelled: true,
      inputPath: resolvedInput,
      originalBytes,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      errorMessage: 'تم إلغاء معالجة الفيديو (Cancelled).',
    };
  }

  const decision = selectVideoEncoder(targetFormat, capabilities);
  const durationSeconds = await deps.probeDuration(ffmpegInfo.executablePath, resolvedInput);
  if (options.signal?.aborted) {
    return {
      ok: false,
      status: 'cancelled',
      cancelled: true,
      inputPath: resolvedInput,
      originalBytes,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      durationSeconds,
      codecUsed: decision.selectedEncoder,
      selectionReason: decision.reason,
      errorMessage: 'تم إلغاء معالجة الفيديو (Cancelled).',
    };
  }

  // Attempt 1: Selected encoder (runtime-verified GPU or CPU)
  const firstTempPath = deps.createTempPath('ms_vid_', `.${targetFormat}`);
  options.onTempFileCreated?.(firstTempPath);
  const firstArgs = buildFfmpegArgs({
    inputPath: resolvedInput,
    outputPath: firstTempPath,
    targetFormat,
    crf,
    maxWidth: options.maxWidth,
    maxHeight: options.maxHeight,
    audioBitrateKbps: effectiveAudioBitrate,
    codecOverride: decision.selectedEncoder,
    cpuPreset: effectiveCpuPreset,
  });

  const firstAttempt = await deps.runEncode(
    ffmpegInfo.executablePath,
    firstArgs,
    durationSeconds,
    options.onProgress,
    options.signal
  );

  let finalTempPath = firstTempPath;
  let finalCodec: SupportedVideoCodec = decision.selectedEncoder;
  let fallbackExecuted = false;
  let fallbackReason: string | undefined;

  if (firstAttempt.cancelled || options.signal?.aborted) {
    deps.cleanupTemp(firstTempPath);
    return {
      ok: false,
      status: 'cancelled',
      cancelled: true,
      inputPath: resolvedInput,
      originalBytes,
      outputBytes: 0,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      durationSeconds,
      codecUsed: decision.selectedEncoder,
      selectionReason: decision.reason,
      fallbackExecuted: false,
      errorMessage: 'تم إلغاء معالجة الفيديو (Cancelled).',
    };
  }

  const firstValid =
    firstAttempt.ok && deps.fileExists(firstTempPath) && deps.fileSize(firstTempPath) > 0;

  if (!firstValid) {
    // Always clean up partial/failed temp output immediately
    deps.cleanupTemp(firstTempPath);
    const firstError =
      firstAttempt.errorMessage ||
      `FFmpeg process exited with code ${firstAttempt.exitCode}: ${sanitizeEncoderFailureReason(firstAttempt.stderr)}`;

    if (!decision.isGpu) {
      return {
        ok: false,
        status: 'failed',
        inputPath: resolvedInput,
        originalBytes,
        outputBytes: 0,
        savedBytes: 0,
        savingPercent: 0,
        tempPath: null,
        selectionReason: decision.reason,
        errorMessage: firstError,
      };
    }

    // Do NOT trigger CPU fallback if cancelled
    if (options.signal?.aborted) {
      return {
        ok: false,
        status: 'cancelled',
        cancelled: true,
        inputPath: resolvedInput,
        originalBytes,
        outputBytes: 0,
        savedBytes: 0,
        savingPercent: 0,
        tempPath: null,
        durationSeconds,
        codecUsed: decision.selectedEncoder,
        selectionReason: decision.reason,
        fallbackExecuted: false,
        errorMessage: 'تم إلغاء معالجة الفيديو (Cancelled).',
      };
    }

    // GPU encoder failed at runtime after passing probe: mark unusable and fall back to CPU
    deps.markGpuFailed(decision.selectedEncoder as KnownGpuEncoder, firstError);
    fallbackExecuted = true;
    fallbackReason = `GPU (${decision.selectedEncoder}) failed: ${firstError}`;

    const cpuTempPath = deps.createTempPath('ms_vid_cpu_', `.${targetFormat}`);
    const cpuArgs = buildFfmpegArgs({
      inputPath: resolvedInput,
      outputPath: cpuTempPath,
      targetFormat,
      crf,
      maxWidth: options.maxWidth,
      maxHeight: options.maxHeight,
      audioBitrateKbps: effectiveAudioBitrate,
      codecOverride: decision.fallbackEncoder,
      cpuPreset: effectiveCpuPreset,
    });

    const cpuAttempt = await deps.runEncode(
      ffmpegInfo.executablePath,
      cpuArgs,
      durationSeconds,
      options.onProgress,
      options.signal
    );

    if (cpuAttempt.cancelled || options.signal?.aborted) {
      deps.cleanupTemp(cpuTempPath);
      return {
        ok: false,
        status: 'cancelled',
        cancelled: true,
        inputPath: resolvedInput,
        originalBytes,
        outputBytes: 0,
        savedBytes: 0,
        savingPercent: 0,
        tempPath: null,
        durationSeconds,
        codecUsed: decision.fallbackEncoder,
        selectionReason: decision.reason,
        fallbackExecuted: true,
        fallbackReason,
        errorMessage: 'تم إلغاء معالجة الفيديو أثناء CPU Fallback (Cancelled).',
      };
    }

    const cpuValid =
      cpuAttempt.ok && deps.fileExists(cpuTempPath) && deps.fileSize(cpuTempPath) > 0;

    if (!cpuValid) {
      deps.cleanupTemp(cpuTempPath);
      const cpuError =
        cpuAttempt.errorMessage ||
        `CPU fallback (${decision.fallbackEncoder}) exited with code ${cpuAttempt.exitCode}: ${sanitizeEncoderFailureReason(cpuAttempt.stderr)}`;
      return {
        ok: false,
        status: 'failed',
        inputPath: resolvedInput,
        originalBytes,
        outputBytes: 0,
        savedBytes: 0,
        savingPercent: 0,
        tempPath: null,
        selectionReason: decision.reason,
        fallbackExecuted: true,
        fallbackReason,
        errorMessage: `${fallbackReason} | CPU fallback failed: ${cpuError}`,
      };
    }

    finalTempPath = cpuTempPath;
    finalCodec = decision.fallbackEncoder;
  }

  const outputBytes = deps.fileSize(finalTempPath);

  // Mathematical Honesty Check: If video didn't get smaller, skip!
  if (outputBytes >= originalBytes) {
    deps.cleanupTemp(finalTempPath);
    return {
      ok: true,
      status: 'skipped',
      inputPath: resolvedInput,
      originalBytes,
      outputBytes,
      savedBytes: 0,
      savingPercent: 0,
      tempPath: null,
      durationSeconds,
      codecUsed: finalCodec,
      selectionReason: decision.reason,
      fallbackExecuted,
      fallbackReason,
    };
  }

  const savedBytes = originalBytes - outputBytes;
  const savingPercent = Math.round((savedBytes / originalBytes) * 100);

  if (options.onProgress) {
    options.onProgress(100);
  }

  return {
    ok: true,
    status: 'done',
    inputPath: resolvedInput,
    originalBytes,
    outputBytes,
    savedBytes,
    savingPercent,
    tempPath: finalTempPath,
    durationSeconds,
    codecUsed: finalCodec,
    selectionReason: decision.reason,
    fallbackExecuted,
    fallbackReason,
  };
}

/**
 * Optimizes a video file using FFmpeg in an isolated subprocess.
 */
export async function optimizeVideo(
  options: VideoOptimizeOptions
): Promise<VideoOptimizeResult> {
  return executeVideoOptimization(options, defaultOptimizerDeps);
}

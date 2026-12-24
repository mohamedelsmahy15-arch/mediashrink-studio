/**
 * MediaShrink Studio — GPU Runtime Encoder Capabilities & Selection Policy
 * Stage: A-02.2 (GPU Runtime Detection & CPU Fallback)
 *
 * Principle:
 *   An encoder listed by FFmpeg or a GPU present in OS metadata does NOT prove
 *   FFmpeg can actually encode with it at runtime.
 *   Every candidate GPU encoder MUST pass a real synthetic encode + ffprobe check
 *   (or, when ffprobe.exe is missing, an equivalent FFmpeg stream re-read check)
 *   before it is eligible for selection. CPU encoding remains the guaranteed fallback.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export type KnownGpuEncoder =
  | 'h264_nvenc'
  | 'hevc_nvenc'
  | 'h264_qsv'
  | 'hevc_qsv'
  | 'h264_amf'
  | 'hevc_amf';

export type SupportedVideoCodec =
  | 'libx264'
  | 'libvpx-vp9'
  | KnownGpuEncoder;

export const CANDIDATE_GPU_ENCODERS: readonly KnownGpuEncoder[] = [
  'h264_nvenc',
  'hevc_nvenc',
  'h264_qsv',
  'hevc_qsv',
  'h264_amf',
  'hevc_amf',
] as const;

export interface EncoderSmokeTestResult {
  encoder: KnownGpuEncoder;
  listed: boolean;
  smokeTested: boolean;
  usable: boolean;
  exitCode: number | null;
  probeVerified: boolean;
  failureReason?: string;
}

export interface VideoEncoderCapabilities {
  ffmpegAvailable: boolean;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  cpuEncoders: {
    libx264: boolean;
    libvpxVp9: boolean;
  };
  listedEncoders: string[];
  gpuCandidates: Record<KnownGpuEncoder, EncoderSmokeTestResult>;
  usableGpuEncoders: KnownGpuEncoder[];
  detectionNote: string;
}

export interface EncoderSelectionDecision {
  selectedEncoder: SupportedVideoCodec;
  fallbackEncoder: 'libx264' | 'libvpx-vp9';
  isGpu: boolean;
  reason: string;
}

export interface SpawnResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface CapabilityProbeDeps {
  runCommand: (bin: string, args: string[], timeoutMs?: number) => Promise<SpawnResult>;
  fileExists: (p: string) => boolean;
  fileSize: (p: string) => number;
  removeFile: (p: string) => void;
  tempDir: () => string;
}

export function resolveFfprobePath(ffmpegPath: string): string {
  const lower = ffmpegPath.toLowerCase();
  if (lower.endsWith('ffmpeg.exe')) {
    const candidate = `${ffmpegPath.slice(0, -'ffmpeg.exe'.length)}ffprobe.exe`;
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  } else if (lower.endsWith('ffmpeg')) {
    const candidate = `${ffmpegPath.slice(0, -'ffmpeg'.length)}ffprobe`;
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
}

export async function defaultRunCommand(
  bin: string,
  args: string[],
  timeoutMs = 10000
): Promise<SpawnResult> {
  return new Promise<SpawnResult>((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';

    const proc = spawn(bin, args, {
      shell: false,
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          proc.kill();
        } catch {
          // ignore
        }
        resolve({
          exitCode: null,
          stdout,
          stderr,
          error: `Process timed out after ${timeoutMs}ms`,
        });
      }
    }, timeoutMs);

    proc.stdout?.on('data', (d) => {
      stdout += d.toString();
    });
    proc.stderr?.on('data', (d) => {
      stderr += d.toString();
    });

    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: null,
        stdout,
        stderr,
        error: err.message,
      });
    });

    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: code,
        stdout,
        stderr,
      });
    });
  });
}

const defaultDeps: CapabilityProbeDeps = {
  runCommand: defaultRunCommand,
  fileExists: (p) => fs.existsSync(p),
  fileSize: (p) => fs.statSync(p).size,
  removeFile: (p) => {
    try {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
      // ignore cleanup error
    }
  },
  tempDir: () => os.tmpdir(),
};

/**
 * Parses `ffmpeg -hide_banner -encoders` output to extract listed encoder names.
 */
export function parseFfmpegEncodersList(stdout: string): string[] {
  const encoders: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    // Format: " V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)"
    const match = line.match(/^\s*[VAS.][F.][S.][X.][B.][D.]\s+([^\s]+)/);
    if (match && match[1] !== '=') {
      encoders.push(match[1]);
    }
  }
  return encoders;
}

/**
 * Sanitizes FFmpeg/OS error messages so local user paths or internal details are not leaked.
 */
export function sanitizeEncoderFailureReason(raw: string): string {
  const trimmed = raw
    .replace(/[A-Za-z]:\\[^\s'"]+/g, '<path>')
    .replace(/\/[^\s'"]+\/[^\s'"]+/g, '<path>')
    .trim();
  if (!trimmed) {
    return 'Encoder initialization failed at runtime.';
  }
  return trimmed.split(/\r?\n/).slice(-3).join(' | ').slice(0, 220);
}

/**
 * True when ffprobe could not be launched at all (binary missing / not on PATH),
 * as opposed to ffprobe running and rejecting the file.
 * v1.0.1 fix: release builds shipped ffmpeg.exe without ffprobe.exe, which silently
 * disabled every GPU encoder on end-user PCs that have no FFmpeg installed.
 */
export function isSpawnNotFoundError(res: SpawnResult): boolean {
  if (res.exitCode !== null || !res.error) return false;
  return /ENOENT|not found|cannot find|is not recognized/i.test(res.error);
}

/**
 * Parses the stream banner FFmpeg prints for `ffmpeg -i <file> -map 0:v:0 -f null -` (full decode).
 * Used only as a fallback verifier when ffprobe is unavailable.
 */
export function parseFfmpegStreamBanner(stderr: string): {
  codecName: string;
  width: number;
  height: number;
  frames: number;
} | null {
  const videoLine = stderr.split(/\r?\n/).find((l) => /Stream #\d+:\d+.*Video:/.test(l));
  if (!videoLine) return null;
  const codecMatch = videoLine.match(/Video:\s*([A-Za-z0-9_]+)/);
  const dimMatch = videoLine.match(/\b(\d{2,5})x(\d{2,5})\b/);
  const frameMatches = [...stderr.matchAll(/frame=\s*(\d+)/g)];
  const frames = frameMatches.length > 0 ? Number(frameMatches[frameMatches.length - 1][1]) : 0;
  if (!codecMatch || !dimMatch) return null;
  return {
    codecName: codecMatch[1],
    width: Number(dimMatch[1]),
    height: Number(dimMatch[2]),
    frames,
  };
}

/**
 * Executes a real synthetic smoke test for a single GPU encoder and verifies
 * the output via ffprobe (valid stream, non-zero dimensions & duration).
 */
export async function smokeTestGpuEncoder(
  ffmpegPath: string,
  ffprobePath: string,
  encoder: KnownGpuEncoder,
  deps: CapabilityProbeDeps = defaultDeps
): Promise<EncoderSmokeTestResult> {
  const testOut = path.join(
    deps.tempDir(),
    `ms_gpu_probe_${encoder}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.mp4`
  );

  try {
    const encodeRes = await deps.runCommand(
      ffmpegPath,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=128x128:d=0.2:r=10',
        '-c:v',
        encoder,
        '-pix_fmt',
        'yuv420p',
        '-frames:v',
        '2',
        testOut,
      ],
      8000
    );

    if (encodeRes.error || encodeRes.exitCode !== 0) {
      return {
        encoder,
        listed: true,
        smokeTested: true,
        usable: false,
        exitCode: encodeRes.exitCode,
        probeVerified: false,
        failureReason: sanitizeEncoderFailureReason(encodeRes.error || encodeRes.stderr || `Exit ${encodeRes.exitCode}`),
      };
    }

    if (!deps.fileExists(testOut) || deps.fileSize(testOut) <= 0) {
      return {
        encoder,
        listed: true,
        smokeTested: true,
        usable: false,
        exitCode: encodeRes.exitCode,
        probeVerified: false,
        failureReason: 'Smoke test produced missing or empty output file.',
      };
    }

    const probeRes = await deps.runCommand(
      ffprobePath,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=codec_name,width,height,duration,nb_frames',
        '-of',
        'json',
        testOut,
      ],
      5000
    );

    if (isSpawnNotFoundError(probeRes)) {
      // ffprobe is not installed next to ffmpeg nor on PATH: verify the output with ffmpeg itself.
      const verifyRes = await deps.runCommand(
        ffmpegPath,
        ['-hide_banner', '-i', testOut, '-map', '0:v:0', '-f', 'null', '-'],
        5000
      );
      const info = verifyRes.exitCode === 0 ? parseFfmpegStreamBanner(verifyRes.stderr) : null;
      if (!info || info.width <= 0 || info.height <= 0 || info.frames <= 0) {
        return {
          encoder,
          listed: true,
          smokeTested: true,
          usable: false,
          exitCode: encodeRes.exitCode,
          probeVerified: false,
          failureReason: 'ffprobe unavailable and FFmpeg fallback verification failed.',
        };
      }
      return {
        encoder,
        listed: true,
        smokeTested: true,
        usable: true,
        exitCode: 0,
        probeVerified: true,
      };
    }

    if (probeRes.error || probeRes.exitCode !== 0) {
      return {
        encoder,
        listed: true,
        smokeTested: true,
        usable: false,
        exitCode: encodeRes.exitCode,
        probeVerified: false,
        failureReason: sanitizeEncoderFailureReason(probeRes.error || probeRes.stderr || 'ffprobe verification failed'),
      };
    }

    let parsed: any;
    try {
      parsed = JSON.parse(probeRes.stdout);
    } catch {
      return {
        encoder,
        listed: true,
        smokeTested: true,
        usable: false,
        exitCode: encodeRes.exitCode,
        probeVerified: false,
        failureReason: 'ffprobe returned invalid JSON output.',
      };
    }

    const stream = Array.isArray(parsed?.streams) ? parsed.streams[0] : null;
    const validDims = stream && Number(stream.width) > 0 && Number(stream.height) > 0;
    const validCodec = stream && typeof stream.codec_name === 'string' && stream.codec_name.length > 0;
    const validDurationOrFrames =
      stream && (Number(stream.duration) > 0 || Number(stream.nb_frames) > 0);

    if (!validDims || !validCodec || !validDurationOrFrames) {
      return {
        encoder,
        listed: true,
        smokeTested: true,
        usable: false,
        exitCode: encodeRes.exitCode,
        probeVerified: false,
        failureReason: 'ffprobe output lacked valid video dimensions, codec, or frames.',
      };
    }

    return {
      encoder,
      listed: true,
      smokeTested: true,
      usable: true,
      exitCode: 0,
      probeVerified: true,
    };
  } finally {
    deps.removeFile(testOut);
  }
}

let cachedCapabilities: VideoEncoderCapabilities | null = null;

export function resetEncoderCapabilityCache(): void {
  cachedCapabilities = null;
}

export function markGpuEncoderUnusableInCache(encoder: KnownGpuEncoder, reason: string): void {
  if (!cachedCapabilities) return;
  const entry = cachedCapabilities.gpuCandidates[encoder];
  if (entry) {
    entry.usable = false;
    entry.failureReason = sanitizeEncoderFailureReason(reason);
  }
  cachedCapabilities.usableGpuEncoders = cachedCapabilities.usableGpuEncoders.filter(
    (e) => e !== encoder
  );
}

/**
 * Probes FFmpeg encoders at runtime and smoke-tests any listed GPU encoder
 * before marking it usable. Never relies on build flags or OS GPU names alone.
 */
export async function probeEncoderCapabilities(
  ffmpegPath: string | null,
  deps: CapabilityProbeDeps = defaultDeps,
  options: { useCache?: boolean } = {}
): Promise<VideoEncoderCapabilities> {
  const useCache = options.useCache ?? true;
  if (useCache && cachedCapabilities) {
    return cachedCapabilities;
  }

  const emptyCandidates = {} as Record<KnownGpuEncoder, EncoderSmokeTestResult>;
  for (const enc of CANDIDATE_GPU_ENCODERS) {
    emptyCandidates[enc] = {
      encoder: enc,
      listed: false,
      smokeTested: false,
      usable: false,
      exitCode: null,
      probeVerified: false,
    };
  }

  if (!ffmpegPath) {
    const unavailable: VideoEncoderCapabilities = {
      ffmpegAvailable: false,
      ffmpegPath: null,
      ffprobePath: null,
      cpuEncoders: { libx264: false, libvpxVp9: false },
      listedEncoders: [],
      gpuCandidates: emptyCandidates,
      usableGpuEncoders: [],
      detectionNote: 'FFmpeg executable not available.',
    };
    if (useCache) cachedCapabilities = unavailable;
    return unavailable;
  }

  const encListRes = await deps.runCommand(ffmpegPath, ['-hide_banner', '-encoders'], 6000);
  if (encListRes.error || encListRes.exitCode !== 0) {
    const failedList: VideoEncoderCapabilities = {
      ffmpegAvailable: false,
      ffmpegPath,
      ffprobePath: null,
      cpuEncoders: { libx264: false, libvpxVp9: false },
      listedEncoders: [],
      gpuCandidates: emptyCandidates,
      usableGpuEncoders: [],
      detectionNote: sanitizeEncoderFailureReason(
        encListRes.error || encListRes.stderr || 'Failed to query FFmpeg encoders.'
      ),
    };
    if (useCache) cachedCapabilities = failedList;
    return failedList;
  }

  const listedEncoders = parseFfmpegEncodersList(encListRes.stdout);
  const listedSet = new Set(listedEncoders);
  const ffprobePath = resolveFfprobePath(ffmpegPath);
  const usableGpuEncoders: KnownGpuEncoder[] = [];

  for (const enc of CANDIDATE_GPU_ENCODERS) {
    if (!listedSet.has(enc)) {
      emptyCandidates[enc] = {
        encoder: enc,
        listed: false,
        smokeTested: false,
        usable: false,
        exitCode: null,
        probeVerified: false,
        failureReason: 'Not listed by installed FFmpeg build.',
      };
      continue;
    }

    const smoke = await smokeTestGpuEncoder(ffmpegPath, ffprobePath, enc, deps);
    emptyCandidates[enc] = smoke;
    if (smoke.usable) {
      usableGpuEncoders.push(enc);
    }
  }

  const result: VideoEncoderCapabilities = {
    ffmpegAvailable: true,
    ffmpegPath,
    ffprobePath,
    cpuEncoders: {
      libx264: listedSet.has('libx264'),
      libvpxVp9: listedSet.has('libvpx-vp9'),
    },
    listedEncoders,
    gpuCandidates: emptyCandidates,
    usableGpuEncoders,
    detectionNote:
      usableGpuEncoders.length > 0
        ? `Runtime-verified GPU encoders: ${usableGpuEncoders.join(', ')}`
        : 'No usable GPU encoders passed runtime smoke test; CPU fallback active.',
  };

  if (useCache) cachedCapabilities = result;
  return result;
}

/**
 * Deterministic encoder selection policy:
 * - CPU is always the guaranteed fallback (`libx264` for MP4, `libvpx-vp9` for WebM).
 * - GPU encoders are eligible ONLY if `smokeTested && usable` AND compatible with container/codec.
 * - Never switches container or codec family silently (e.g. MP4 H.264 only considers H.264 GPU encoders).
 */
export function selectVideoEncoder(
  targetFormat: 'mp4' | 'webm',
  capabilities: VideoEncoderCapabilities
): EncoderSelectionDecision {
  const fallbackEncoder: 'libx264' | 'libvpx-vp9' =
    targetFormat === 'webm' ? 'libvpx-vp9' : 'libx264';

  if (targetFormat === 'webm') {
    return {
      selectedEncoder: 'libvpx-vp9',
      fallbackEncoder: 'libvpx-vp9',
      isGpu: false,
      reason: 'WebM container uses CPU libvpx-vp9 encoder.',
    };
  }

  const h264GpuCandidates: KnownGpuEncoder[] = ['h264_nvenc', 'h264_qsv', 'h264_amf'];
  for (const candidate of h264GpuCandidates) {
    const info = capabilities.gpuCandidates[candidate];
    if (info && info.listed && info.smokeTested && info.usable && info.probeVerified) {
      return {
        selectedEncoder: candidate,
        fallbackEncoder,
        isGpu: true,
        reason: `Selected runtime-verified GPU encoder ${candidate}.`,
      };
    }
  }

  return {
    selectedEncoder: fallbackEncoder,
    fallbackEncoder,
    isGpu: false,
    reason: 'No runtime-verified H.264 GPU encoder available; using CPU libx264.',
  };
}

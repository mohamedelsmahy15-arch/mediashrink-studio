/**
 * MediaShrink Studio — A-02.2 GPU Runtime Detection & CPU Fallback Test Suite
 *
 * Covers:
 * - Unit tests for capability probing, smoke-test validation, encoder selection policy,
 *   runtime GPU failure -> temp cleanup -> CPU fallback, and dual failure reporting.
 * - Real FFmpeg + ffprobe runtime tests for MP4 (H.264), WebM (VP9), live Windows GPU
 *   capability probing, and real FFmpeg CPU fallback execution.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  buildFfmpegArgs,
  detectFfmpeg,
  detectVideoCapabilities,
  executeVideoOptimization,
  optimizeVideo,
  type VideoOptimizerDeps,
} from '../electron/services/videoOptimizer.js';
import {
  parseFfmpegEncodersList,
  probeEncoderCapabilities,
  resetEncoderCapabilityCache,
  resolveFfprobePath,
  selectVideoEncoder,
  type CapabilityProbeDeps,
  type KnownGpuEncoder,
} from '../electron/services/videoEncoderCapabilities.js';
import { cleanupTempFile, createTempFilePath } from '../electron/services/storageManager.js';

function makeTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    `ms-a022-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function generateTestVideo(ffmpegBin: string, outFile: string, w = 640, h = 360): void {
  const res = spawnSync(
    ffmpegBin,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `testsrc2=size=${w}x${h}:rate=15:duration=1`,
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-c:v',
      'libx264',
      '-crf',
      '8',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      outFile,
    ],
    { encoding: 'utf8', windowsHide: true }
  );
  if (res.status !== 0) {
    throw new Error(`Failed to generate test video: ${res.stderr}`);
  }
}

function probeStream(ffprobeBin: string, filePath: string): { codec_name: string; width: number; height: number } {
  const res = spawnSync(
    ffprobeBin,
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height',
      '-of',
      'json',
      filePath,
    ],
    { encoding: 'utf8', windowsHide: true }
  );
  assert.equal(res.status, 0, `ffprobe failed: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout);
  return parsed.streams[0];
}

// ============================================================================
// 1. Unit Tests: Encoder Discovery, Smoke Testing & Selection Policy
// ============================================================================

test('A-02.2 Unit: Handles FFmpeg unavailable cleanly without assuming GPU support', async () => {
  resetEncoderCapabilityCache();
  const caps = await probeEncoderCapabilities(null, undefined, { useCache: false });
  assert.equal(caps.ffmpegAvailable, false);
  assert.deepEqual(caps.usableGpuEncoders, []);
  const decision = selectVideoEncoder('mp4', caps);
  assert.equal(decision.selectedEncoder, 'libx264');
  assert.equal(decision.isGpu, false);
});

test('A-02.2 Unit: Handles FFmpeg without any GPU encoders listed and selects CPU', async () => {
  const mockDeps: CapabilityProbeDeps = {
    runCommand: async (_bin, args) => {
      if (args.includes('-encoders')) {
        return {
          exitCode: 0,
          stdout: ' V....D libx264 H.264\n V....D libvpx-vp9 VP9\n',
          stderr: '',
        };
      }
      throw new Error('Smoke test should not run when no GPU encoders are listed');
    },
    fileExists: () => false,
    fileSize: () => 0,
    removeFile: () => {},
    tempDir: () => os.tmpdir(),
  };

  const caps = await probeEncoderCapabilities('ffmpeg', mockDeps, { useCache: false });
  assert.equal(caps.ffmpegAvailable, true);
  assert.equal(caps.cpuEncoders.libx264, true);
  assert.equal(caps.cpuEncoders.libvpxVp9, true);
  assert.equal(caps.gpuCandidates.h264_nvenc.listed, false);
  assert.equal(caps.gpuCandidates.h264_nvenc.smokeTested, false);
  assert.deepEqual(caps.usableGpuEncoders, []);

  const decision = selectVideoEncoder('mp4', caps);
  assert.equal(decision.selectedEncoder, 'libx264');
  assert.equal(decision.isGpu, false);
});

test('A-02.2 Unit: Rejects listed GPU encoder when smoke test or ffprobe fails, falling back to CPU', async () => {
  const cleaned: string[] = [];
  const mockDeps: CapabilityProbeDeps = {
    runCommand: async (_bin, args) => {
      if (args.includes('-encoders')) {
        return {
          exitCode: 0,
          stdout: ' V....D libx264 H.264\n V....D h264_nvenc NVIDIA\n V....D h264_amf AMD\n',
          stderr: '',
        };
      }
      if (args.includes('h264_nvenc')) {
        return { exitCode: 1, stdout: '', stderr: 'Cannot load nvcuda.dll' };
      }
      if (args.includes('h264_amf')) {
        // Pretend FFmpeg exited 0 but ffprobe finds invalid stream
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      if (args.includes('-select_streams')) {
        return { exitCode: 0, stdout: JSON.stringify({ streams: [] }), stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'fail' };
    },
    fileExists: () => true,
    fileSize: () => 512,
    removeFile: (p) => cleaned.push(p),
    tempDir: () => os.tmpdir(),
  };

  const caps = await probeEncoderCapabilities('ffmpeg', mockDeps, { useCache: false });
  assert.equal(caps.gpuCandidates.h264_nvenc.listed, true);
  assert.equal(caps.gpuCandidates.h264_nvenc.smokeTested, true);
  assert.equal(caps.gpuCandidates.h264_nvenc.usable, false);
  assert.equal(caps.gpuCandidates.h264_amf.usable, false);
  assert.deepEqual(caps.usableGpuEncoders, []);
  assert.equal(cleaned.length, 2, 'Smoke test temp files must be cleaned up');

  const decision = selectVideoEncoder('mp4', caps);
  assert.equal(decision.selectedEncoder, 'libx264');
  assert.equal(decision.isGpu, false);
});

test('A-02.2 Unit: Accepts GPU encoder only after passing smoke test & ffprobe, respecting container format', async () => {
  const mockDeps: CapabilityProbeDeps = {
    runCommand: async (_bin, args) => {
      if (args.includes('-encoders')) {
        return {
          exitCode: 0,
          stdout: ' V....D libx264 H.264\n V....D libvpx-vp9 VP9\n V....D h264_nvenc NVIDIA\n V....D hevc_nvenc NVIDIA HEVC\n',
          stderr: '',
        };
      }
      if (args.includes('-select_streams')) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ streams: [{ codec_name: 'h264', width: 128, height: 128, duration: '0.2' }] }),
          stderr: '',
        };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    },
    fileExists: () => true,
    fileSize: () => 2048,
    removeFile: () => {},
    tempDir: () => os.tmpdir(),
  };

  const caps = await probeEncoderCapabilities('ffmpeg', mockDeps, { useCache: false });
  assert.equal(caps.gpuCandidates.h264_nvenc.usable, true);
  assert.equal(caps.gpuCandidates.h264_nvenc.probeVerified, true);

  // MP4 selects verified h264_nvenc (never hevc_nvenc)
  const mp4Decision = selectVideoEncoder('mp4', caps);
  assert.equal(mp4Decision.selectedEncoder, 'h264_nvenc');
  assert.equal(mp4Decision.isGpu, true);

  // WebM always selects libvpx-vp9 (never h264_nvenc)
  const webmDecision = selectVideoEncoder('webm', caps);
  assert.equal(webmDecision.selectedEncoder, 'libvpx-vp9');
  assert.equal(webmDecision.isGpu, false);

  // Untested encoder (smokeTested: false) must NEVER be selected
  caps.gpuCandidates.h264_nvenc.smokeTested = false;
  const tamperedDecision = selectVideoEncoder('mp4', caps);
  assert.equal(tamperedDecision.selectedEncoder, 'libx264');
  assert.equal(tamperedDecision.isGpu, false);
});

test('A-02.2 Unit: Rejects incompatible codec/container combinations in buildFfmpegArgs', () => {
  assert.throws(() =>
    buildFfmpegArgs({
      inputPath: 'C:\\in.mp4',
      outputPath: 'C:\\out.webm',
      targetFormat: 'webm',
      crf: 26,
      codecOverride: 'h264_nvenc',
    })
  );
  assert.throws(() =>
    buildFfmpegArgs({
      inputPath: 'C:\\in.mp4',
      outputPath: 'C:\\out.mp4',
      targetFormat: 'mp4',
      crf: 26,
      codecOverride: 'libvpx-vp9',
    })
  );
});

// ============================================================================
// 2. Unit Tests: Runtime GPU Failure -> Temp Cleanup -> CPU Fallback
// ============================================================================

test('A-02.2 Unit: Runtime GPU failure cleans up partial temp file and succeeds via CPU fallback', async () => {
  const dir = makeTempDir('fallback-unit');
  const inputFile = path.join(dir, 'source.mp4');
  fs.writeFileSync(inputFile, Buffer.alloc(10_000, 1));

  const cleanedFiles: string[] = [];
  const markedFailed: KnownGpuEncoder[] = [];
  const runCalls: string[][] = [];
  const tempFiles = new Map<string, number>();

  try {
    const deps: VideoOptimizerDeps = {
      detectFfmpeg: async () => ({
        available: true,
        executablePath: 'ffmpeg.exe',
        version: '9.0.1',
        hardwareAcceleration: { nvenc: true, amf: false, qsv: false },
      }),
      probeCapabilities: async () => ({
        ffmpegAvailable: true,
        ffmpegPath: 'ffmpeg.exe',
        ffprobePath: 'ffprobe.exe',
        cpuEncoders: { libx264: true, libvpxVp9: true },
        listedEncoders: ['libx264', 'h264_nvenc'],
        gpuCandidates: {
          h264_nvenc: { encoder: 'h264_nvenc', listed: true, smokeTested: true, usable: true, exitCode: 0, probeVerified: true },
          hevc_nvenc: { encoder: 'hevc_nvenc', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
          h264_qsv: { encoder: 'h264_qsv', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
          hevc_qsv: { encoder: 'hevc_qsv', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
          h264_amf: { encoder: 'h264_amf', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
          hevc_amf: { encoder: 'hevc_amf', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
        },
        usableGpuEncoders: ['h264_nvenc'],
        detectionNote: 'h264_nvenc verified',
      }),
      probeDuration: async () => 1.0,
      runEncode: async (_bin, args) => {
        runCalls.push(args);
        const outPath = args[args.length - 1];
        if (args.includes('h264_nvenc')) {
          // Simulate partial corrupt file written before GPU failure
          tempFiles.set(outPath, 256);
          return { ok: false, exitCode: -1, stderr: 'NVENC runtime device lost' };
        }
        // CPU fallback succeeds with smaller output
        tempFiles.set(outPath, 4_000);
        return { ok: true, exitCode: 0, stderr: '' };
      },
      createTempPath: (prefix, ext) => path.join(dir, `${prefix}${runCalls.length}${ext}`),
      cleanupTemp: (p) => {
        if (p) {
          cleanedFiles.push(p);
          tempFiles.delete(p);
        }
      },
      fileExists: (p) => tempFiles.has(p),
      fileSize: (p) => tempFiles.get(p) ?? 0,
      markGpuFailed: (enc) => markedFailed.push(enc),
    };

    const result = await executeVideoOptimization({ inputPath: inputFile, targetFormat: 'mp4' }, deps);
    assert.equal(result.ok, true);
    assert.equal(result.status, 'done');
    assert.equal(result.codecUsed, 'libx264');
    assert.equal(result.fallbackExecuted, true);
    assert.ok(result.fallbackReason?.includes('h264_nvenc'));
    assert.equal(markedFailed.includes('h264_nvenc'), true);
    assert.equal(cleanedFiles.length, 1, 'Partial GPU temp file must be cleaned up');
    assert.equal(runCalls.length, 2, 'Must run GPU attempt then CPU fallback');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('A-02.2 Unit: Reports both GPU error and CPU fallback error when both fail, cleaning all temp files', async () => {
  const dir = makeTempDir('dual-fail');
  const inputFile = path.join(dir, 'source.mp4');
  fs.writeFileSync(inputFile, Buffer.alloc(10_000, 1));
  const cleaned: string[] = [];

  try {
    const deps: VideoOptimizerDeps = {
      detectFfmpeg: async () => ({
        available: true,
        executablePath: 'ffmpeg.exe',
        version: '9.0.1',
        hardwareAcceleration: { nvenc: true, amf: false, qsv: false },
      }),
      probeCapabilities: async () => ({
        ffmpegAvailable: true,
        ffmpegPath: 'ffmpeg.exe',
        ffprobePath: 'ffprobe.exe',
        cpuEncoders: { libx264: true, libvpxVp9: true },
        listedEncoders: ['libx264', 'h264_nvenc'],
        gpuCandidates: {
          h264_nvenc: { encoder: 'h264_nvenc', listed: true, smokeTested: true, usable: true, exitCode: 0, probeVerified: true },
          hevc_nvenc: { encoder: 'hevc_nvenc', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
          h264_qsv: { encoder: 'h264_qsv', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
          hevc_qsv: { encoder: 'hevc_qsv', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
          h264_amf: { encoder: 'h264_amf', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
          hevc_amf: { encoder: 'hevc_amf', listed: false, smokeTested: false, usable: false, exitCode: null, probeVerified: false },
        },
        usableGpuEncoders: ['h264_nvenc'],
        detectionNote: 'h264_nvenc verified',
      }),
      probeDuration: async () => 1.0,
      runEncode: async (_bin, args) => {
        if (args.includes('h264_nvenc')) {
          return { ok: false, exitCode: 1, stderr: 'GPU_INIT_FAIL' };
        }
        return { ok: false, exitCode: 2, stderr: 'CPU_CORRUPT_INPUT_FAIL' };
      },
      createTempPath: (prefix, ext) => path.join(dir, `${prefix}${Math.random().toString(36).slice(2, 6)}${ext}`),
      cleanupTemp: (p) => { if (p) cleaned.push(p); },
      fileExists: () => false,
      fileSize: () => 0,
      markGpuFailed: () => {},
    };

    const result = await executeVideoOptimization({ inputPath: inputFile, targetFormat: 'mp4' }, deps);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'failed');
    assert.equal(result.tempPath, null);
    assert.equal(result.fallbackExecuted, true);
    assert.ok(result.errorMessage?.includes('GPU_INIT_FAIL'));
    assert.ok(result.errorMessage?.includes('CPU_CORRUPT_INPUT_FAIL'));
    assert.equal(cleaned.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. Real FFmpeg & ffprobe Runtime Verification
// ============================================================================

test('A-02.2 Runtime: Real Windows GPU capability probe, MP4/WebM CPU encoding, and real FFmpeg CPU fallback', async (t) => {
  const ffmpegInfo = await detectFfmpeg();
  if (!ffmpegInfo.available || !ffmpegInfo.executablePath) {
    t.skip('FFmpeg binary not available on system');
    return;
  }

  resetEncoderCapabilityCache();
  const caps = await detectVideoCapabilities();
  assert.equal(caps.ffmpegAvailable, true);
  assert.equal(caps.cpuEncoders.libx264, true);
  assert.equal(caps.cpuEncoders.libvpxVp9, true);

  // Verify every listed GPU candidate was actually smoke-tested
  for (const [name, info] of Object.entries(caps.gpuCandidates)) {
    if (info.listed) {
      assert.equal(info.smokeTested, true, `Listed encoder ${name} must be smoke-tested`);
    }
  }

  const ffmpegBin = ffmpegInfo.executablePath;
  const ffprobeBin = resolveFfprobePath(ffmpegBin);
  const workDir = makeTempDir('runtime');
  const srcFile = path.join(workDir, 'src.mp4');
  const artifacts: string[] = [];

  try {
    generateTestVideo(ffmpegBin, srcFile, 640, 360);

    // 1. Real MP4 optimizeVideo (uses verified GPU if usable, otherwise CPU libx264)
    const mp4Res = await optimizeVideo({
      inputPath: srcFile,
      targetFormat: 'mp4',
      mode: 'smallest_size',
    });
    assert.equal(mp4Res.ok, true, `MP4 optimize failed: ${mp4Res.errorMessage}`);
    assert.equal(mp4Res.status, 'done');
    assert.ok(mp4Res.tempPath);
    artifacts.push(mp4Res.tempPath);
    const mp4Probe = probeStream(ffprobeBin, mp4Res.tempPath);
    assert.equal(mp4Probe.codec_name, 'h264');
    assert.equal(mp4Probe.width, 640);
    assert.equal(mp4Probe.height, 360);

    // 2. Real WebM optimizeVideo (CPU libvpx-vp9)
    const webmRes = await optimizeVideo({
      inputPath: srcFile,
      targetFormat: 'webm',
      mode: 'smallest_size',
    });
    assert.equal(webmRes.ok, true, `WebM optimize failed: ${webmRes.errorMessage}`);
    assert.equal(webmRes.status, 'done');
    assert.ok(webmRes.tempPath);
    artifacts.push(webmRes.tempPath);
    const webmProbe = probeStream(ffprobeBin, webmRes.tempPath);
    assert.equal(webmProbe.codec_name, 'vp9');
    assert.equal(webmProbe.width, 640);
    assert.equal(webmProbe.height, 360);

    // 3. Simulated GPU runtime failure -> real FFmpeg CPU (libx264) fallback execution!
    let attempt = 0;
    const fallbackRes = await executeVideoOptimization(
      { inputPath: srcFile, targetFormat: 'mp4', mode: 'smallest_size' },
      {
        detectFfmpeg,
        probeCapabilities: async () => ({
          ...caps,
          gpuCandidates: {
            ...caps.gpuCandidates,
            h264_nvenc: {
              encoder: 'h264_nvenc',
              listed: true,
              smokeTested: true,
              usable: true,
              exitCode: 0,
              probeVerified: true,
            },
          },
          usableGpuEncoders: ['h264_nvenc'],
        }),
        probeDuration: async () => 1.0,
        runEncode: async (bin, args) => {
          attempt++;
          if (attempt === 1 && args.includes('h264_nvenc')) {
            return { ok: false, exitCode: -1, stderr: 'Simulated NVENC runtime failure' };
          }
          const proc = spawnSync(bin, args, { encoding: 'utf8', windowsHide: true });
          return { ok: proc.status === 0, exitCode: proc.status, stderr: proc.stderr ?? '' };
        },
        createTempPath: createTempFilePath,
        cleanupTemp: cleanupTempFile,
        fileExists: (p) => fs.existsSync(p),
        fileSize: (p) => fs.statSync(p).size,
        markGpuFailed: () => {},
      }
    );

    assert.equal(fallbackRes.ok, true, `CPU fallback failed: ${fallbackRes.errorMessage}`);
    assert.equal(fallbackRes.status, 'done');
    assert.equal(fallbackRes.codecUsed, 'libx264');
    assert.equal(fallbackRes.fallbackExecuted, true);
    assert.ok(fallbackRes.tempPath);
    artifacts.push(fallbackRes.tempPath);
    const fallbackProbe = probeStream(ffprobeBin, fallbackRes.tempPath);
    assert.equal(fallbackProbe.codec_name, 'h264');
    assert.equal(fallbackProbe.width, 640);
    assert.equal(fallbackProbe.height, 360);
  } finally {
    for (const p of artifacts) {
      cleanupTempFile(p);
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('A-02.2 Unit: parseFfmpegEncodersList extracts encoder identifiers accurately', () => {
  const sample = `
 Encoders:
 V..... = Video
 ------
 V....D libx264              libx264 H.264 / AVC
 V....D h264_nvenc           NVIDIA NVENC H.264 encoder
 V..... h264_qsv             H.264 / AVC (Intel Quick Sync)
`;
  const parsed = parseFfmpegEncodersList(sample);
  assert.deepEqual(parsed, ['libx264', 'h264_nvenc', 'h264_qsv']);
});

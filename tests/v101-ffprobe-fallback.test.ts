/**
 * v1.0.1 — GPU detection must keep working when ffprobe.exe is missing
 * (release builds bundled ffmpeg.exe only, so end users without FFmpeg
 * installed silently lost GPU acceleration).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import {
  probeEncoderCapabilities,
  parseFfmpegStreamBanner,
  isSpawnNotFoundError,
  type CapabilityProbeDeps,
} from '../electron/services/videoEncoderCapabilities';

const REAL_BANNER = [
  "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'probe.mp4':",
  '  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 128x128 [SAR 1:1 DAR 1:1], 30 kb/s, 10 fps (default)',
  '  Stream #0:0(und): Video: wrapped_avframe, yuv420p(progressive), 128x128 [SAR 1:1 DAR 1:1], q=2-31 (default)',
  'frame=    0 fps=0.0 q=-0.0 size=       0kB time=00:00:00.10\rframe=    2 fps=0.0 q=-0.0 Lsize=N/A time=00:00:00.10',
].join('\n');

function makeDeps(opts: { ffprobeMissing: boolean; fallbackStderr: string; fallbackExit?: number }): CapabilityProbeDeps {
  return {
    runCommand: async (bin, args) => {
      if (args.includes('-encoders')) {
        return { exitCode: 0, stdout: ' V....D libx264 H.264\n V....D h264_nvenc NVIDIA\n', stderr: '' };
      }
      if (args.includes('-select_streams')) {
        if (opts.ffprobeMissing) {
          return { exitCode: null, stdout: '', stderr: '', error: 'spawn ffprobe.exe ENOENT' };
        }
        return { exitCode: 0, stdout: JSON.stringify({ streams: [] }), stderr: '' };
      }
      if (args.includes('null')) {
        return { exitCode: opts.fallbackExit ?? 0, stdout: '', stderr: opts.fallbackStderr };
      }
      return { exitCode: 0, stdout: '', stderr: '' }; // synthetic GPU encode succeeds
    },
    fileExists: () => true,
    fileSize: () => 2048,
    removeFile: () => {},
    tempDir: () => os.tmpdir(),
  };
}

test('v1.0.1: parses FFmpeg stream banner (codec, size, last frame count)', () => {
  const info = parseFfmpegStreamBanner(REAL_BANNER);
  assert.deepEqual(info, { codecName: 'h264', width: 128, height: 128, frames: 2 });
  assert.equal(parseFfmpegStreamBanner('Error opening input file'), null);
});

test('v1.0.1: only a missing ffprobe binary triggers the fallback', () => {
  assert.equal(isSpawnNotFoundError({ exitCode: null, stdout: '', stderr: '', error: 'spawn ffprobe.exe ENOENT' }), true);
  assert.equal(isSpawnNotFoundError({ exitCode: 1, stdout: '', stderr: 'Invalid data' }), false);
  assert.equal(isSpawnNotFoundError({ exitCode: null, stdout: '', stderr: '', error: 'Process timed out after 5000ms' }), false);
});

test('v1.0.1: GPU encoder stays usable when ffprobe is missing but FFmpeg re-read verifies the output', async () => {
  const caps = await probeEncoderCapabilities('ffmpeg.exe', makeDeps({ ffprobeMissing: true, fallbackStderr: REAL_BANNER }), { useCache: false });
  assert.equal(caps.gpuCandidates.h264_nvenc.usable, true);
  assert.equal(caps.gpuCandidates.h264_nvenc.probeVerified, true);
  assert.deepEqual(caps.usableGpuEncoders, ['h264_nvenc']);
});

test('v1.0.1: GPU encoder is rejected when ffprobe is missing and the FFmpeg re-read fails', async () => {
  const caps = await probeEncoderCapabilities('ffmpeg.exe', makeDeps({ ffprobeMissing: true, fallbackStderr: 'Invalid data found', fallbackExit: 1 }), { useCache: false });
  assert.equal(caps.gpuCandidates.h264_nvenc.usable, false);
  assert.deepEqual(caps.usableGpuEncoders, []);
});

test('v1.0.1: an ffprobe that runs and rejects the stream still rejects the encoder (no fallback)', async () => {
  const caps = await probeEncoderCapabilities('ffmpeg.exe', makeDeps({ ffprobeMissing: false, fallbackStderr: REAL_BANNER }), { useCache: false });
  assert.equal(caps.gpuCandidates.h264_nvenc.usable, false);
});

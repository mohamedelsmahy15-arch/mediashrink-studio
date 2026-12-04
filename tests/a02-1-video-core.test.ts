/**
 * MediaShrink Studio — A-02.1 Video Engine Core Fixes & Real FFmpeg/ffprobe Suite
 *
 * Tests:
 * 1. Scale filter builder for all resize modes, even-dimension enforcement, no-upscaling, and invalid inputs.
 * 2. FFmpeg arguments array construction and injection/validation guards.
 * 3. Real FFmpeg execution + ffprobe verification across 1080p, 720p, odd dimensions,
 *    both-bounds resize, width-only resize, height-only resize, no-upscale, invalid dimensions,
 *    and corrupt input files.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  buildFfmpegArgs,
  buildVideoScaleFilter,
  detectFfmpeg,
  optimizeVideo,
  validateVideoDimension,
} from '../electron/services/videoOptimizer.js';
import { cleanupTempFile } from '../electron/services/storageManager.js';

function makeTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    `ms-a021-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveFfprobeBin(ffmpegPath: string): string {
  if (ffmpegPath.toLowerCase().endsWith('ffmpeg.exe')) {
    const candidate = ffmpegPath.slice(0, -'ffmpeg.exe'.length) + 'ffprobe.exe';
    if (fs.existsSync(candidate)) return candidate;
  }
  return process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
}

function generateTestVideo(
  ffmpegBin: string,
  outFile: string,
  width: number,
  height: number,
  durationSec = 1
): void {
  // High-detail synthetic video at CRF 8 so re-encoding at CRF 30 shrinks file size reliably
  const res = spawnSync(
    ffmpegBin,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `testsrc2=size=${width}x${height}:rate=15:duration=${durationSec}`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${durationSec}`,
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
    throw new Error(`Failed to generate test video ${width}x${height}: ${res.stderr}`);
  }
}

function generateOddDimensionVideo(
  ffmpegBin: string,
  outFile: string,
  width: number,
  height: number
): void {
  // Use testsrc2 + crop so we get a true odd-dimension high-detail source (testsrc2 itself rounds to even)
  const res = spawnSync(
    ffmpegBin,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `testsrc2=size=${width + 1}x${height + 1}:rate=15:duration=1`,
      '-vf',
      `format=yuv444p,crop=${width}:${height}:0:0`,
      '-c:v',
      'libx264',
      '-crf',
      '8',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv444p',
      outFile,
    ],
    { encoding: 'utf8', windowsHide: true }
  );
  if (res.status !== 0) {
    throw new Error(`Failed to generate odd-dimension video ${width}x${height}: ${res.stderr}`);
  }
}

function probeVideoStream(
  ffprobeBin: string,
  filePath: string
): { width: number; height: number; codec_name: string; pix_fmt: string } {
  const res = spawnSync(
    ffprobeBin,
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,codec_name,pix_fmt',
      '-of',
      'json',
      filePath,
    ],
    { encoding: 'utf8', windowsHide: true }
  );
  if (res.status !== 0) {
    throw new Error(`ffprobe failed (${res.status}): ${res.stderr}`);
  }
  const parsed = JSON.parse(res.stdout);
  assert.ok(Array.isArray(parsed.streams) && parsed.streams.length > 0, 'ffprobe must find video stream');
  return parsed.streams[0];
}

// ============================================================================
// 1. Unit Tests: Scale Filter & Argument Validation
// ============================================================================

test('A-02.1 Unit: buildVideoScaleFilter generates valid FFmpeg syntax without min(-2,ih) or quote typos', () => {
  const both = buildVideoScaleFilter(1280, 720);
  assert.equal(
    both,
    "scale='min(iw,1280)':'min(ih,720)':force_original_aspect_ratio=decrease:force_divisible_by=2"
  );
  assert.equal(both.includes("min'("), false);
  assert.equal(both.includes('-2'), false);
  assert.equal(both.includes('pad=ceil'), false);

  const bothOdd = buildVideoScaleFilter(641, 361);
  assert.equal(
    bothOdd,
    "scale='min(iw,640)':'min(ih,360)':force_original_aspect_ratio=decrease:force_divisible_by=2"
  );

  const widthOnly = buildVideoScaleFilter(1280, undefined);
  assert.equal(widthOnly, "scale='min(trunc(iw/2)*2,1280)':-2");
  assert.equal(widthOnly.includes('min(-2'), false);

  const widthOnlyOdd = buildVideoScaleFilter(641, undefined);
  assert.equal(widthOnlyOdd, "scale='min(trunc(iw/2)*2,640)':-2");

  const heightOnly = buildVideoScaleFilter(undefined, 720);
  assert.equal(heightOnly, "scale=-2:'min(trunc(ih/2)*2,720)'");
  assert.equal(heightOnly.includes('min(-2'), false);

  const heightOnlyOdd = buildVideoScaleFilter(undefined, 361);
  assert.equal(heightOnlyOdd, "scale=-2:'min(trunc(ih/2)*2,360)'");

  const noResize = buildVideoScaleFilter(undefined, undefined);
  assert.equal(noResize, 'pad=ceil(iw/2)*2:ceil(ih/2)*2');
});

test('A-02.1 Unit: validateVideoDimension rejects zero, negative, NaN, Infinity, floats, and injected strings', () => {
  for (const bad of [0, -1, -2, 1, NaN, Infinity, -Infinity, 720.5, '1280; calc.exe', '']) {
    assert.throws(
      () => validateVideoDimension(bad, 'maxWidth'),
      /finite integer/,
      `Must reject invalid dimension: ${String(bad)}`
    );
  }
  assert.equal(validateVideoDimension(undefined, 'maxWidth'), undefined);
  assert.equal(validateVideoDimension(1920, 'maxWidth'), 1920);
});

test('A-02.1 Unit: buildFfmpegArgs returns safe arguments array and rejects invalid CRF, bitrate, or null bytes', () => {
  const args = buildFfmpegArgs({
    inputPath: 'C:\\Videos\\sample & test.mp4',
    outputPath: 'C:\\Temp\\out.mp4',
    targetFormat: 'mp4',
    crf: 26,
    maxWidth: 1280,
    maxHeight: 720,
    audioBitrateKbps: 128,
  });

  assert.equal(Array.isArray(args), true);
  assert.ok(args.includes('-pix_fmt'));
  assert.ok(args.includes('yuv420p'));
  assert.ok(args.includes('-vf'));
  assert.equal(args[args.length - 1], 'C:\\Temp\\out.mp4');

  assert.throws(() =>
    buildFfmpegArgs({
      inputPath: 'C:\\Videos\\bad\0.mp4',
      outputPath: 'C:\\Temp\\out.mp4',
      targetFormat: 'mp4',
      crf: 26,
    })
  );

  assert.throws(() =>
    buildFfmpegArgs({
      inputPath: 'C:\\Videos\\ok.mp4',
      outputPath: 'C:\\Temp\\out.mp4',
      targetFormat: 'mp4',
      crf: -5,
    })
  );
});

// ============================================================================
// 2. Real FFmpeg & ffprobe Runtime Tests
// ============================================================================

test('A-02.1 Runtime: Real FFmpeg + ffprobe verification across resolutions, resize modes, odd dimensions, and error paths', async (t) => {
  const ffmpegInfo = await detectFfmpeg();
  if (!ffmpegInfo.available || !ffmpegInfo.executablePath) {
    t.skip('FFmpeg binary not available on system');
    return;
  }

  const ffmpegBin = ffmpegInfo.executablePath;
  const ffprobeBin = resolveFfprobeBin(ffmpegBin);
  const workDir = makeTempDir('runtime');

  const src1080 = path.join(workDir, 'src_1080p.mp4');
  const src720 = path.join(workDir, 'src_720p.mp4');
  const src640 = path.join(workDir, 'src_360p.mp4');
  const srcOdd = path.join(workDir, 'src_odd_641x361.mp4');
  const srcOdd2 = path.join(workDir, 'src_odd_853x481.mp4');
  const srcPortrait = path.join(workDir, 'src_portrait_1080x1920.mp4');
  const corruptFile = path.join(workDir, 'corrupt_video.mp4');

  const tempArtifacts: string[] = [];

  try {
    generateTestVideo(ffmpegBin, src1080, 1920, 1080);
    generateTestVideo(ffmpegBin, src720, 1280, 720);
    generateTestVideo(ffmpegBin, src640, 640, 360);
    generateTestVideo(ffmpegBin, srcPortrait, 1080, 1920);
    generateOddDimensionVideo(ffmpegBin, srcOdd, 641, 361);
    const srcOddProbe = probeVideoStream(ffprobeBin, srcOdd);
    assert.equal(srcOddProbe.width, 641);
    assert.equal(srcOddProbe.height, 361);
    generateOddDimensionVideo(ffmpegBin, srcOdd2, 853, 481);
    const srcOdd2Probe = probeVideoStream(ffprobeBin, srcOdd2);
    assert.equal(srcOdd2Probe.width, 853);
    assert.equal(srcOdd2Probe.height, 481);
    fs.writeFileSync(corruptFile, 'NOT_A_VALID_MP4_CONTAINER_BYTES_0000');

    // 1. 1920x1080 MP4 H.264 preserve original dimensions
    const res1080 = await optimizeVideo({
      inputPath: src1080,
      targetFormat: 'mp4',
      mode: 'smallest_size',
    });
    assert.equal(res1080.ok, true, `1080p failed: ${res1080.errorMessage}`);
    assert.equal(res1080.status, 'done');
    assert.ok(res1080.tempPath);
    tempArtifacts.push(res1080.tempPath);
    const probe1080 = probeVideoStream(ffprobeBin, res1080.tempPath);
    assert.equal(probe1080.codec_name, 'h264');
    assert.equal(probe1080.width, 1920);
    assert.equal(probe1080.height, 1080);

    // 2. 1280x720 MP4 H.264 preserve original dimensions
    const res720 = await optimizeVideo({
      inputPath: src720,
      targetFormat: 'mp4',
      mode: 'smallest_size',
    });
    assert.equal(res720.ok, true, `720p failed: ${res720.errorMessage}`);
    assert.equal(res720.status, 'done');
    assert.ok(res720.tempPath);
    tempArtifacts.push(res720.tempPath);
    const probe720 = probeVideoStream(ffprobeBin, res720.tempPath);
    assert.equal(probe720.codec_name, 'h264');
    assert.equal(probe720.width, 1280);
    assert.equal(probe720.height, 720);

    // 3. Odd dimensions (641x361) padded cleanly to even (642x362) for H.264
    const resOdd = await optimizeVideo({
      inputPath: srcOdd,
      targetFormat: 'mp4',
      mode: 'smallest_size',
    });
    assert.equal(resOdd.ok, true, `Odd dimension failed: ${resOdd.errorMessage}`);
    assert.equal(resOdd.status, 'done');
    assert.ok(resOdd.tempPath);
    tempArtifacts.push(resOdd.tempPath);
    const probeOdd = probeVideoStream(ffprobeBin, resOdd.tempPath);
    assert.equal(probeOdd.width % 2, 0);
    assert.equal(probeOdd.height % 2, 0);
    assert.equal(probeOdd.width, 642);
    assert.equal(probeOdd.height, 362);

    // 4. Resize with both maxWidth & maxHeight (1920x1080 -> max 800x800 => 800x450)
    const resBoth = await optimizeVideo({
      inputPath: src1080,
      targetFormat: 'mp4',
      mode: 'smallest_size',
      maxWidth: 800,
      maxHeight: 800,
    });
    assert.equal(resBoth.ok, true, `Resize both failed: ${resBoth.errorMessage}`);
    assert.equal(resBoth.status, 'done');
    assert.ok(resBoth.tempPath);
    tempArtifacts.push(resBoth.tempPath);
    const probeBoth = probeVideoStream(ffprobeBin, resBoth.tempPath);
    assert.equal(probeBoth.width, 800);
    assert.equal(probeBoth.height, 450);

    // 5. Resize with maxWidth only (1920x1080 -> maxWidth 640 => 640x360)
    const resWidthOnly = await optimizeVideo({
      inputPath: src1080,
      targetFormat: 'mp4',
      mode: 'smallest_size',
      maxWidth: 640,
    });
    assert.equal(resWidthOnly.ok, true, `Resize width-only failed: ${resWidthOnly.errorMessage}`);
    assert.equal(resWidthOnly.status, 'done');
    assert.ok(resWidthOnly.tempPath);
    tempArtifacts.push(resWidthOnly.tempPath);
    const probeWidthOnly = probeVideoStream(ffprobeBin, resWidthOnly.tempPath);
    assert.equal(probeWidthOnly.width, 640);
    assert.equal(probeWidthOnly.height, 360);

    // 6. Resize with maxHeight only (1920x1080 -> maxHeight 480 => 854x480)
    const resHeightOnly = await optimizeVideo({
      inputPath: src1080,
      targetFormat: 'mp4',
      mode: 'smallest_size',
      maxHeight: 480,
    });
    assert.equal(resHeightOnly.ok, true, `Resize height-only failed: ${resHeightOnly.errorMessage}`);
    assert.equal(resHeightOnly.status, 'done');
    assert.ok(resHeightOnly.tempPath);
    tempArtifacts.push(resHeightOnly.tempPath);
    const probeHeightOnly = probeVideoStream(ffprobeBin, resHeightOnly.tempPath);
    assert.equal(probeHeightOnly.width, 854);
    assert.equal(probeHeightOnly.height, 480);

    // 7. No upscaling: 640x360 with maxWidth 1920, maxHeight 1080 stays 640x360
    const resNoUpscale = await optimizeVideo({
      inputPath: src640,
      targetFormat: 'mp4',
      mode: 'smallest_size',
      maxWidth: 1920,
      maxHeight: 1080,
    });
    assert.equal(resNoUpscale.ok, true, `No-upscale failed: ${resNoUpscale.errorMessage}`);
    assert.equal(resNoUpscale.status, 'done');
    assert.ok(resNoUpscale.tempPath);
    tempArtifacts.push(resNoUpscale.tempPath);
    const probeNoUpscale = probeVideoStream(ffprobeBin, resNoUpscale.tempPath);
    assert.equal(probeNoUpscale.width, 640);
    assert.equal(probeNoUpscale.height, 360);

    // 8. Invalid dimensions rejected cleanly before FFmpeg
    const resInvalidDim = await optimizeVideo({
      inputPath: src640,
      targetFormat: 'mp4',
      maxWidth: -2,
    });
    assert.equal(resInvalidDim.ok, false);
    assert.equal(resInvalidDim.status, 'failed');
    assert.equal(resInvalidDim.tempPath, null);

    // 9. Corrupt / unsupported video file rejected cleanly
    const resCorrupt = await optimizeVideo({
      inputPath: corruptFile,
      targetFormat: 'mp4',
    });
    assert.equal(resCorrupt.ok, false);
    assert.equal(resCorrupt.status, 'failed');
    assert.equal(resCorrupt.tempPath, null);

    // 10. A-02.1.1 Regression: Odd target bounds MUST NOT be exceeded by padding (1920x1080 -> max 641x361 => <= 641x361)
    const resOddBoth = await optimizeVideo({
      inputPath: src1080,
      targetFormat: 'mp4',
      mode: 'smallest_size',
      maxWidth: 641,
      maxHeight: 361,
    });
    assert.equal(resOddBoth.ok, true, `Odd both bounds failed: ${resOddBoth.errorMessage}`);
    assert.ok(resOddBoth.tempPath);
    tempArtifacts.push(resOddBoth.tempPath);
    const probeOddBoth = probeVideoStream(ffprobeBin, resOddBoth.tempPath);
    assert.ok(probeOddBoth.width <= 641, `Width ${probeOddBoth.width} exceeded maxWidth 641`);
    assert.ok(probeOddBoth.height <= 361, `Height ${probeOddBoth.height} exceeded maxHeight 361`);
    assert.equal(probeOddBoth.width % 2, 0);
    assert.equal(probeOddBoth.height % 2, 0);
    assert.equal(probeOddBoth.width, 640);
    assert.equal(probeOddBoth.height, 360);

    // 11. A-02.1.1: 1920x1080 with odd maxWidth=641 only => <= 641
    const resOddW = await optimizeVideo({
      inputPath: src1080,
      targetFormat: 'mp4',
      mode: 'smallest_size',
      maxWidth: 641,
    });
    assert.equal(resOddW.ok, true);
    assert.ok(resOddW.tempPath);
    tempArtifacts.push(resOddW.tempPath);
    const probeOddW = probeVideoStream(ffprobeBin, resOddW.tempPath);
    assert.ok(probeOddW.width <= 641);
    assert.equal(probeOddW.width, 640);
    assert.equal(probeOddW.height, 360);

    // 12. A-02.1.1: 1920x1080 with odd maxHeight=361 only => <= 361
    const resOddH = await optimizeVideo({
      inputPath: src1080,
      targetFormat: 'mp4',
      mode: 'smallest_size',
      maxHeight: 361,
    });
    assert.equal(resOddH.ok, true);
    assert.ok(resOddH.tempPath);
    tempArtifacts.push(resOddH.tempPath);
    const probeOddH = probeVideoStream(ffprobeBin, resOddH.tempPath);
    assert.ok(probeOddH.height <= 361);
    assert.equal(probeOddH.width, 640);
    assert.equal(probeOddH.height, 360);

    // 13. A-02.1.1: Odd source 853x481 without resize => even 854x482; with maxWidth=641 => 640x360
    const resOdd2NoResize = await optimizeVideo({
      inputPath: srcOdd2,
      targetFormat: 'mp4',
      mode: 'smallest_size',
    });
    assert.equal(resOdd2NoResize.ok, true);
    assert.ok(resOdd2NoResize.tempPath);
    tempArtifacts.push(resOdd2NoResize.tempPath);
    const probeOdd2NoResize = probeVideoStream(ffprobeBin, resOdd2NoResize.tempPath);
    assert.equal(probeOdd2NoResize.width, 854);
    assert.equal(probeOdd2NoResize.height, 482);

    // 14. A-02.1.1: Portrait source 1080x1920 with maxWidth=641 & maxHeight=641 => 360x640 (<= 641, even)
    const resPortrait = await optimizeVideo({
      inputPath: srcPortrait,
      targetFormat: 'mp4',
      mode: 'smallest_size',
      maxWidth: 641,
      maxHeight: 641,
    });
    assert.equal(resPortrait.ok, true, `Portrait failed: ${resPortrait.errorMessage}`);
    assert.ok(resPortrait.tempPath);
    tempArtifacts.push(resPortrait.tempPath);
    const probePortrait = probeVideoStream(ffprobeBin, resPortrait.tempPath);
    assert.ok(probePortrait.width <= 641);
    assert.ok(probePortrait.height <= 641);
    assert.equal(probePortrait.width % 2, 0);
    assert.equal(probePortrait.height % 2, 0);
    assert.equal(probePortrait.width, 360);
    assert.equal(probePortrait.height, 640);
  } finally {
    for (const p of tempArtifacts) {
      cleanupTempFile(p);
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

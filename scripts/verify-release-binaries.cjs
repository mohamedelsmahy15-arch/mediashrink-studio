#!/usr/bin/env node
/**
 * MediaShrink Studio — release gate (v1.0.1).
 * Refuses to package a Windows release unless every runtime binary and legal
 * notice the app needs on a CLEAN PC (no FFmpeg installed) is present.
 * Run: node scripts/verify-release-binaries.cjs
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const MIN_EXE_BYTES = 1024 * 1024; // a real static ffmpeg/ffprobe build is tens of MB

const required = [
  { file: 'build-resources/bin/ffmpeg.exe', minBytes: MIN_EXE_BYTES, why: 'video compression engine' },
  { file: 'build-resources/bin/ffprobe.exe', minBytes: MIN_EXE_BYTES, why: 'GPU encoder verification + media inspection (must come from the SAME FFmpeg build as ffmpeg.exe)' },
  { file: 'build-resources/licenses/THIRD-PARTY-NOTICES.md', minBytes: 500, why: 'license notices shipped to users' },
  { file: 'build-resources/licenses/GPL-3.0.txt', minBytes: 20000, why: 'FFmpeg GPL text (required when distributing ffmpeg.exe)' },
  { file: 'build-resources/licenses/LGPL-3.0.txt', minBytes: 5000, why: 'libvips LGPL text' },
  { file: 'LICENSE', minBytes: 500, why: 'MediaShrink Studio license' },
];

let failed = 0;
for (const item of required) {
  const abs = path.join(root, item.file);
  let size = -1;
  try { size = fs.statSync(abs).size; } catch { /* missing */ }
  if (size < item.minBytes) {
    failed++;
    console.error(`✖ MISSING/INVALID  ${item.file}  (${item.why})`);
  } else {
    console.log(`✔ ${item.file}  ${size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : (size / 1024).toFixed(1) + ' KB'}`);
  }
}

// Same-build check: ffmpeg.exe and ffprobe.exe must carry the same version banner string.
try {
  const readTag = (f) => {
    const buf = fs.readFileSync(path.join(root, f));
    const m = buf.toString('latin1').match(/\d+\.\d+(?:\.\d+)?-[A-Za-z0-9_.-]*build[-A-Za-z0-9_.]*/);
    return m ? m[0] : null;
  };
  const a = readTag('build-resources/bin/ffmpeg.exe');
  const b = readTag('build-resources/bin/ffprobe.exe');
  if (a && b && a !== b) {
    failed++;
    console.error(`✖ ffmpeg.exe (${a}) and ffprobe.exe (${b}) come from different builds`);
  } else if (a && b) {
    console.log(`✔ FFmpeg build matches: ${a}`);
  }
} catch { /* already reported as missing above */ }

if (failed > 0) {
  console.error(`\nRelease blocked: ${failed} problem(s). Copy ffmpeg.exe + ffprobe.exe from the same\nFFmpeg build into build-resources/bin/ (see RELEASE_CHECKLIST.md).`);
  process.exit(1);
}
console.log('\nRelease gate passed.');

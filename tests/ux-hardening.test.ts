import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import { copy } from '../prototype/i18n/translations.js';
import {
  getOptimizerInputStatus,
  pickText,
  splitOptimizerFiles,
} from '../prototype/utils/optimizerState.js';
import { buildCspHeader, buildProdMetaCspHeader } from '../electron/ipc/security.js';
import type { SampleBatchSummary, SampleFileItem, ZipTreeNode } from '../prototype/types.js';

const ROOT_DIR = process.cwd();
const ARABIC_RE = /[\u0600-\u06FF]/;

function loadSampleData(): {
  SAMPLE_FILES: SampleFileItem[];
  SAMPLE_ZIP_TREE: ZipTreeNode[];
  SAMPLE_BATCHES: SampleBatchSummary[];
} {
  const result = esbuild.buildSync({
    entryPoints: [path.join(ROOT_DIR, 'prototype/data/sampleData.ts')],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    alias: { '@': ROOT_DIR },
    loader: { '.jpg': 'dataurl' },
  });
  const mod = { exports: {} as Record<string, unknown> };
  const fn = new Function('exports', 'module', result.outputFiles[0].text);
  fn(mod.exports, mod);
  return mod.exports as {
    SAMPLE_FILES: SampleFileItem[];
    SAMPLE_ZIP_TREE: ZipTreeNode[];
    SAMPLE_BATCHES: SampleBatchSummary[];
  };
}

const { SAMPLE_FILES, SAMPLE_ZIP_TREE, SAMPLE_BATCHES } = loadSampleData();

test('UX-01: RTL filename isolation uses <bdi dir="ltr"> and text-start across all 4 screens', () => {
  const screenPaths = [
    'prototype/screens/ImageOptimizerScreen.tsx',
    'prototype/screens/ZipProcessorScreen.tsx',
    'prototype/screens/ResultsComparisonScreen.tsx',
    'prototype/screens/DownloadCenterScreen.tsx',
  ];

  for (const relPath of screenPaths) {
    const src = fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
    assert.match(src, /<bdi dir="ltr">/, `${relPath} must wrap LTR filenames/values with <bdi dir="ltr">`);
    assert.match(src, /text-start/, `${relPath} must use logical text-start alignment`);
  }

  // Ensure ImageOptimizerScreen table columns match th alignment without dir="ltr" on <td>
  const optimizerSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype/screens/ImageOptimizerScreen.tsx'),
    'utf8'
  );
  assert.doesNotMatch(optimizerSrc, /<td[^>]*dir="ltr"/);
});

test('UX-02 & UX-04: Auto-collapse <1140px, responsive table, h-screen shell & Sidebar shrink-0 Pro card', () => {
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'prototype/PrototypeApp.tsx'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.join(ROOT_DIR, 'prototype/components/Sidebar.tsx'), 'utf8');
  const optimizerSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype/screens/ImageOptimizerScreen.tsx'),
    'utf8'
  );

  // UX-02 resize threshold & responsive optimizer layout
  assert.match(appSrc, /window\.innerWidth\s*<\s*1140/);
  assert.match(optimizerSrc, /xl:grid-cols-12/);
  assert.match(optimizerSrc, /hidden 2xl:table-cell/);

  // UX-04 h-screen lock & non-clipped bottom card
  assert.match(appSrc, /h-screen w-screen overflow-hidden/);
  assert.doesNotMatch(appSrc, /min-h-\[760px\]/);
  assert.match(appSrc, /min-w-0 min-h-0 overflow-y-auto overflow-x-hidden/);
  assert.match(sidebarSrc, /h-full min-h-0 overflow-hidden/);
  assert.match(sidebarSrc, /flex-1 min-h-0/);
  assert.match(sidebarSrc, /shrink-0">\s*\{collapsed/);
});

test('UX-03: Zero AR/EN language leaks across sample files, ZIP entries, batches & translations', () => {
  // Verify English sample entries have zero Arabic characters
  for (const file of SAMPLE_FILES) {
    for (const val of [
      file.originalSizeLabel.en,
      file.optimizedSizeLabel.en,
      file.savedDeltaLabel.en,
      file.qualityMetricLabel.en,
      file.targetFormatLabel.en,
      file.category.en,
      file.decisionTitle.en,
      file.whyExplanation.en,
      file.suggestedAction?.en ?? '',
    ]) {
      assert.equal(ARABIC_RE.test(val), false, `EN leak in ${file.id}: ${val}`);
    }

    // Verify Arabic sample entries do not leak previous raw English labels
    for (const badEn of ['Sample ', 'Exact Original', 'Original PNG', 'WebP Lossy', 'WebP (Q 82)']) {
      assert.equal(
        file.originalSizeLabel.ar.includes(badEn) ||
          file.optimizedSizeLabel.ar.includes(badEn) ||
          file.savedDeltaLabel.ar.includes(badEn) ||
          file.qualityMetricLabel.ar.includes(badEn) ||
          file.targetFormatLabel.ar.includes(badEn),
        false,
        `AR leak of "${badEn}" in ${file.id}`
      );
    }
  }

  for (const batch of SAMPLE_BATCHES) {
    assert.equal(ARABIC_RE.test(batch.itemCountLabel.en), false);
    assert.equal(ARABIC_RE.test(batch.savedSummaryLabel.en), false);
    assert.equal(batch.itemCountLabel.ar.includes('Sample'), false);
    assert.equal(batch.savedSummaryLabel.ar.includes('Sample'), false);
  }

  for (const node of SAMPLE_ZIP_TREE) {
    assert.equal(ARABIC_RE.test(node.sizeLabel.en), false);
    assert.equal(node.sizeLabel.ar.includes('Sample'), false);
    for (const child of node.children ?? []) {
      assert.equal(ARABIC_RE.test(child.sizeLabel.en), false);
      assert.equal(child.sizeLabel.ar.includes('Sample'), false);
    }
  }

  assert.equal(copy.ar.viewStates.populated.includes('Sample'), false);
  assert.equal(ARABIC_RE.test(copy.en.results.sampleTotalOriginal), false);
  assert.equal(pickText({ ar: 'عينة', en: 'Sample' }, 'ar'), 'عينة');
  assert.equal(pickText('plain', 'en'), 'plain');
});

test('UX-05: Local offline fonts bundled and zero Google Fonts in HTML, CSS, or CSP', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  const mainTsx = fs.readFileSync(path.join(ROOT_DIR, 'src/main.tsx'), 'utf8');

  assert.doesNotMatch(indexHtml, /fonts\.googleapis\.com/);
  assert.doesNotMatch(indexHtml, /fonts\.gstatic\.com/);

  assert.match(mainTsx, /@fontsource\/ibm-plex-sans-arabic\/400\.css/);
  assert.match(mainTsx, /@fontsource\/inter\/400\.css/);
  assert.match(mainTsx, /@fontsource\/jetbrains-mono\/400\.css/);

  const metaCsp = buildProdMetaCspHeader();
  const prodCsp = buildCspHeader({ isDev: false });
  const devCsp = buildCspHeader({ isDev: true });

  for (const header of [metaCsp, prodCsp, devCsp]) {
    assert.doesNotMatch(header, /fonts\.googleapis\.com/);
    assert.doesNotMatch(header, /fonts\.gstatic\.com/);
  }
});

test('UX-06: Honest pre-execution states never show skipped and count valid files accurately', () => {
  assert.equal(getOptimizerInputStatus('done'), 'ready');
  assert.equal(getOptimizerInputStatus('skipped'), 'ready');
  assert.equal(getOptimizerInputStatus('ready'), 'ready');
  assert.equal(getOptimizerInputStatus('failed'), 'failed');

  const { validFiles, rejectedFiles } = splitOptimizerFiles(SAMPLE_FILES);
  assert.equal(validFiles.length, 4);
  assert.equal(rejectedFiles.length, 1);
  assert.equal(rejectedFiles[0]?.id, 'file-5');

  const allFailed = splitOptimizerFiles([SAMPLE_FILES[4]]);
  assert.equal(allFailed.validFiles.length, 0);
  assert.equal(allFailed.rejectedFiles.length, 1);

  const optimizerSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype/screens/ImageOptimizerScreen.tsx'),
    'utf8'
  );
  assert.match(optimizerSrc, /getOptimizerInputStatus\(file\.status\)/);
  assert.match(optimizerSrc, /disabled=\{validFiles\.length === 0\}/);
});

test('UX-07-A & WIN-DRAG-01: Recovery banner defaults false & frameless window drag regions applied', () => {
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'prototype/PrototypeApp.tsx'), 'utf8');
  const titlebarSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype/components/WindowsTitlebar.tsx'),
    'utf8'
  );
  const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/index.css'), 'utf8');

  assert.match(appSrc, /useState\(false\);\s*$/m);
  assert.match(appSrc, /\[hasRecoveryBanner,\s*setHasRecoveryBanner\]\s*=\s*useState\(false\)/);
  assert.match(titlebarSrc, /ms-app-drag/);
  assert.match(titlebarSrc, /ms-app-no-drag/);
  assert.match(cssSrc, /-webkit-app-region:\s*drag/);
  assert.match(cssSrc, /-webkit-app-region:\s*no-drag/);
});

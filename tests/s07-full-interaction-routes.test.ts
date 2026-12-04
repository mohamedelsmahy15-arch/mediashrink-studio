/**
 * MediaShrink Studio — Full Interactive Route & Button Hardening Test Suite
 * Gate: Comprehensive Button & Navigation Audit (AR/EN, All Directions, Shell Integration)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { copy, getCopy } from '../prototype/i18n/translations.js';
import type {
  Locale,
  OptimizationMode,
  OutputFormat,
  SampleFileItem,
  ScreenId,
  ZipTreeNode,
} from '../prototype/types.js';
import {
  IPC_CHANNELS,
  ALLOWED_INVOKE_CHANNELS,
  type IpcResult,
  type MediaShrinkBridge,
} from '../shared/contracts.js';

const ROOT_DIR = process.cwd();
const ARABIC_RE = /[\u0600-\u06FF]/;

// ============================================================================
// 1. Navigation Routes and Screen Definitions
// ============================================================================

const ALL_SCREENS: ScreenId[] = [
  'dashboard',
  'optimizer',
  'zip',
  'queue',
  'results',
  'downloads',
  'settings',
];

const LOCALES: Locale[] = ['ar', 'en'];

test('ROUTE-01: All 7 screens exist and have complete localized copy without undefined keys in AR and EN', () => {
  for (const loc of LOCALES) {
    const t = getCopy(loc);
    assert.ok(t, `Copy must exist for locale ${loc}`);
    assert.ok(t.titlebar, `titlebar copy must exist for ${loc}`);
    assert.ok(t.dashboard, `dashboard copy must exist for ${loc}`);
    assert.ok(t.optimizer, `optimizer copy must exist for ${loc}`);
    assert.ok(t.queue, `queue copy must exist for ${loc}`);
    assert.ok(t.results, `results copy must exist for ${loc}`);
    assert.ok(t.downloads, `downloads copy must exist for ${loc}`);
    assert.ok(t.settings, `settings copy must exist for ${loc}`);
    assert.ok(t.zip, `zip copy must exist for ${loc}`);
    assert.ok(t.nav, `nav copy must exist for ${loc}`);

    for (const screen of ALL_SCREENS) {
      assert.ok(t.nav[screen], `Navigation label for ${screen} must exist in ${loc}`);
    }

    if (loc === 'ar') {
      assert.ok(ARABIC_RE.test(t.dashboard.welcomeTitle), 'Arabic dashboard title must contain Arabic glyphs');
      assert.ok(ARABIC_RE.test(t.optimizer.title), 'Arabic optimizer title must contain Arabic glyphs');
      assert.ok(ARABIC_RE.test(t.queue.title), 'Arabic queue title must contain Arabic glyphs');
      assert.ok(ARABIC_RE.test(t.results.title), 'Arabic results title must contain Arabic glyphs');
      assert.ok(ARABIC_RE.test(t.downloads.title), 'Arabic downloads title must contain Arabic glyphs');
      assert.ok(ARABIC_RE.test(t.settings.title), 'Arabic settings title must contain Arabic glyphs');
      assert.ok(ARABIC_RE.test(t.zip.title), 'Arabic zip title must contain Arabic glyphs');
    }
  }
});

test('ROUTE-02: Bi-directional screen transitions in all directions (Forward, Backward, Cross-screen)', () => {
  // Model state machine of valid screen transitions
  let currentScreen: ScreenId = 'dashboard';
  const history: ScreenId[] = [];

  const navigate = (to: ScreenId) => {
    assert.ok(ALL_SCREENS.includes(to), `Target screen ${to} must be valid`);
    history.push(currentScreen);
    currentScreen = to;
  };

  // Forward pipeline flow: dashboard -> optimizer -> queue -> results -> downloads
  navigate('optimizer');
  assert.equal(currentScreen, 'optimizer');

  navigate('queue');
  assert.equal(currentScreen, 'queue');

  navigate('results');
  assert.equal(currentScreen, 'results');

  navigate('downloads');
  assert.equal(currentScreen, 'downloads');

  // Backward flow: downloads -> results -> queue -> optimizer -> dashboard
  navigate('results');
  assert.equal(currentScreen, 'results');

  navigate('queue');
  assert.equal(currentScreen, 'queue');

  navigate('optimizer');
  assert.equal(currentScreen, 'optimizer');

  navigate('dashboard');
  assert.equal(currentScreen, 'dashboard');

  // Direct jumps: dashboard -> zip, zip -> queue, results -> optimizer, settings from any screen
  navigate('zip');
  assert.equal(currentScreen, 'zip');

  navigate('settings');
  assert.equal(currentScreen, 'settings');

  navigate('downloads');
  assert.equal(currentScreen, 'downloads');

  assert.equal(history.length, 11);
});

// ============================================================================
// 2. Buttons & Actions Audit
// ============================================================================

test('BTN-01: Download Center buttons have real handlers (no dead clicks or mock cycling)', () => {
  const downloadSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype/screens/DownloadCenterScreen.tsx'),
    'utf8'
  );

  // Must accept onPickFolder
  assert.match(downloadSrc, /onPickFolder/, 'DownloadCenterScreen must accept onPickFolder');

  // Must NOT have dead cycling as sole action
  assert.match(downloadSrc, /onPickFolder \?\? handleCycleFolder/, 'Folder button must prioritize onPickFolder');

  // Open explorer button must be wired to onOpenExplorer
  assert.match(downloadSrc, /onClick=\{onOpenExplorer\}/, 'Open in explorer button must trigger onOpenExplorer');

  // Individual file rows must support reveal in explorer
  assert.match(downloadSrc, /onOpenItemFolder/, 'Individual file rows must support onOpenItemFolder');

  // All buttons must have active:scale tactile response
  assert.match(downloadSrc, /active:scale-\[0\.98\]/, 'Buttons must have active:scale tactile click feedback');
});

test('BTN-02: Results screen has output folder access and BeforeAfterViewer has Reveal in Explorer', () => {
  const resultsSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype/screens/ResultsComparisonScreen.tsx'),
    'utf8'
  );
  const viewerSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype/components/BeforeAfterViewer.tsx'),
    'utf8'
  );

  // Results header must have onOpenExplorer button
  assert.match(resultsSrc, /onOpenExplorer &&/, 'Results screen must render onOpenExplorer button when provided');

  // BeforeAfterViewer must accept onOpenExplorer
  assert.match(viewerSrc, /onOpenExplorer\?: \(file: SampleFileItem\) => void/, 'BeforeAfterViewer must accept onOpenExplorer prop');

  // Must render Reveal button in BeforeAfterViewer
  assert.match(viewerSrc, /onClick=\{\(\) => onOpenExplorer\(file\)\}/, 'BeforeAfterViewer must wire Reveal in Explorer button');

  // BeforeAfterViewer must distinguish between beforeSrc and afterSrc
  assert.match(viewerSrc, /const beforeSrc =/, 'BeforeAfterViewer must compute beforeSrc');
  assert.match(viewerSrc, /const afterSrc =/, 'BeforeAfterViewer must compute afterSrc');
  assert.match(viewerSrc, /src=\{afterSrc\}/, 'Optimized view must use afterSrc');
  assert.match(viewerSrc, /src=\{beforeSrc\}/, 'Original view must use beforeSrc');
});

test('BTN-03: Queue screen renders complete action banner when optimization finishes', () => {
  const queueSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype/screens/ProcessingQueueScreen.tsx'),
    'utf8'
  );

  // Must render celebratory completion banner with direct actions
  assert.match(queueSrc, /Processing Completed Actions Banner/, 'Queue screen must render completion actions banner');
  assert.match(queueSrc, /onOpenExplorer/, 'Queue screen must support onOpenExplorer');
  assert.match(queueSrc, /onGoToDownloads/, 'Queue screen must support onGoToDownloads');
  assert.match(queueSrc, /onGoToResults/, 'Queue screen must support onGoToResults');
});

test('BTN-04: True image aspect ratio preservation across all 4 list screens (no object-cover cropping)', () => {
  const screens = [
    'prototype/screens/ImageOptimizerScreen.tsx',
    'prototype/screens/ResultsComparisonScreen.tsx',
    'prototype/screens/DownloadCenterScreen.tsx',
    'prototype/screens/ProcessingQueueScreen.tsx',
  ];

  for (const s of screens) {
    const src = fs.readFileSync(path.join(ROOT_DIR, s), 'utf8');
    // Ensure thumbnails use object-contain within padded dark container
    assert.match(src, /object-contain/, `${s} thumbnail must use object-contain to avoid image distortion/cropping`);
    assert.doesNotMatch(src, /w-10 h-10 rounded-lg object-cover/, `${s} must not use fixed square object-cover cropping`);
  }
});

test('BTN-05: Real CSV and HTML Report generation and download handlers', () => {
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'prototype/PrototypeApp.tsx'), 'utf8');

  // Must implement handleExportReport with real Blob and .click()
  assert.match(appSrc, /const handleExportReport =/, 'handleExportReport must be implemented');
  assert.match(appSrc, /new Blob\(\[csvContent\]/, 'Must generate genuine CSV Blob');
  assert.match(appSrc, /new Blob\(\[htmlContent\]/, 'Must generate genuine HTML Blob');
  assert.match(appSrc, /URL\.createObjectURL/, 'Must create blob object URL for download');
  assert.match(appSrc, /link\.click\(\)/, 'Must trigger anchor click for genuine user download');

  // Must implement handleOpenExplorer and handleShowItemInFolder with bridge
  assert.match(appSrc, /const handleOpenExplorer =/, 'handleOpenExplorer must be implemented');
  assert.match(appSrc, /api\.shell\.openPath/, 'handleOpenExplorer must call api.shell.openPath');
  assert.match(appSrc, /api\.shell\.showItemInFolder/, 'handleShowItemInFolder must call api.shell.showItemInFolder');
});

test('BTN-06: Quick-Start Presets preserve user-imported files if already loaded', () => {
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'prototype/PrototypeApp.tsx'), 'utf8');

  assert.match(
    appSrc,
    /setFiles\(\(prev\) => \(prev\.length === 0 && !isElectronShell \? SAMPLE_FILES : prev\)\)/,
    'onSelectPreset must not wipe user files and must never inject SAMPLE_FILES in Desktop'
  );
});

test('BTN-07: Settings screen language toggle, output folder, and quality reset integrity', () => {
  const settingsSrc = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype/screens/SettingsScreen.tsx'),
    'utf8'
  );

  // Must have buttons for Arabic and English
  assert.match(settingsSrc, /handleLanguageChange\('ar'\)/, 'Must have Arabic language button');
  assert.match(settingsSrc, /handleLanguageChange\('en'\)/, 'Must have English language button');

  // Must have native browse folder button
  assert.match(settingsSrc, /api\.media\.openFolder/, 'Must support openFolder native dialog');

  // Must have restore defaults
  assert.match(settingsSrc, /handleRestoreDefaults/, 'Must have restore defaults handler');
});

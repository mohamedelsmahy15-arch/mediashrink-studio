import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { copy } from '../prototype/i18n/translations';

const ROOT = process.cwd();
const readRel = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('G04-1: AR/EN toggle persists via updateSettingField and has no snap-back effect dependency on locale', () => {
  const appSource = readRel('prototype/PrototypeApp.tsx');

  // Ensure the settings->locale sync effect depends ONLY on [settings?.language] so clicking the
  // header language toggle never snaps immediately back to the stale settings.language value.
  const syncBlockMatch = appSource.match(
    /useEffect\(\(\)\s*=>\s*\{\s*if\s*\(settings\?\.language\)\s*\{\s*setLocale\(settings\.language\);\s*\}\s*\},\s*\[([^\]]+)\]\)/
  );
  assert.ok(syncBlockMatch, 'Expected settings.language sync useEffect in PrototypeApp.tsx');
  assert.equal(
    syncBlockMatch[1].trim(),
    'settings?.language',
    'Locale sync effect must depend solely on settings?.language to prevent snap-back'
  );

  // Header toggle must persist language in Desktop mode
  assert.match(
    appSource,
    /onToggleLocale=\{\(\)\s*=>\s*\{[\s\S]*updateSettingField\('language',\s*nextLocale\)/,
    'Titlebar onToggleLocale must persist chosen locale to settings'
  );
});

test('G04-2: Developer attribution (Mohamed El-Samahy / محمد السماحي) appears in both Arabic and English UI copy', () => {
  assert.ok(copy.ar.titlebar.mvpNote.includes('محمد السماحي'), 'Arabic titlebar note must credit محمد السماحي');
  assert.ok(copy.ar.proCard.title.includes('محمد السماحي'), 'Arabic sidebar card must credit محمد السماحي');
  assert.ok(copy.ar.settings.licenseHeading.includes('محمد السماحي'), 'Arabic settings must credit محمد السماحي');
  assert.ok(copy.ar.settings.updatesLabel.includes('محمد السماحي'), 'Arabic settings footer must credit محمد السماحي');

  assert.ok(copy.en.titlebar.mvpNote.includes('Mohamed El-Samahy'), 'English titlebar note must credit Mohamed El-Samahy');
  assert.ok(copy.en.proCard.title.includes('Mohamed El-Samahy'), 'English sidebar card must credit Mohamed El-Samahy');
  assert.ok(copy.en.settings.licenseHeading.includes('Mohamed El-Samahy'), 'English settings must credit Mohamed El-Samahy');
  assert.ok(copy.en.settings.updatesLabel.includes('Mohamed El-Samahy'), 'English settings footer must credit Mohamed El-Samahy');
});

test('G04-3: No dead/no-op placeholder controls remain in Optimizer, ProModal, or Privacy Settings', () => {
  const optimizerSource = readRel('prototype/screens/ImageOptimizerScreen.tsx');
  const proModalSource = readRel('prototype/components/ProModal.tsx');
  const settingsSource = readRel('prototype/screens/SettingsScreen.tsx');

  assert.doesNotMatch(
    optimizerSource,
    /id:\s*'custom_target'/,
    'Non-functional custom_target button must stay removed from ImageOptimizerScreen'
  );
  assert.doesNotMatch(
    proModalSource,
    /<input\b/,
    'Fake license key input must stay removed from ProModal'
  );
  assert.doesNotMatch(
    settingsSource,
    /onClick=\{\(\)\s*=>\s*onNotify\(t\.cleanTempBtn\)\}/,
    'No-op cleanTempBtn toast button must not exist in SettingsScreen'
  );
});

test('G04-4: Electron packaging bundles SQLite migrations, FFmpeg binary, NSIS installer, and Portable ZIP', () => {
  const builderYml = readRel('electron-builder.yml');
  const videoOpt = readRel('electron/services/videoOptimizer.ts');

  assert.match(builderYml, /-\s+electron\/database\/migrations\/\*\*\/\*/, 'Migrations must be packaged into app.asar');
  assert.match(builderYml, /from:\s*build-resources\/bin/, 'extraResources must bundle build-resources/bin');
  assert.match(builderYml, /-\s+target:\s*nsis/, 'Windows build must produce NSIS installer');
  assert.match(builderYml, /-\s+target:\s*zip/, 'Windows build must produce standalone Portable ZIP (avoids Windows %TEMP% AppContainer ACL crash)');
  assert.match(builderYml, /Mohamed El-Samahy/, 'Installer copyright must credit Mohamed El-Samahy');

  assert.ok(
    fs.existsSync(path.join(ROOT, 'build-resources', 'bin', 'ffmpeg.exe')),
    'Bundled build-resources/bin/ffmpeg.exe must exist for standalone packaging'
  );
  assert.match(
    videoOpt,
    /process\.resourcesPath\s*\?\s*path\.join\(process\.resourcesPath,\s*'bin',\s*'ffmpeg\.exe'\)/,
    'detectFfmpeg must prioritize bundled resources/bin/ffmpeg.exe'
  );

  const migrationRunner = readRel('electron/database/migrationRunner.ts');
  assert.match(
    migrationRunner,
    /\.\.\/\.\.\/\.\.\/electron\/database\/migrations/,
    'resolveDefaultMigrationsDir must resolve 3 levels up from dist-electron/electron/database inside app.asar'
  );

  const pkg = JSON.parse(readRel('package.json')) as {
    author?: string;
    description?: string;
    dependencies?: Record<string, string>;
  };
  assert.equal(pkg.author, 'Mohamed El-Samahy', 'package.json author must be Mohamed El-Samahy');
  assert.ok(Boolean(pkg.description && pkg.description.length > 10), 'package.json description must be populated');
  assert.ok(Boolean(pkg.dependencies?.['electron-updater']), 'electron-updater must be in dependencies');
});

test('G04-5: Auto-updater, .gitignore safety, and GitHub Pages landing site are configured cleanly', () => {
  const builderYml = readRel('electron-builder.yml');
  assert.match(builderYml, /provider:\s*github/);
  assert.match(builderYml, /owner:\s*mohamedelsmahy15-arch/);
  assert.match(builderYml, /repo:\s*mediashrink-studio/);

  const updateHandlers = readRel('electron/ipc/updateHandlers.ts');
  assert.match(updateHandlers, /assertTrustedIpcSender/);
  assert.match(updateHandlers, /IPC_CHANNELS\.UPDATES_CHECK/);
  assert.match(updateHandlers, /IPC_CHANNELS\.UPDATES_DOWNLOAD/);
  assert.match(updateHandlers, /IPC_CHANNELS\.UPDATES_INSTALL/);

  const gitignore = readRel('.gitignore');
  assert.match(gitignore, /^release\/$/m);
  assert.match(gitignore, /^dist-electron\/$/m);
  assert.match(gitignore, /^build-resources\/bin\/\*\.exe$/m);

  const docsHtml = readRel('docs/index.html');
  assert.ok(docsHtml.includes('mohamedelsmahy15-arch/mediashrink-studio'));
  assert.ok(docsHtml.includes('releases/download/v1.0.0/MediaShrink-Setup-1.0.0.exe'));
  assert.ok(docsHtml.includes('releases/download/v1.0.0/MediaShrink-Portable-1.0.0.zip'));
  assert.ok(docsHtml.includes('<html lang="en" dir="ltr">'));
  assert.ok(docsHtml.includes("let activeLang = 'en'"));
  assert.ok(docsHtml.includes('محمد السماحي'));
  assert.ok(docsHtml.includes('Mohamed El-Samahy'));
});

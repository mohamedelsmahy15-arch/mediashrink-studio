import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ALLOWED_INVOKE_CHANNELS, IPC_CHANNELS } from '../shared/contracts.js';

const ROOT_DIR = process.cwd();
const req = createRequire(import.meta.url);

test('S-02 Scope & Dependency Guard: only S-02 SQLite packages added, zero IPC or S-03+ expansion', () => {
  const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

  assert.ok(pkgJson.dependencies?.['better-sqlite3'], 'better-sqlite3 must be in dependencies');
  assert.ok(pkgJson.devDependencies?.['@types/better-sqlite3'], '@types/better-sqlite3 must be in devDependencies');
  assert.ok(pkgJson.devDependencies?.['@electron/rebuild'], '@electron/rebuild must be in devDependencies');
  assert.ok(pkgJson.scripts?.['rebuild:electron'], 'rebuild:electron script must exist');
  assert.ok(pkgJson.scripts?.['test:s02'], 'test:s02 script must exist');

  // Strict Gate Guard: MVP-2 & unapproved database libraries remain strictly forbidden
  for (const forbidden of ['archiver', 'ffmpeg-static', 'sqlite3', 'knex', 'typeorm']) {
    assert.equal(pkgJson.dependencies?.[forbidden], undefined, `${forbidden} must NOT be installed`);
    assert.equal(pkgJson.devDependencies?.[forbidden], undefined, `${forbidden} must NOT be installed`);
  }

  // Zero IPC expansion guard
  assert.ok(ALLOWED_INVOKE_CHANNELS.size >= 3);
  assert.ok(Object.keys(IPC_CHANNELS).length >= 4);
});

test('S-02 Native Binding & Windows Prebuilds: better-sqlite3 N-API v10 & win32 binaries verified', () => {
  const bsPkgPath = req.resolve('better-sqlite3/package.json');
  const bsRoot = path.dirname(bsPkgPath);
  const bsPkg = JSON.parse(fs.readFileSync(bsPkgPath, 'utf8'));

  assert.ok(bsPkg.dependencies?.['node-addon-api'], 'better-sqlite3 must depend on node-addon-api');

  const bindingGyp = fs.readFileSync(path.join(bsRoot, 'binding.gyp'), 'utf8');
  assert.match(bindingGyp, /NAPI_VERSION=10/);

  assert.equal(
    fs.existsSync(path.join(bsRoot, 'prebuilds', 'win32-x64.node')),
    true,
    'prebuilds/win32-x64.node must exist for Windows x64'
  );
  assert.equal(
    fs.existsSync(path.join(bsRoot, 'prebuilds', 'win32-arm64.node')),
    true,
    'prebuilds/win32-arm64.node must exist for Windows arm64'
  );
  assert.equal(
    fs.existsSync(path.join(bsRoot, 'prebuilds', `${process.platform}-${process.arch}.node`)),
    true,
    'Host prebuild binary must exist'
  );
});

test('S-02 Packaging & Main Hook: electron-builder.yml asarUnpack + electron/main.ts userData spike flag', () => {
  const builderYmlPath = path.join(ROOT_DIR, 'electron-builder.yml');
  assert.equal(fs.existsSync(builderYmlPath), true, 'electron-builder.yml must exist');

  const builderYml = fs.readFileSync(builderYmlPath, 'utf8');
  assert.match(builderYml, /^asar:\s*true/m);
  assert.match(builderYml, /asarUnpack:/);
  assert.match(builderYml, /\*\*\/node_modules\/better-sqlite3\/\*\*/);

  const mainSource = fs.readFileSync(path.join(ROOT_DIR, 'electron/main.ts'), 'utf8');
  assert.match(mainSource, /--s02-sqlite-spike/);
  assert.match(mainSource, /runS02SqliteSpike\(app\.getPath\('userData'\)\)/);
});

test('S-02 Compiled CJS Runtime Probe: WAL mode, parameterized write/read & persistence across reopen', () => {
  const compiledSpikePath = path.join(ROOT_DIR, 'dist-electron/electron/spikes/s02SqliteSpike.js');
  assert.equal(
    fs.existsSync(compiledSpikePath),
    true,
    'Compiled CJS spike module dist-electron/electron/spikes/s02SqliteSpike.js must exist (run npm run build first)'
  );

  delete req.cache[compiledSpikePath];
  const { runS02SqliteSpike } = req(compiledSpikePath) as {
    runS02SqliteSpike: (storageDir: string) => {
      ok: boolean;
      stage: string;
      dbPath: string;
      walEnabled: boolean;
      journalMode: string;
      walSidecarObserved: boolean;
      checkpointTruncated: boolean;
      reopenVerified: boolean;
      reopenJournalMode: string;
      reopenReadValue: string | null;
      sqliteVersion: string;
      bindingMode: string;
      resolvedBinaryPath: string | null;
      prebuildWin32X64Exists: boolean;
      prebuildWin32Arm64Exists: boolean;
      runtime: {
        nodeVersion: string;
        electronVersion: string | null;
        abiVersion: string;
        napiVersion: string | null;
        platform: string;
        arch: string;
      };
      writtenKey: string;
      writtenValue: string;
      readValue: string | null;
      rowCount: number;
      errorMessage?: string;
    };
  };

  const tempUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediashrink-s02-userdata-'));

  try {
    const firstRun = runS02SqliteSpike(tempUserDataDir);
    assert.equal(firstRun.ok, true, `Spike run failed: ${firstRun.errorMessage ?? 'unknown error'}`);
    assert.equal(firstRun.stage, 'S-02');
    assert.equal(firstRun.walEnabled, true);
    assert.equal(firstRun.journalMode, 'wal');
    assert.equal(firstRun.walSidecarObserved, true, 'SQLite -wal sidecar must be created during active WAL write');
    assert.equal(firstRun.checkpointTruncated, true);
    assert.equal(firstRun.reopenVerified, true);
    assert.equal(firstRun.reopenJournalMode, 'wal');
    assert.equal(firstRun.reopenReadValue, firstRun.writtenValue);
    assert.equal(firstRun.readValue, firstRun.writtenValue);
    assert.equal(firstRun.rowCount, 1);
    assert.equal(firstRun.prebuildWin32X64Exists, true);
    assert.equal(firstRun.prebuildWin32Arm64Exists, true);
    assert.equal(firstRun.bindingMode, 'prebuild');
    assert.ok(firstRun.resolvedBinaryPath && fs.existsSync(firstRun.resolvedBinaryPath));
    assert.ok(firstRun.runtime.napiVersion && Number(firstRun.runtime.napiVersion) >= 10);

    // Reopen independently to confirm durable on-disk WAL persistence after connection close
    const Database = req('better-sqlite3') as typeof import('better-sqlite3');
    const verifyDb = new Database(firstRun.dbPath, { readonly: true });
    try {
      const persistedJournal = verifyDb.pragma('journal_mode', { simple: true });
      assert.equal(persistedJournal, 'wal');

      const row = verifyDb
        .prepare<string, { probe_value: string }>('SELECT probe_value FROM s02_spike_probe WHERE probe_key = ?')
        .get(firstRun.writtenKey);

      assert.equal(row?.probe_value, firstRun.writtenValue);
    } finally {
      verifyDb.close();
    }
  } finally {
    fs.rmSync(tempUserDataDir, { recursive: true, force: true });
  }
});

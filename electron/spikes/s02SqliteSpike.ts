import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type BetterSqliteBindingMode =
  | 'prebuild'
  | 'compiled-release'
  | 'compiled-debug'
  | 'unknown';

export interface S02SpikeResult {
  ok: boolean;
  stage: 'S-02';
  dbPath: string;
  walEnabled: boolean;
  journalMode: string;
  walSidecarObserved: boolean;
  checkpointTruncated: boolean;
  reopenVerified: boolean;
  reopenJournalMode: string;
  reopenReadValue: string | null;
  sqliteVersion: string;
  bindingMode: BetterSqliteBindingMode;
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
}

export function detectBetterSqliteBindingInfo(): {
  bindingMode: BetterSqliteBindingMode;
  resolvedBinaryPath: string | null;
  prebuildWin32X64Exists: boolean;
  prebuildWin32Arm64Exists: boolean;
} {
  try {
    const pkgJsonPath = require.resolve('better-sqlite3/package.json');
    const pkgRoot = path.dirname(pkgJsonPath);
    const debugBuild = path.join(pkgRoot, 'build', 'Debug', 'better_sqlite3.node');
    const releaseBuild = path.join(pkgRoot, 'build', 'Release', 'better_sqlite3.node');
    const win32X64Prebuild = path.join(pkgRoot, 'prebuilds', 'win32-x64.node');
    const win32Arm64Prebuild = path.join(pkgRoot, 'prebuilds', 'win32-arm64.node');
    const hostPrebuild = path.join(pkgRoot, 'prebuilds', `${process.platform}-${process.arch}.node`);

    const prebuildWin32X64Exists = fs.existsSync(win32X64Prebuild);
    const prebuildWin32Arm64Exists = fs.existsSync(win32Arm64Prebuild);

    if (fs.existsSync(debugBuild)) {
      return {
        bindingMode: 'compiled-debug',
        resolvedBinaryPath: debugBuild,
        prebuildWin32X64Exists,
        prebuildWin32Arm64Exists,
      };
    }
    if (fs.existsSync(releaseBuild)) {
      return {
        bindingMode: 'compiled-release',
        resolvedBinaryPath: releaseBuild,
        prebuildWin32X64Exists,
        prebuildWin32Arm64Exists,
      };
    }
    if (fs.existsSync(hostPrebuild)) {
      return {
        bindingMode: 'prebuild',
        resolvedBinaryPath: hostPrebuild,
        prebuildWin32X64Exists,
        prebuildWin32Arm64Exists,
      };
    }
    return {
      bindingMode: 'unknown',
      resolvedBinaryPath: null,
      prebuildWin32X64Exists,
      prebuildWin32Arm64Exists,
    };
  } catch {
    return {
      bindingMode: 'unknown',
      resolvedBinaryPath: null,
      prebuildWin32X64Exists: false,
      prebuildWin32Arm64Exists: false,
    };
  }
}

export function runS02SqliteSpike(storageDir: string): S02SpikeResult {
  const dbPath = path.join(storageDir, 's02-spike.sqlite');
  const probeKey = 's02:probe:last_run';
  const probeValue = `mediashrink-s02-${Date.now()}`;
  const {
    bindingMode,
    resolvedBinaryPath,
    prebuildWin32X64Exists,
    prebuildWin32Arm64Exists,
  } = detectBetterSqliteBindingInfo();

  const runtime = {
    nodeVersion: process.versions.node,
    electronVersion: process.versions.electron ?? null,
    abiVersion: process.versions.modules,
    napiVersion: process.versions.napi ?? null,
    platform: process.platform,
    arch: process.arch,
  };

  let db: Database.Database | null = null;
  let reopenDb: Database.Database | null = null;

  try {
    fs.mkdirSync(storageDir, { recursive: true });
    db = new Database(dbPath);

    const journalModeRaw = db.pragma('journal_mode = WAL', { simple: true });
    const journalMode = typeof journalModeRaw === 'string' ? journalModeRaw.toLowerCase() : '';
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');

    db.exec(`
      CREATE TABLE IF NOT EXISTS s02_spike_probe (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        probe_key TEXT NOT NULL UNIQUE,
        probe_value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    const upsertStmt = db.prepare(`
      INSERT INTO s02_spike_probe (probe_key, probe_value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(probe_key) DO UPDATE SET
        probe_value = excluded.probe_value,
        updated_at = excluded.updated_at
    `);
    upsertStmt.run(probeKey, probeValue, Date.now());

    const walSidecarObserved = fs.existsSync(`${dbPath}-wal`);

    const selectStmt = db.prepare<string, { probe_value: string }>(`
      SELECT probe_value FROM s02_spike_probe WHERE probe_key = ?
    `);
    const row = selectStmt.get(probeKey);

    const countRow = db
      .prepare<[], { total: number }>('SELECT COUNT(*) AS total FROM s02_spike_probe')
      .get();

    const versionRow = db
      .prepare<[], { version: string }>('SELECT sqlite_version() AS version')
      .get();

    const checkpointRows = db.pragma('wal_checkpoint(TRUNCATE)') as Array<{
      busy?: number;
      log?: number;
      checkpointed?: number;
    }>;
    const checkpointBusy = checkpointRows[0]?.busy ?? 1;
    const checkpointTruncated = checkpointBusy === 0;

    db.close();
    db = null;

    // Reopen database independently to prove persistence across close/open lifecycle
    reopenDb = new Database(dbPath, { readonly: true });
    const reopenJournalRaw = reopenDb.pragma('journal_mode', { simple: true });
    const reopenJournalMode =
      typeof reopenJournalRaw === 'string' ? reopenJournalRaw.toLowerCase() : '';
    const reopenRow = reopenDb
      .prepare<string, { probe_value: string }>('SELECT probe_value FROM s02_spike_probe WHERE probe_key = ?')
      .get(probeKey);
    reopenDb.close();
    reopenDb = null;

    const readValue = row?.probe_value ?? null;
    const reopenReadValue = reopenRow?.probe_value ?? null;
    const walEnabled = journalMode === 'wal';
    const reopenVerified = reopenJournalMode === 'wal' && reopenReadValue === probeValue;
    const ok =
      walEnabled &&
      checkpointTruncated &&
      readValue === probeValue &&
      reopenVerified &&
      (countRow?.total ?? 0) >= 1;

    return {
      ok,
      stage: 'S-02',
      dbPath,
      walEnabled,
      journalMode,
      walSidecarObserved,
      checkpointTruncated,
      reopenVerified,
      reopenJournalMode,
      reopenReadValue,
      sqliteVersion: versionRow?.version ?? 'unknown',
      bindingMode,
      resolvedBinaryPath,
      prebuildWin32X64Exists,
      prebuildWin32Arm64Exists,
      runtime,
      writtenKey: probeKey,
      writtenValue: probeValue,
      readValue,
      rowCount: countRow?.total ?? 0,
    };
  } catch (error) {
    for (const handle of [db, reopenDb]) {
      if (handle) {
        try {
          handle.close();
        } catch {
          // Ignore close error during failure cleanup
        }
      }
    }
    return {
      ok: false,
      stage: 'S-02',
      dbPath,
      walEnabled: false,
      journalMode: 'error',
      walSidecarObserved: false,
      checkpointTruncated: false,
      reopenVerified: false,
      reopenJournalMode: 'error',
      reopenReadValue: null,
      sqliteVersion: 'unknown',
      bindingMode,
      resolvedBinaryPath,
      prebuildWin32X64Exists,
      prebuildWin32Arm64Exists,
      runtime,
      writtenKey: probeKey,
      writtenValue: probeValue,
      readValue: null,
      rowCount: 0,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}

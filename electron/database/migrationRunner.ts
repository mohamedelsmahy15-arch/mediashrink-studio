import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { checkDatabaseIntegrity } from './db.js';

export interface MigrationDefinition {
  version: number;
  name: string;
  filename: string;
  filepath: string;
  sql: string;
  checksum: string;
}

export interface AppliedMigrationRecord {
  id: number;
  version: number;
  name: string;
  applied_at: string;
  checksum: string;
}

export interface MigrationOptions {
  migrationsDir?: string;
  backupDir?: string;
  skipBackup?: boolean;
  targetVersion?: number;
  logger?: (message: string) => void;
}

export interface MigrationResult {
  success: boolean;
  appliedCount: number;
  startingVersion: number;
  finalVersion: number;
  backupPath: string | null;
  appliedMigrations: { version: number; name: string; checksum: string }[];
}

export class MigrationError extends Error {
  public readonly failedVersion: number;
  public readonly migrationName: string;
  public readonly backupPath: string | null;
  public readonly originalError: unknown;

  constructor(
    message: string,
    failedVersion: number,
    migrationName: string,
    backupPath: string | null,
    originalError: unknown
  ) {
    super(message);
    this.name = 'MigrationError';
    this.failedVersion = failedVersion;
    this.migrationName = migrationName;
    this.backupPath = backupPath;
    this.originalError = originalError;
  }
}

export class MigrationBackupError extends Error {
  public readonly startingVersion: number;
  public readonly targetVersion: number;
  public readonly originalError?: unknown;

  constructor(
    message: string,
    startingVersion: number,
    targetVersion: number,
    originalError?: unknown
  ) {
    super(message);
    this.name = 'MigrationBackupError';
    this.startingVersion = startingVersion;
    this.targetVersion = targetVersion;
    this.originalError = originalError;
  }
}

export class MigrationSequenceGapError extends Error {
  public readonly expectedVersion: number;
  public readonly foundVersion: number;
  public readonly filename: string;

  constructor(expectedVersion: number, foundVersion: number, filename: string) {
    super(
      `Migration sequence gap detected: expected version ${expectedVersion}, but found version ${foundVersion} (${filename})`
    );
    this.name = 'MigrationSequenceGapError';
    this.expectedVersion = expectedVersion;
    this.foundVersion = foundVersion;
    this.filename = filename;
  }
}

export class MigrationChecksumMismatchError extends Error {
  public readonly version: number;
  public readonly migrationName: string;
  public readonly expectedChecksum: string;
  public readonly actualChecksum: string;

  constructor(
    version: number,
    migrationName: string,
    expectedChecksum: string,
    actualChecksum: string
  ) {
    super(
      `Migration checksum mismatch for version ${version} (${migrationName}). Database record: ${expectedChecksum}, on disk: ${actualChecksum}. Schema has been tampered with.`
    );
    this.name = 'MigrationChecksumMismatchError';
    this.version = version;
    this.migrationName = migrationName;
    this.expectedChecksum = expectedChecksum;
    this.actualChecksum = actualChecksum;
  }
}

export class MissingAppliedMigrationFileError extends Error {
  public readonly version: number;
  public readonly migrationName: string;

  constructor(version: number, migrationName: string) {
    super(
      `Applied migration ${version} (${migrationName}) recorded in database is missing from migrations directory.`
    );
    this.name = 'MissingAppliedMigrationFileError';
    this.version = version;
    this.migrationName = migrationName;
  }
}

export class UnsupportedSchemaVersionError extends Error {
  public readonly currentVersion: number;
  public readonly maxSupportedVersion: number;

  constructor(currentVersion: number, maxSupportedVersion: number) {
    super(
      `Database schema version (${currentVersion}) is newer than the highest supported migration version (${maxSupportedVersion}). Application update required.`
    );
    this.name = 'UnsupportedSchemaVersionError';
    this.currentVersion = currentVersion;
    this.maxSupportedVersion = maxSupportedVersion;
  }
}

export interface ForeignKeyViolation {
  table: string;
  rowid: number;
  parent: string;
  fkid: number;
}

export class MigrationForeignKeyViolationError extends Error {
  public readonly version: number;
  public readonly violations: ForeignKeyViolation[];

  constructor(version: number, violations: ForeignKeyViolation[]) {
    super(
      `Post-migration foreign key check failed inside transaction for migration ${version}: ${violations.length} violation(s) detected (${JSON.stringify(violations)})`
    );
    this.name = 'MigrationForeignKeyViolationError';
    this.version = version;
    this.violations = violations;
  }
}

function getCurrentDir(): string {
  if (typeof __dirname === 'string' && __dirname) {
    return __dirname;
  }
  return path.resolve(process.cwd(), 'electron', 'database');
}

/**
 * Resolves the migrations folder path reliably across dev, test, and built Electron environments.
 */
export function resolveDefaultMigrationsDir(): string {
  const currentDir = getCurrentDir();

  const candidates: string[] = [
    // 1. Same directory as migrationRunner (e.g. electron/database/migrations or dist-electron/electron/database/migrations)
    path.join(currentDir, 'migrations'),
    // 2. From dist-electron/electron/database back to app root (works both locally and inside app.asar)
    path.resolve(currentDir, '../../../electron/database/migrations'),
  ];

  // 3. Explicit Electron app root path inside packaged/dev builds regardless of process.cwd()
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron');
    if (electron && electron.app && typeof electron.app.getAppPath === 'function') {
      candidates.push(path.join(electron.app.getAppPath(), 'electron', 'database', 'migrations'));
    }
  } catch {
    // Running outside Electron runtime (e.g. Node test runner)
  }

  // 4. Legacy 2-level relative & cwd fallbacks
  candidates.push(
    path.resolve(currentDir, '../../electron/database/migrations'),
    path.resolve(process.cwd(), 'electron', 'database', 'migrations')
  );

  for (const dir of candidates) {
    if (fs.existsSync(dir)) {
      return dir;
    }
  }

  return candidates[0];
}

/**
 * Calculates a SHA-256 checksum for migration SQL text.
 */
export function calculateChecksum(content: string): string {
  return crypto.createHash('sha256').update(content.trim(), 'utf8').digest('hex');
}

/**
 * Discovers and parses SQL migration files matching the pattern `NNN_name.sql`.
 * Results are sorted strictly ascending by version number and validated against sequence gaps.
 */
export function discoverMigrations(migrationsDir: string): MigrationDefinition[] {
  if (!fs.existsSync(migrationsDir)) {
    return [];
  }

  const entries = fs.readdirSync(migrationsDir, { withFileTypes: true });
  const migrationFilePattern = /^(\d+)_([a-zA-Z0-9_-]+)\.sql$/;
  const migrations: MigrationDefinition[] = [];
  const observedVersions = new Set<number>();

  for (const entry of entries) {
    if (!entry.isFile()) continue;

    const match = migrationFilePattern.exec(entry.name);
    if (!match) continue;

    const version = parseInt(match[1], 10);
    const name = match[2];

    if (observedVersions.has(version)) {
      throw new Error(`Duplicate migration version detected: ${version} in file ${entry.name}`);
    }
    observedVersions.add(version);

    const filepath = path.join(migrationsDir, entry.name);
    const sql = fs.readFileSync(filepath, 'utf8');
    const checksum = calculateChecksum(sql);

    migrations.push({
      version,
      name,
      filename: entry.name,
      filepath,
      sql,
      checksum,
    });
  }

  migrations.sort((a, b) => a.version - b.version);

  // Strict Sequential Gap Check (must be 1, 2, 3...)
  for (let i = 0; i < migrations.length; i++) {
    const expectedVersion = i + 1;
    if (migrations[i].version !== expectedVersion) {
      throw new MigrationSequenceGapError(
        expectedVersion,
        migrations[i].version,
        migrations[i].filename
      );
    }
  }

  return migrations;
}

/**
 * Retrieves the current PRAGMA user_version from the SQLite database.
 */
export function getCurrentSchemaVersion(db: Database.Database): number {
  const version = db.pragma('user_version', { simple: true });
  return typeof version === 'number' ? version : parseInt(String(version || '0'), 10);
}

/**
 * Initializes the `_migrations` tracking table if not present.
 */
export function ensureMigrationsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version INTEGER NOT NULL UNIQUE,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now')),
      checksum TEXT
    );
  `);
}

/**
 * Retrieves all applied migration records from `_migrations`.
 */
export function getAppliedMigrations(db: Database.Database): AppliedMigrationRecord[] {
  ensureMigrationsTable(db);
  const rows = db.prepare('SELECT id, version, name, applied_at, checksum FROM _migrations ORDER BY version ASC').all();
  return rows as AppliedMigrationRecord[];
}

/**
 * Creates a physical backup copy of the database before applying new migrations.
 */
export async function createPreMigrationBackup(
  db: Database.Database,
  backupDir?: string,
  prefix = 'backup_pre_migration'
): Promise<string | null> {
  const dbName = db.name;
  if (!dbName || dbName === ':memory:' || dbName === '') {
    return null;
  }

  if (!fs.existsSync(dbName)) {
    return null;
  }

  const stat = fs.statSync(dbName);
  if (stat.size === 0) {
    return null;
  }

  const targetDir = backupDir ? path.resolve(backupDir) : path.join(path.dirname(dbName), 'backups');
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFilename = `${prefix}_${timestamp}.db`;
  const backupPath = path.join(targetDir, backupFilename);

  await db.backup(backupPath);
  return backupPath;
}

/**
 * Runs pending database migrations transactionally and safely.
 */
export async function runMigrations(
  db: Database.Database,
  options?: MigrationOptions
): Promise<MigrationResult> {
  const log = options?.logger ?? (() => {});
  const migrationsDir = options?.migrationsDir ?? resolveDefaultMigrationsDir();
  const availableMigrations = discoverMigrations(migrationsDir);

  ensureMigrationsTable(db);
  const appliedRecords = getAppliedMigrations(db);

  // Validate previously applied migrations: verify file presence and matching checksums
  for (const applied of appliedRecords) {
    const diskMigration = availableMigrations.find((m) => m.version === applied.version);
    if (!diskMigration) {
      throw new MissingAppliedMigrationFileError(applied.version, applied.name);
    }
    const recordedChecksum = typeof applied.checksum === 'string' ? applied.checksum.trim() : '';
    const isValidSha256 = /^[a-f0-9]{64}$/i.test(recordedChecksum);
    if (!isValidSha256 || recordedChecksum.toLowerCase() !== diskMigration.checksum.toLowerCase()) {
      throw new MigrationChecksumMismatchError(
        applied.version,
        applied.name,
        recordedChecksum || '<empty>',
        diskMigration.checksum
      );
    }
  }

  const startingVersion = getCurrentSchemaVersion(db);
  const maxSupportedVersion =
    availableMigrations.length > 0 ? availableMigrations[availableMigrations.length - 1].version : 0;

  // Guard against future schema versions that this application code does not know about
  if (startingVersion > maxSupportedVersion) {
    throw new UnsupportedSchemaVersionError(startingVersion, maxSupportedVersion);
  }

  if (availableMigrations.length === 0) {
    return {
      success: true,
      appliedCount: 0,
      startingVersion,
      finalVersion: startingVersion,
      backupPath: null,
      appliedMigrations: [],
    };
  }

  const targetVersion = options?.targetVersion ?? maxSupportedVersion;
  const pendingMigrations = availableMigrations.filter(
    (m) => m.version > startingVersion && m.version <= targetVersion
  );

  // If already up-to-date, nothing to apply
  if (pendingMigrations.length === 0) {
    return {
      success: true,
      appliedCount: 0,
      startingVersion,
      finalVersion: startingVersion,
      backupPath: null,
      appliedMigrations: [],
    };
  }

  // Pre-migration integrity check
  const preIntegrity = checkDatabaseIntegrity(db);
  if (!preIntegrity.ok) {
    throw new Error(`Cannot run migrations: pre-migration database integrity check failed (${preIntegrity.result})`);
  }

  // Backup policy: mandatory before any migration on an existing database
  const dbName = db.name;
  const isDiskDb = Boolean(dbName && dbName !== ':memory:' && dbName !== '' && fs.existsSync(dbName));
  let hasUserTables = false;
  if (isDiskDb) {
    try {
      const userTableCount = (
        db
          .prepare(
            "SELECT COUNT(*) as count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_migrations'"
          )
          .get() as { count: number }
      )?.count ?? 0;
      hasUserTables = userTableCount > 0;
    } catch (queryError) {
      throw new MigrationBackupError(
        `Failed to inspect database tables for backup verification: ${queryError instanceof Error ? queryError.message : String(queryError)}. Migration aborted to prevent unbacked data loss.`,
        startingVersion,
        targetVersion,
        queryError
      );
    }
  }
  const isExistingNonEmptyDb =
    isDiskDb &&
    fs.statSync(dbName).size > 0 &&
    (startingVersion > 0 || appliedRecords.length > 0 || hasUserTables);

  let backupPath: string | null = null;
  if (!options?.skipBackup && isExistingNonEmptyDb) {
    try {
      backupPath = await createPreMigrationBackup(
        db,
        options?.backupDir,
        `pre_v${startingVersion}_to_v${targetVersion}`
      );
      if (!backupPath) {
        throw new MigrationBackupError(
          `Failed to create mandatory pre-migration backup for database at ${dbName}. Migration aborted.`,
          startingVersion,
          targetVersion
        );
      }
      log(`Pre-migration database backup created at: ${backupPath}`);
    } catch (backupError) {
      if (backupError instanceof MigrationBackupError) {
        throw backupError;
      }
      throw new MigrationBackupError(
        `Pre-migration backup failed: ${backupError instanceof Error ? backupError.message : String(backupError)}. Migration aborted.`,
        startingVersion,
        targetVersion,
        backupError
      );
    }
  }

  const appliedMigrations: { version: number; name: string; checksum: string }[] = [];

  for (const migration of pendingMigrations) {
    log(`Applying migration ${migration.version}: ${migration.name}...`);

    try {
      const executeTx = db.transaction(() => {
        db.exec(migration.sql);

        // Atomic Rollback Guarantee: verify integrity INSIDE the transaction before commit
        const postIntegrity = checkDatabaseIntegrity(db);
        if (!postIntegrity.ok) {
          throw new Error(
            `Post-migration integrity check failed inside transaction for migration ${migration.version}: ${postIntegrity.result}`
          );
        }

        // Foreign Key Integrity Check: verify all foreign key constraints before commit
        const fkViolations = db.pragma('foreign_key_check') as ForeignKeyViolation[];
        if (Array.isArray(fkViolations) && fkViolations.length > 0) {
          throw new MigrationForeignKeyViolationError(migration.version, fkViolations);
        }

        const insertStmt = db.prepare(
          'INSERT INTO _migrations (version, name, checksum) VALUES (?, ?, ?)'
        );
        insertStmt.run(migration.version, migration.name, migration.checksum);

        db.pragma(`user_version = ${migration.version}`);
      });

      executeTx();

      appliedMigrations.push({
        version: migration.version,
        name: migration.name,
        checksum: migration.checksum,
      });

      log(`Migration ${migration.version} successfully applied.`);
    } catch (error) {
      log(`ERROR applying migration ${migration.version} (${migration.name}): ${error}`);
      throw new MigrationError(
        `Migration ${migration.version} (${migration.name}) failed: ${error instanceof Error ? error.message : String(error)}`,
        migration.version,
        migration.name,
        backupPath,
        error
      );
    }
  }

  const finalVersion = getCurrentSchemaVersion(db);

  return {
    success: true,
    appliedCount: appliedMigrations.length,
    startingVersion,
    finalVersion,
    backupPath,
    appliedMigrations,
  };
}

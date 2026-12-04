import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export const DEFAULT_DB_NAME = 'mediashrink.db';

export interface DatabaseConfig {
  journalMode: 'WAL' | 'DELETE' | 'TRUNCATE' | 'PERSIST' | 'MEMORY' | 'OFF';
  foreignKeys: boolean;
  synchronous: 'NORMAL' | 'FULL' | 'OFF' | 'EXTRA';
  busyTimeoutMs: number;
}

export const PRODUCTION_DB_CONFIG: DatabaseConfig = {
  journalMode: 'WAL',
  foreignKeys: true,
  synchronous: 'NORMAL',
  busyTimeoutMs: 5000,
};

export interface DatabaseOptions {
  dbPath?: string;
  userDataPath?: string;
  readonly?: boolean;
  fileMustExist?: boolean;
  timeout?: number;
  verbose?: (message?: unknown, ...additionalArgs: unknown[]) => void;
}

export interface IntegrityCheckResult {
  ok: boolean;
  result: string;
}

export class DatabaseConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseConflictError';
  }
}

let activeDatabaseInstance: Database.Database | null = null;
let activeDatabaseOptions: DatabaseOptions | null = null;
let activeResolvedPath: string | null = null;

/**
 * Resolves the application user data directory safely across Electron and standalone Node/test runtimes.
 */
export function resolveUserDataPath(customUserDataPath?: string): string {
  if (customUserDataPath) {
    return path.resolve(customUserDataPath);
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron');
    if (electron && electron.app && typeof electron.app.getPath === 'function') {
      return electron.app.getPath('userData');
    }
  } catch {
    // Running outside of Electron runtime (e.g. Node test runner)
  }

  if (process.env.MEDIASHRINK_USER_DATA) {
    return path.resolve(process.env.MEDIASHRINK_USER_DATA);
  }

  return path.resolve(process.cwd(), '.userData');
}

/**
 * Resolves the absolute path for the SQLite database file.
 */
export function resolveDatabasePath(options?: { dbPath?: string; userDataPath?: string }): string {
  if (options?.dbPath) {
    if (options.dbPath === ':memory:') {
      return ':memory:';
    }
    return path.resolve(options.dbPath);
  }

  const userDataDir = resolveUserDataPath(options?.userDataPath);
  return path.join(userDataDir, DEFAULT_DB_NAME);
}

/**
 * Opens a SQLite database connection with strict production pragmas:
 * - WAL mode (for disk databases)
 * - foreign_keys = ON
 * - synchronous = NORMAL
 * - busy_timeout = 5000ms
 */
export function openDatabase(options?: DatabaseOptions): Database.Database {
  const targetPath = resolveDatabasePath(options);

  if (targetPath !== ':memory:') {
    const parentDir = path.dirname(targetPath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }
  }

  const db = new Database(targetPath, {
    readonly: options?.readonly ?? false,
    fileMustExist: options?.fileMustExist ?? false,
    timeout: options?.timeout ?? PRODUCTION_DB_CONFIG.busyTimeoutMs,
    verbose: options?.verbose,
  });

  // Apply core performance and integrity pragmas
  db.pragma(`busy_timeout = ${PRODUCTION_DB_CONFIG.busyTimeoutMs}`);
  db.pragma(`foreign_keys = ${PRODUCTION_DB_CONFIG.foreignKeys ? 'ON' : 'OFF'}`);
  db.pragma(`synchronous = ${PRODUCTION_DB_CONFIG.synchronous}`);

  if (targetPath !== ':memory:' && !options?.readonly) {
    const currentJournal = db.pragma('journal_mode = WAL', { simple: true });
    if (String(currentJournal).toLowerCase() !== 'wal') {
      throw new Error(`Failed to enable WAL mode on database at ${targetPath}. Current mode: ${currentJournal}`);
    }
  }

  return db;
}

/**
 * Executes a SQLite PRAGMA integrity_check to verify database file consistency.
 */
export function checkDatabaseIntegrity(db: Database.Database): IntegrityCheckResult {
  try {
    const rawResult = db.pragma('integrity_check', { simple: true });
    const resultStr = String(rawResult ?? '');
    return {
      ok: resultStr.toLowerCase() === 'ok',
      result: resultStr,
    };
  } catch (error) {
    return {
      ok: false,
      result: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Initializes and caches the singleton database instance.
 * Rejects with DatabaseConflictError if called with conflicting options while an active connection is already open.
 */
export function initDatabase(options?: DatabaseOptions): Database.Database {
  const requestedPath = resolveDatabasePath(options);

  if (activeDatabaseInstance && activeDatabaseInstance.open) {
    // Check if configuration matches the open instance
    const pathMatches = activeResolvedPath === requestedPath;
    const currentReadonly = activeDatabaseOptions?.readonly ?? false;
    const requestedReadonly = options?.readonly ?? false;
    const readonlyMatches = currentReadonly === requestedReadonly;

    const currentFileMustExist = activeDatabaseOptions?.fileMustExist ?? false;
    const requestedFileMustExist = options?.fileMustExist ?? false;
    const fileMustExistMatches = currentFileMustExist === requestedFileMustExist;

    const currentTimeout = activeDatabaseOptions?.timeout ?? PRODUCTION_DB_CONFIG.busyTimeoutMs;
    const requestedTimeout = options?.timeout ?? PRODUCTION_DB_CONFIG.busyTimeoutMs;
    const timeoutMatches = currentTimeout === requestedTimeout;

    if (!pathMatches || !readonlyMatches || !fileMustExistMatches || !timeoutMatches) {
      throw new DatabaseConflictError(
        `Cannot reinitialize database with different options while an active connection is open. Current: ${activeResolvedPath} (readonly: ${currentReadonly}, fileMustExist: ${currentFileMustExist}, timeout: ${currentTimeout}), Requested: ${requestedPath} (readonly: ${requestedReadonly}, fileMustExist: ${requestedFileMustExist}, timeout: ${requestedTimeout}). Call closeDatabase() first.`
      );
    }
    return activeDatabaseInstance;
  }

  activeDatabaseInstance = openDatabase(options);
  activeDatabaseOptions = options ? { ...options } : {};
  activeResolvedPath = requestedPath;
  return activeDatabaseInstance;
}

/**
 * Retrieves the currently active singleton database instance.
 * Throws if the database has not been initialized.
 */
export function getDatabase(): Database.Database {
  if (!activeDatabaseInstance || !activeDatabaseInstance.open) {
    throw new Error('Database is not initialized. Call initDatabase() first.');
  }
  return activeDatabaseInstance;
}

/**
 * Closes the active database connection and clears the singleton reference.
 */
export function closeDatabase(): void {
  if (activeDatabaseInstance) {
    try {
      if (activeDatabaseInstance.open) {
        activeDatabaseInstance.close();
      }
    } finally {
      activeDatabaseInstance = null;
      activeDatabaseOptions = null;
      activeResolvedPath = null;
    }
  }
}

/**
 * Checks whether the singleton database connection is currently open.
 */
export function isDatabaseOpen(): boolean {
  return activeDatabaseInstance !== null && activeDatabaseInstance.open;
}

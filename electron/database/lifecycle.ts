/**
 * MediaShrink Studio — Database Lifecycle Manager
 * Stage: S-06-05 / Step 2.2
 *
 * Centralizes the lifecycle of the SQLite database connection, automated migrations,
 * repository composition (dependency injection), and atomic transaction coordination
 * for the Electron Main Process.
 *
 * Provides a strict Fail-Closed Readiness Gate:
 * - Repositories and coordinator are inaccessible until all migrations complete successfully.
 * - Any initialization failure immediately aborts, closes the database connection, and cleans up state.
 * - Shutdown executes a safe WAL checkpoint and cleanly closes database handles without leaks.
 */

import type Database from 'better-sqlite3';
import {
  closeDatabase,
  initDatabase,
  isDatabaseOpen,
  type DatabaseOptions,
} from './db.js';
import {
  runMigrations,
  type MigrationOptions,
  type MigrationResult,
} from './migrationRunner.js';
import { SettingsRepository } from './repositories/SettingsRepository.js';
import { BatchesRepository } from './repositories/BatchesRepository.js';
import { JobItemsRepository } from './repositories/JobItemsRepository.js';
import { BatchTransactionCoordinator } from './repositories/BatchTransactionCoordinator.js';

export class DatabaseNotReadyError extends Error {
  constructor(message = 'Database lifecycle is not initialized. Await databaseLifecycle.initialize() first.') {
    super(message);
    this.name = 'DatabaseNotReadyError';
  }
}

export interface RepositoryContainer {
  settings: SettingsRepository;
  batches: BatchesRepository;
  jobItems: JobItemsRepository;
}

export interface DatabaseLifecycleOptions {
  database?: DatabaseOptions;
  migrations?: MigrationOptions;
}

export class DatabaseLifecycleManager {
  private ready = false;
  private initializing = false;
  private db: Database.Database | null = null;
  private repositories: RepositoryContainer | null = null;
  private coordinator: BatchTransactionCoordinator | null = null;
  private migrationResult: MigrationResult | null = null;

  /**
   * Returns true only when the database is open, all migrations have completed successfully,
   * and the repository container is ready for production use.
   */
  public isReady(): boolean {
    return this.ready && this.db !== null && this.db.open === true;
  }

  /**
   * Initializes the database subsystem:
   * 1. Opens the SQLite database connection with strict production pragmas (WAL, foreign_keys, busy_timeout).
   * 2. Automatically executes all pending migrations via MigrationRunner.
   * 3. Verifies schema integrity and migration success.
   * 4. Instantiates repository singletons sharing the single database connection.
   * 5. Instantiates the BatchTransactionCoordinator sharing the same connection.
   * 6. Marks the readiness gate as true.
   *
   * If any step fails, the system immediately fails closed: readiness remains false,
   * any open database handle is closed, state is cleared, and the original error is re-thrown.
   */
  public async initialize(options?: DatabaseLifecycleOptions): Promise<void> {
    if (this.isReady()) {
      return;
    }

    if (this.initializing) {
      throw new Error('DatabaseLifecycleManager is already in the process of initializing.');
    }

    this.initializing = true;

    try {
      // 1. Open database connection using singleton manager
      const db = initDatabase(options?.database);
      this.db = db;

      // 2. Run migrations automatically before any access is granted
      const migrationResult = await runMigrations(db, options?.migrations);
      if (!migrationResult.success) {
        throw new Error('Database migration runner failed to report success.');
      }
      this.migrationResult = migrationResult;

      // 3. Compose repositories with dependency injection over the shared connection
      const settingsRepo = new SettingsRepository(db);
      const batchesRepo = new BatchesRepository(db);
      const jobItemsRepo = new JobItemsRepository(db);

      this.repositories = {
        settings: settingsRepo,
        batches: batchesRepo,
        jobItems: jobItemsRepo,
      };

      // 4. Compose atomic transaction coordinator over the shared connection
      this.coordinator = new BatchTransactionCoordinator(db);

      // 5. System is officially ready
      this.ready = true;
    } catch (error) {
      // Fail-closed teardown: ensure state is reset and connection is closed
      this.ready = false;
      this.repositories = null;
      this.coordinator = null;
      this.migrationResult = null;

      try {
        closeDatabase();
      } catch {
        // Suppress secondary close errors during failure cleanup
      }
      this.db = null;

      throw error;
    } finally {
      this.initializing = false;
    }
  }

  /**
   * Retrieves the singleton repository container.
   * Throws DatabaseNotReadyError if called before initialize() completes.
   */
  public getRepositories(): RepositoryContainer {
    if (!this.isReady() || !this.repositories) {
      throw new DatabaseNotReadyError(
        'Database lifecycle is not ready. You must await databaseLifecycle.initialize() before accessing repositories.'
      );
    }
    return this.repositories;
  }

  /**
   * Retrieves the atomic batch transaction coordinator.
   * Throws DatabaseNotReadyError if called before initialize() completes.
   */
  public getCoordinator(): BatchTransactionCoordinator {
    if (!this.isReady() || !this.coordinator) {
      throw new DatabaseNotReadyError(
        'Database lifecycle is not ready. You must await databaseLifecycle.initialize() before accessing coordinator.'
      );
    }
    return this.coordinator;
  }

  /**
   * Retrieves the active database connection.
   * Throws DatabaseNotReadyError if called before initialize() completes.
   */
  public getDatabase(): Database.Database {
    if (!this.isReady() || !this.db) {
      throw new DatabaseNotReadyError(
        'Database lifecycle is not ready. You must await databaseLifecycle.initialize() before accessing database.'
      );
    }
    return this.db;
  }

  /**
   * Retrieves the result of the migration execution from the last successful initialization.
   */
  public getMigrationResult(): MigrationResult | null {
    return this.migrationResult;
  }

  /**
   * Gracefully shuts down the database lifecycle:
   * 1. Marks readiness as false immediately to block new operations.
   * 2. Executes a WAL checkpoint (TRUNCATE) on disk databases to merge journals cleanly.
   * 3. Closes the SQLite connection and clears the singleton instance.
   *
   * Idempotent and safe to invoke multiple times or when never initialized.
   */
  public async shutdown(): Promise<void> {
    this.ready = false;
    this.initializing = false;

    const currentDb = this.db;
    this.repositories = null;
    this.coordinator = null;
    this.migrationResult = null;
    this.db = null;

    if (!currentDb || !currentDb.open) {
      try {
        closeDatabase();
      } catch {
        // ignore
      }
      return;
    }

    try {
      // Execute WAL checkpoint on disk databases
      if (currentDb.name && currentDb.name !== ':memory:' && currentDb.name !== '') {
        try {
          currentDb.pragma('wal_checkpoint(TRUNCATE)');
        } catch {
          // Suppress checkpoint error during shutdown
        }
      }
    } finally {
      closeDatabase();
    }
  }
}

/**
 * Global singleton instance for production Electron lifecycle.
 */
export const databaseLifecycle = new DatabaseLifecycleManager();
export const DatabaseLifecycle = DatabaseLifecycleManager;

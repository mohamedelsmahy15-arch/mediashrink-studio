/**
 * MediaShrink Studio — Settings Repository
 * Stage: S-06-04-B
 *
 * Encapsulates all data access and domain logic for application settings.
 * Manages the singleton row (id = 1) in the `settings` table.
 */

import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import {
  isForbiddenSystemDirectory,
  validateSafeOutputDirectory,
} from '../../services/pathSecurity.js';
import {
  AppLanguage,
  DatabaseConstraintViolationError,
  RepositoryValidationError,
  SettingsRecord,
  SettingsRow,
  UpdateSettingsInput,
} from '../types.js';

export const DEFAULT_SETTINGS: Omit<SettingsRecord, 'id' | 'createdAt' | 'updatedAt'> = {
  language: 'ar',
  outputDirectory: '',
  namingSuffix: '_optimized',
  defaultQuality: 82,
  preserveColorProfile: true,
  stripGpsMetadata: true,
  maxFileSizeBytes: 104857600, // 100 MB
  maxDimensionPixels: 16000,
  maxZipDepth: 1,
  workersCount: 4,
  telemetryOptIn: false,
};

function mapRowToRecord(row: SettingsRow): SettingsRecord {
  return {
    id: 1,
    language: row.language,
    outputDirectory: row.output_directory,
    namingSuffix: row.naming_suffix,
    defaultQuality: row.default_quality,
    preserveColorProfile: Boolean(row.preserve_color_profile),
    stripGpsMetadata: Boolean(row.strip_gps_metadata),
    maxFileSizeBytes: row.max_file_size_bytes,
    maxDimensionPixels: row.max_dimension_pixels,
    maxZipDepth: row.max_zip_depth,
    workersCount: row.workers_count,
    telemetryOptIn: Boolean(row.telemetry_opt_in),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SettingsRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Retrieves the current application settings.
   * If no settings record exists in the database, automatically inserts and returns the default settings.
   */
  public getSettings(): SettingsRecord {
    const row = this.db.prepare('SELECT * FROM settings WHERE id = 1').get() as SettingsRow | undefined;
    if (row) {
      return mapRowToRecord(row);
    }

    const now = Date.now();
    const insertSql = `
      INSERT INTO settings (
        id,
        language,
        output_directory,
        naming_suffix,
        default_quality,
        preserve_color_profile,
        strip_gps_metadata,
        max_file_size_bytes,
        max_dimension_pixels,
        max_zip_depth,
        workers_count,
        telemetry_opt_in,
        created_at,
        updated_at
      ) VALUES (
        1,
        @language,
        @output_directory,
        @naming_suffix,
        @default_quality,
        @preserve_color_profile,
        @strip_gps_metadata,
        @max_file_size_bytes,
        @max_dimension_pixels,
        @max_zip_depth,
        @workers_count,
        @telemetry_opt_in,
        @created_at,
        @updated_at
      )
    `;

    try {
      this.db.prepare(insertSql).run({
        language: DEFAULT_SETTINGS.language,
        output_directory: DEFAULT_SETTINGS.outputDirectory,
        naming_suffix: DEFAULT_SETTINGS.namingSuffix,
        default_quality: DEFAULT_SETTINGS.defaultQuality,
        preserve_color_profile: DEFAULT_SETTINGS.preserveColorProfile ? 1 : 0,
        strip_gps_metadata: DEFAULT_SETTINGS.stripGpsMetadata ? 1 : 0,
        max_file_size_bytes: DEFAULT_SETTINGS.maxFileSizeBytes,
        max_dimension_pixels: DEFAULT_SETTINGS.maxDimensionPixels,
        max_zip_depth: DEFAULT_SETTINGS.maxZipDepth,
        workers_count: DEFAULT_SETTINGS.workersCount,
        telemetry_opt_in: DEFAULT_SETTINGS.telemetryOptIn ? 1 : 0,
        created_at: now,
        updated_at: now,
      });
    } catch (error) {
      const existing = this.db.prepare('SELECT * FROM settings WHERE id = 1').get() as SettingsRow | undefined;
      if (existing) {
        return mapRowToRecord(existing);
      }
      throw new DatabaseConstraintViolationError(
        'Settings',
        error instanceof Error ? error.message : String(error),
        error
      );
    }

    const created = this.db.prepare('SELECT * FROM settings WHERE id = 1').get() as SettingsRow;
    return mapRowToRecord(created);
  }

  /**
   * Validates partial settings input according to schema constraints.
   */
  private validateUpdates(updates: UpdateSettingsInput): void {
    if (updates.language !== undefined) {
      if (updates.language !== 'ar' && updates.language !== 'en') {
        throw new RepositoryValidationError(
          'Settings',
          'language',
          'Language must be either "ar" or "en"',
          updates.language
        );
      }
    }

    if (updates.outputDirectory !== undefined) {
      if (typeof updates.outputDirectory !== 'string') {
        throw new RepositoryValidationError(
          'Settings',
          'outputDirectory',
          'Output directory must be a string',
          updates.outputDirectory
        );
      }
    }

    if (updates.namingSuffix !== undefined) {
      if (typeof updates.namingSuffix !== 'string') {
        throw new RepositoryValidationError(
          'Settings',
          'namingSuffix',
          'Naming suffix must be a string',
          updates.namingSuffix
        );
      }
    }

    if (updates.defaultQuality !== undefined) {
      if (
        typeof updates.defaultQuality !== 'number' ||
        !Number.isInteger(updates.defaultQuality) ||
        updates.defaultQuality < 10 ||
        updates.defaultQuality > 100
      ) {
        throw new RepositoryValidationError(
          'Settings',
          'defaultQuality',
          'Default quality must be an integer between 10 and 100',
          updates.defaultQuality
        );
      }
    }

    if (updates.preserveColorProfile !== undefined) {
      if (typeof updates.preserveColorProfile !== 'boolean') {
        throw new RepositoryValidationError(
          'Settings',
          'preserveColorProfile',
          'preserveColorProfile must be a boolean',
          updates.preserveColorProfile
        );
      }
    }

    if (updates.stripGpsMetadata !== undefined) {
      if (typeof updates.stripGpsMetadata !== 'boolean') {
        throw new RepositoryValidationError(
          'Settings',
          'stripGpsMetadata',
          'stripGpsMetadata must be a boolean',
          updates.stripGpsMetadata
        );
      }
    }

    if (updates.maxFileSizeBytes !== undefined) {
      if (
        typeof updates.maxFileSizeBytes !== 'number' ||
        !Number.isInteger(updates.maxFileSizeBytes) ||
        updates.maxFileSizeBytes <= 0
      ) {
        throw new RepositoryValidationError(
          'Settings',
          'maxFileSizeBytes',
          'maxFileSizeBytes must be a positive integer',
          updates.maxFileSizeBytes
        );
      }
    }

    if (updates.maxDimensionPixels !== undefined) {
      if (
        typeof updates.maxDimensionPixels !== 'number' ||
        !Number.isInteger(updates.maxDimensionPixels) ||
        updates.maxDimensionPixels <= 0
      ) {
        throw new RepositoryValidationError(
          'Settings',
          'maxDimensionPixels',
          'maxDimensionPixels must be a positive integer',
          updates.maxDimensionPixels
        );
      }
    }

    if (updates.maxZipDepth !== undefined) {
      if (
        typeof updates.maxZipDepth !== 'number' ||
        !Number.isInteger(updates.maxZipDepth) ||
        updates.maxZipDepth < 1
      ) {
        throw new RepositoryValidationError(
          'Settings',
          'maxZipDepth',
          'maxZipDepth must be an integer >= 1',
          updates.maxZipDepth
        );
      }
    }

    if (updates.workersCount !== undefined) {
      if (
        typeof updates.workersCount !== 'number' ||
        !Number.isInteger(updates.workersCount) ||
        updates.workersCount < 1 ||
        updates.workersCount > 16
      ) {
        throw new RepositoryValidationError(
          'Settings',
          'workersCount',
          'workersCount must be an integer between 1 and 16',
          updates.workersCount
        );
      }
    }

    if (updates.telemetryOptIn !== undefined) {
      if (typeof updates.telemetryOptIn !== 'boolean') {
        throw new RepositoryValidationError(
          'Settings',
          'telemetryOptIn',
          'telemetryOptIn must be a boolean',
          updates.telemetryOptIn
        );
      }
    }
  }

  /**
   * Partially updates application settings.
   * Validates all incoming values and updates the `updated_at` timestamp.
   */
  public updateSettings(updates: UpdateSettingsInput): SettingsRecord {
    this.validateUpdates(updates);

    // Ensure initial record exists
    this.getSettings();

    const setClauses: string[] = [];
    const params: Record<string, unknown> = { id: 1 };

    if (updates.language !== undefined) {
      setClauses.push('language = @language');
      params.language = updates.language;
    }
    if (updates.outputDirectory !== undefined) {
      setClauses.push('output_directory = @output_directory');
      params.output_directory = updates.outputDirectory;
    }
    if (updates.namingSuffix !== undefined) {
      setClauses.push('naming_suffix = @naming_suffix');
      params.naming_suffix = updates.namingSuffix;
    }
    if (updates.defaultQuality !== undefined) {
      setClauses.push('default_quality = @default_quality');
      params.default_quality = updates.defaultQuality;
    }
    if (updates.preserveColorProfile !== undefined) {
      setClauses.push('preserve_color_profile = @preserve_color_profile');
      params.preserve_color_profile = updates.preserveColorProfile ? 1 : 0;
    }
    if (updates.stripGpsMetadata !== undefined) {
      setClauses.push('strip_gps_metadata = @strip_gps_metadata');
      params.strip_gps_metadata = updates.stripGpsMetadata ? 1 : 0;
    }
    if (updates.maxFileSizeBytes !== undefined) {
      setClauses.push('max_file_size_bytes = @max_file_size_bytes');
      params.max_file_size_bytes = updates.maxFileSizeBytes;
    }
    if (updates.maxDimensionPixels !== undefined) {
      setClauses.push('max_dimension_pixels = @max_dimension_pixels');
      params.max_dimension_pixels = updates.maxDimensionPixels;
    }
    if (updates.maxZipDepth !== undefined) {
      setClauses.push('max_zip_depth = @max_zip_depth');
      params.max_zip_depth = updates.maxZipDepth;
    }
    if (updates.workersCount !== undefined) {
      setClauses.push('workers_count = @workers_count');
      params.workers_count = updates.workersCount;
    }
    if (updates.telemetryOptIn !== undefined) {
      setClauses.push('telemetry_opt_in = @telemetry_opt_in');
      params.telemetry_opt_in = updates.telemetryOptIn ? 1 : 0;
    }

    if (setClauses.length === 0) {
      return this.getSettings();
    }

    const now = Date.now();
    setClauses.push('updated_at = @updated_at');
    params.updated_at = now;

    const sql = `UPDATE settings SET ${setClauses.join(', ')} WHERE id = @id`;

    try {
      this.db.prepare(sql).run(params);
    } catch (error) {
      throw new DatabaseConstraintViolationError(
        'Settings',
        error instanceof Error ? error.message : String(error),
        error
      );
    }

    return this.getSettings();
  }

  /**
   * Resets all settings to their approved defaults while preserving record identity.
   */
  public resetSettings(): SettingsRecord {
    this.getSettings(); // Ensure row exists
    const now = Date.now();

    const sql = `
      UPDATE settings SET
        language = @language,
        output_directory = @output_directory,
        naming_suffix = @naming_suffix,
        default_quality = @default_quality,
        preserve_color_profile = @preserve_color_profile,
        strip_gps_metadata = @strip_gps_metadata,
        max_file_size_bytes = @max_file_size_bytes,
        max_dimension_pixels = @max_dimension_pixels,
        max_zip_depth = @max_zip_depth,
        workers_count = @workers_count,
        telemetry_opt_in = @telemetry_opt_in,
        updated_at = @updated_at
      WHERE id = 1
    `;

    try {
      this.db.prepare(sql).run({
        language: DEFAULT_SETTINGS.language,
        output_directory: DEFAULT_SETTINGS.outputDirectory,
        naming_suffix: DEFAULT_SETTINGS.namingSuffix,
        default_quality: DEFAULT_SETTINGS.defaultQuality,
        preserve_color_profile: DEFAULT_SETTINGS.preserveColorProfile ? 1 : 0,
        strip_gps_metadata: DEFAULT_SETTINGS.stripGpsMetadata ? 1 : 0,
        max_file_size_bytes: DEFAULT_SETTINGS.maxFileSizeBytes,
        max_dimension_pixels: DEFAULT_SETTINGS.maxDimensionPixels,
        max_zip_depth: DEFAULT_SETTINGS.maxZipDepth,
        workers_count: DEFAULT_SETTINGS.workersCount,
        telemetry_opt_in: DEFAULT_SETTINGS.telemetryOptIn ? 1 : 0,
        updated_at: now,
      });
    } catch (error) {
      throw new DatabaseConstraintViolationError(
        'Settings',
        error instanceof Error ? error.message : String(error),
        error
      );
    }

    return this.getSettings();
  }

  /**
   * Ensures first-run Desktop settings have a real, safe, existing outputDirectory
   * inside the user's Pictures folder when SQLite currently stores an empty string.
   */
  public ensureDefaultOutputDirectory(basePicturesDir: string): SettingsRecord {
    const current = this.getSettings();
    if (current.outputDirectory && current.outputDirectory.trim().length > 0) {
      return current;
    }

    if (typeof basePicturesDir !== 'string' || basePicturesDir.trim().length === 0) {
      return current;
    }

    const candidateDir = path.join(path.resolve(basePicturesDir.trim()), 'MediaShrink-Output');
    const validatedDir = validateSafeOutputDirectory(candidateDir);
    if (isForbiddenSystemDirectory(validatedDir)) {
      throw new RepositoryValidationError(
        'Settings',
        'outputDirectory',
        'Default output directory cannot be a forbidden system directory',
        validatedDir
      );
    }

    if (!fs.existsSync(validatedDir)) {
      fs.mkdirSync(validatedDir, { recursive: true });
    }

    return this.updateSettings({ outputDirectory: validatedDir });
  }
}

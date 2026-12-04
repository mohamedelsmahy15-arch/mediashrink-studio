-- MediaShrink Studio — Migration 002: Align Schema to S-06-01 Blueprint
-- Stage: S-06-03 Corrective Implementation
-- Upgrades tables from 001_initial_schema to exact S-06-01 architectural specification while preserving data

-- ============================================================================
-- 1. Upgrade settings Table
-- ============================================================================
CREATE TABLE settings_new (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  language TEXT NOT NULL DEFAULT 'ar' CHECK (language IN ('ar', 'en')),
  output_directory TEXT NOT NULL DEFAULT '',
  naming_suffix TEXT NOT NULL DEFAULT '_optimized',
  default_quality INTEGER NOT NULL DEFAULT 82 CHECK (default_quality BETWEEN 10 AND 100),
  preserve_color_profile INTEGER NOT NULL DEFAULT 1 CHECK (preserve_color_profile IN (0, 1)),
  strip_gps_metadata INTEGER NOT NULL DEFAULT 1 CHECK (strip_gps_metadata IN (0, 1)),
  max_file_size_bytes INTEGER NOT NULL DEFAULT 104857600 CHECK (max_file_size_bytes > 0),
  max_dimension_pixels INTEGER NOT NULL DEFAULT 16000 CHECK (max_dimension_pixels > 0),
  max_zip_depth INTEGER NOT NULL DEFAULT 1 CHECK (max_zip_depth >= 1),
  workers_count INTEGER NOT NULL DEFAULT 4 CHECK (workers_count BETWEEN 1 AND 16),
  telemetry_opt_in INTEGER NOT NULL DEFAULT 0 CHECK (telemetry_opt_in IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO settings_new (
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
)
SELECT
  id,
  language,
  COALESCE(output_directory, ''),
  '_optimized',
  default_quality,
  preserve_color_profile,
  strip_gps_metadata,
  104857600,
  16000,
  1,
  4,
  0,
  COALESCE(CAST((strftime('%s', created_at) * 1000) AS INTEGER), CAST((strftime('%s', 'now') * 1000) AS INTEGER)),
  COALESCE(CAST((strftime('%s', updated_at) * 1000) AS INTEGER), CAST((strftime('%s', 'now') * 1000) AS INTEGER))
FROM settings;

DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;

-- ============================================================================
-- 2. Upgrade batches Table
-- ============================================================================
CREATE TABLE batches_new (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'partial', 'cancelled', 'failed')),
  source_type TEXT NOT NULL DEFAULT 'files' CHECK (source_type IN ('files', 'folder', 'zip')),
  output_directory TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'smart_auto' CHECK (mode IN ('smart_auto', 'balanced', 'best_quality', 'smallest_size', 'custom_target')),
  target_format TEXT NOT NULL DEFAULT 'auto' CHECK (target_format IN ('auto', 'webp', 'avif', 'png', 'jpeg', 'website_ready')),
  total_items INTEGER NOT NULL DEFAULT 0 CHECK (total_items >= 0),
  completed_items INTEGER NOT NULL DEFAULT 0 CHECK (completed_items >= 0),
  failed_items INTEGER NOT NULL DEFAULT 0 CHECK (failed_items >= 0),
  skipped_items INTEGER NOT NULL DEFAULT 0 CHECK (skipped_items >= 0),
  total_original_bytes INTEGER NOT NULL DEFAULT 0 CHECK (total_original_bytes >= 0),
  total_output_bytes INTEGER NOT NULL DEFAULT 0 CHECK (total_output_bytes >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
);

INSERT INTO batches_new (
  id,
  name,
  status,
  source_type,
  output_directory,
  mode,
  target_format,
  total_items,
  completed_items,
  failed_items,
  skipped_items,
  total_original_bytes,
  total_output_bytes,
  created_at,
  updated_at,
  completed_at
)
SELECT
  id,
  'Batch ' || id,
  status,
  CASE
    WHEN source_type = 'images' THEN 'files'
    ELSE source_type
  END,
  output_directory,
  'smart_auto',
  'auto',
  total_items,
  completed_items,
  failed_items,
  0,
  total_original_bytes,
  total_output_bytes,
  COALESCE(CAST((strftime('%s', created_at) * 1000) AS INTEGER), CAST((strftime('%s', 'now') * 1000) AS INTEGER)),
  COALESCE(CAST((strftime('%s', updated_at) * 1000) AS INTEGER), CAST((strftime('%s', 'now') * 1000) AS INTEGER)),
  CASE
    WHEN status = 'completed' THEN COALESCE(CAST((strftime('%s', updated_at) * 1000) AS INTEGER), CAST((strftime('%s', 'now') * 1000) AS INTEGER))
    ELSE NULL
  END
FROM batches;

-- ============================================================================
-- 3. Upgrade job_items Table
-- ============================================================================
CREATE TABLE job_items_new (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batches_new(id) ON DELETE CASCADE,
  source_path TEXT NOT NULL,
  output_path TEXT,
  temp_path TEXT,
  file_name TEXT NOT NULL,
  original_size INTEGER NOT NULL CHECK (original_size >= 0),
  output_size INTEGER CHECK (output_size IS NULL OR output_size >= 0),
  original_format TEXT NOT NULL,
  output_format TEXT,
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  output_width INTEGER CHECK (output_width IS NULL OR output_width > 0),
  output_height INTEGER CHECK (output_height IS NULL OR output_height > 0),
  has_alpha INTEGER NOT NULL DEFAULT 0 CHECK (has_alpha IN (0, 1)),
  has_gps INTEGER NOT NULL DEFAULT 0 CHECK (has_gps IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'analyzing', 'ready', 'processing', 'done', 'skipped', 'failed', 'cancelled')),
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO job_items_new (
  id,
  batch_id,
  source_path,
  output_path,
  temp_path,
  file_name,
  original_size,
  output_size,
  original_format,
  output_format,
  width,
  height,
  output_width,
  output_height,
  has_alpha,
  has_gps,
  status,
  error_message,
  created_at,
  updated_at
)
SELECT
  id,
  batch_id,
  input_path,
  output_path,
  NULL,
  COALESCE(
    NULLIF(replace(input_path, rtrim(input_path, replace(replace(input_path, '\', '/'), '/', '')), ''), ''),
    input_path
  ),
  original_size_bytes,
  output_size_bytes,
  'auto',
  NULL,
  NULL,
  NULL,
  NULL,
  NULL,
  0,
  0,
  CASE
    WHEN status = 'completed' THEN 'done'
    ELSE status
  END,
  error_message,
  COALESCE(CAST((strftime('%s', created_at) * 1000) AS INTEGER), CAST((strftime('%s', 'now') * 1000) AS INTEGER)),
  COALESCE(CAST((strftime('%s', updated_at) * 1000) AS INTEGER), CAST((strftime('%s', 'now') * 1000) AS INTEGER))
FROM job_items;

-- Drop old child then parent
DROP TABLE job_items;
DROP TABLE batches;

-- Rename new parent then child
ALTER TABLE batches_new RENAME TO batches;
ALTER TABLE job_items_new RENAME TO job_items;

-- ============================================================================
-- 4. Rebuild Performance Indexes to Match S-06-01
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_batches_status ON batches(status);
CREATE INDEX IF NOT EXISTS idx_batches_created_at ON batches(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_items_batch_id ON job_items(batch_id);
CREATE INDEX IF NOT EXISTS idx_job_items_status ON job_items(status);
CREATE INDEX IF NOT EXISTS idx_job_items_batch_status ON job_items(batch_id, status);

/**
 * MediaShrink Studio — Batches Service
 * Stage: S-07-A.4 / Gate G2
 *
 * Dedicated frontend service layer for managing batches and querying global stats
 * via the secure Electron Preload Bridge (`window.mediashrinkAPI.batches`).
 *
 * Responsibilities:
 * 1. Checks whether the application is running in an Electron desktop environment.
 * 2. Fetches persistent global batch statistics from SQLite via IPC (fetchGlobalStats).
 * 3. Fetches filtered and sorted batch history records (fetchBatches).
 * 4. Fetches full batch details including item records (fetchBatchWithItems).
 * 5. Provides human-readable byte, savings, and timestamp formatters for the UI.
 * 6. Explicitly prevents Web Preview mode from claiming mock data exists in SQLite.
 * 7. Standardized IpcResult propagation preserving original error codes and details.
 */

import type {
  BatchFilter,
  BatchRecord,
  BatchWithItems,
  GlobalBatchStats,
  IpcResult,
} from '../../shared/contracts';
import { isDesktopEnvironment } from './settingsService';

export const EMPTY_STATS: GlobalBatchStats = {
  totalBatches: 0,
  totalItems: 0,
  totalCompletedItems: 0,
  totalFailedItems: 0,
  totalOriginalBytes: 0,
  totalOutputBytes: 0,
  totalSavedBytes: 0,
};

/**
 * Formats a byte count into a clean, human-readable string (B, KB, MB, GB).
 */
export function formatBytes(bytes: number): string {
  if (typeof bytes !== 'number' || isNaN(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let unitIndex = 0;

  while (val >= 1024 && unitIndex < units.length - 1) {
    val /= 1024;
    unitIndex++;
  }

  // If decimal part exists, format up to 2 decimal places cleanly
  const formatted = val % 1 === 0 ? val.toString() : val.toFixed(1);
  return `${formatted} ${units[unitIndex]}`;
}

/**
 * Formats savings between original and output bytes.
 * Returns e.g. "−11.2 MB (−75%)" or "0 B (0%)".
 */
export function formatSavings(originalBytes: number, outputBytes: number): {
  savedBytes: number;
  savedLabel: string;
  percent: number;
  percentLabel: string;
} {
  const orig = Math.max(0, originalBytes || 0);
  const out = Math.max(0, outputBytes || 0);
  const diff = orig - out;

  if (orig === 0 || diff <= 0) {
    return {
      savedBytes: 0,
      savedLabel: '0 B',
      percent: 0,
      percentLabel: '0%',
    };
  }

  const percent = Math.round((diff / orig) * 100);
  return {
    savedBytes: diff,
    savedLabel: `−${formatBytes(diff)}`,
    percent,
    percentLabel: `−${percent}%`,
  };
}

/**
 * Formats a Unix timestamp (ms) into a clean localized date string.
 */
export function formatTimestamp(timestampMs: number, locale: 'ar' | 'en'): string {
  if (!timestampMs || isNaN(timestampMs) || timestampMs <= 0) {
    return '';
  }
  try {
    const d = new Date(timestampMs);
    return d.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

/**
 * Fetches global cumulative optimization statistics from SQLite.
 */
export async function fetchGlobalStats(): Promise<IpcResult<GlobalBatchStats>> {
  if (!isDesktopEnvironment()) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Cannot fetch batch stats: Electron desktop bridge is unavailable (Web Preview mode).',
      },
    };
  }

  try {
    return await window.mediashrinkAPI!.batches.getStats();
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

/**
 * Fetches recent batch records from SQLite with optional filtering and pagination.
 */
export async function fetchBatches(
  filter?: BatchFilter
): Promise<IpcResult<BatchRecord[]>> {
  if (!isDesktopEnvironment()) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Cannot fetch batches: Electron desktop bridge is unavailable (Web Preview mode).',
      },
    };
  }

  try {
    return await window.mediashrinkAPI!.batches.list(filter);
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

/**
 * Fetches a single batch along with all its job items from SQLite.
 */
export async function fetchBatchWithItems(
  id: string
): Promise<IpcResult<BatchWithItems | null>> {
  if (!isDesktopEnvironment()) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Cannot fetch batch details: Electron desktop bridge is unavailable (Web Preview mode).',
      },
    };
  }

  try {
    return await window.mediashrinkAPI!.batches.getWithItems(id);
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

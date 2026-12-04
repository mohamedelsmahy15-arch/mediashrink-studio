/**
 * MediaShrink Studio — Settings Service
 * Stage: S-07-A.1
 *
 * Dedicated frontend service layer for managing application settings via
 * the secure Electron Preload Bridge (`window.mediashrinkAPI.settings`).
 *
 * Responsibilities:
 * 1. Checks whether the application is running in an Electron desktop environment.
 * 2. Fetches current persistent settings from SQLite via IPC (`fetchSettings`).
 * 3. Saves partial settings updates to SQLite via IPC (`saveSettings`).
 * 4. Resets settings to approved defaults in SQLite via IPC (`resetToDefaults`).
 * 5. Provides bidirectional unit converters:
 *    - Bytes <-> MB (1 MB = 1,048,576 bytes)
 *    - Dimensions (maxDimensionPixels <-> formatted string 'WxH px')
 * 6. Explicitly prevents Web Preview mode from claiming success without SQLite persistence.
 * 7. Standardized IpcResult propagation preserving original error codes and field names.
 */

import type {
  IpcResult,
  SettingsRecord,
  UpdateSettingsInput,
} from '../../shared/contracts';

export const BYTES_PER_MB = 1024 * 1024; // 1,048,576 bytes = 1 MiB

/**
 * Checks whether the current runtime environment is a live Electron desktop instance
 * with a fully initialized mediashrinkAPI settings sub-bridge.
 */
export function isDesktopEnvironment(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.mediashrinkAPI !== 'undefined' &&
    typeof window.mediashrinkAPI.settings === 'object' &&
    typeof window.mediashrinkAPI.settings.get === 'function' &&
    typeof window.mediashrinkAPI.settings.update === 'function' &&
    typeof window.mediashrinkAPI.settings.reset === 'function'
  );
}

// ============================================================================
// Data Converters: Bytes <-> Megabytes (MB)
// ============================================================================

/**
 * Converts a byte count (integer) to megabytes (MB).
 * Returns a rounded number or clean precision (e.g. 104857600 -> 100).
 * Rejects negative values by returning 0.
 */
export function bytesToMb(bytes: number): number {
  if (typeof bytes !== 'number' || isNaN(bytes) || bytes <= 0) {
    return 0;
  }
  const mb = bytes / BYTES_PER_MB;
  return Number(mb.toFixed(2));
}

/**
 * Formats a byte count to a user-facing string (e.g. 104857600 -> '100 MB').
 */
export function formatBytesToMbString(bytes: number): string {
  const mb = bytesToMb(bytes);
  return `${mb} MB`;
}

/**
 * Converts a megabytes (MB) number to raw bytes (integer).
 * Returns null if input is non-numeric, negative, or invalid.
 */
export function mbToBytes(mb: number): number | null {
  if (typeof mb !== 'number' || isNaN(mb) || mb < 0) {
    return null;
  }
  return Math.round(mb * BYTES_PER_MB);
}

/**
 * Parses user input strings like '100 MB', '100MB', '100 mb', '50', or '25.5 MB'
 * into raw byte counts (integer).
 * Returns null if the string is empty, invalid, negative, or not a valid number.
 */
export function parseMbStringToBytes(str: string): number | null {
  if (typeof str !== 'string') {
    return null;
  }

  const trimmed = str.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*(?:mb|m)?$/i);
  if (!match) {
    return null;
  }

  const num = parseFloat(match[1]);
  if (isNaN(num) || num <= 0) {
    return null;
  }

  return mbToBytes(num);
}

// ============================================================================
// Data Converters: Dimensions (Pixels <-> Formatted String)
// ============================================================================

/**
 * Formats a maximum dimension pixel count into the standard UI label (e.g. 16000 -> '16000 × 16000 px').
 */
export function formatDimensionString(pixels: number): string {
  if (typeof pixels !== 'number' || isNaN(pixels) || pixels <= 0) {
    return '0 × 0 px';
  }
  const cleanInt = Math.round(pixels);
  return `${cleanInt} × ${cleanInt} px`;
}

/**
 * Parses user input strings for dimensions into a single pixel integer.
 * Accepts formats:
 * - '16000 × 16000 px'
 * - '16000 x 16000'
 * - '16000*16000'
 * - '16000 px'
 * - '16000'
 * Returns null if the string is invalid, negative, 0, or non-numeric.
 */
export function parseDimensionString(str: string): number | null {
  if (typeof str !== 'string') {
    return null;
  }

  const trimmed = str.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // Match formats like "16000 × 16000 px", "16000 x 16000", "16000 px", "16000"
  const multiMatch = trimmed.match(/^(\d+)\s*(?:[×xX*])\s*(\d+)?\s*(?:px)?$/i);
  if (multiMatch) {
    const val1 = parseInt(multiMatch[1], 10);
    const val2 = multiMatch[2] ? parseInt(multiMatch[2], 10) : val1;
    const maxVal = Math.max(val1, val2);
    return maxVal > 0 ? maxVal : null;
  }

  const singleMatch = trimmed.match(/^(\d+)\s*(?:px)?$/i);
  if (singleMatch) {
    const val = parseInt(singleMatch[1], 10);
    return val > 0 ? val : null;
  }

  return null;
}

// ============================================================================
// IPC Operations: Live Electron SQLite Settings
// ============================================================================

/**
 * Fetches the active application settings from SQLite.
 *
 * If running outside Electron (Web Preview), returns a clear error without pretending
 * to have loaded real SQLite data.
 */
export async function fetchSettings(): Promise<IpcResult<SettingsRecord>> {
  if (!isDesktopEnvironment()) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Cannot fetch settings: Electron desktop bridge is unavailable (Web Preview mode).',
      },
    };
  }

  try {
    return await window.mediashrinkAPI!.settings.get();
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
 * Persists partial settings changes to SQLite via the Preload Bridge.
 *
 * Strict Requirement: In Web Preview mode, this explicitly fails with an error and
 * DOES NOT pretend the save succeeded without SQLite persistence.
 */
export async function saveSettings(
  partial: UpdateSettingsInput
): Promise<IpcResult<SettingsRecord>> {
  if (!isDesktopEnvironment()) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message:
          'Cannot save settings: Electron desktop bridge is unavailable. SQLite persistence is disabled in Web Preview mode.',
      },
    };
  }

  try {
    return await window.mediashrinkAPI!.settings.update(partial);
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
 * Resets application settings in SQLite to approved defaults.
 *
 * In Web Preview mode, explicitly fails with an error.
 */
export async function resetToDefaults(): Promise<IpcResult<SettingsRecord>> {
  if (!isDesktopEnvironment()) {
    return {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message:
          'Cannot reset settings: Electron desktop bridge is unavailable. SQLite reset is disabled in Web Preview mode.',
      },
    };
  }

  try {
    return await window.mediashrinkAPI!.settings.reset();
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

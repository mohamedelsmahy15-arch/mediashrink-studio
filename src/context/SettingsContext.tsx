/**
 * MediaShrink Studio — Settings Context & useSettings Hook
 * Stage: S-07-A.2
 *
 * Centralized React Context for real application settings sourced from SQLite via settingsService.ts.
 *
 * Guarantees:
 * 1. State machine management: 'loading' | 'ready' | 'error' | 'saving'.
 * 2. Automatic or manual initial loading via fetchSettings().
 * 3. Individual field updates (updateSettingField) and bulk updates (updateSettings).
 * 4. Automatic debouncing for text inputs (outputDirectory, namingSuffix) with override option.
 * 5. Serialized save queue preventing race conditions and concurrent IPC clashes.
 * 6. Optimistic UI updates with automatic rollback upon save rejection or IPC failure.
 * 7. Fail-closed behavior in Web Preview mode (never assumes success without SQLite persistence).
 * 8. Stale response protection (newer edits are never clobbered by older responses).
 * 9. Safe Provider unmount cleanup cancelling all active debounce timers.
 */

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  type ReactNode,
} from 'react';
import type {
  IpcError,
  SettingsRecord,
  UpdateSettingsInput,
} from '../../shared/contracts';
import {
  fetchSettings,
  saveSettings,
  resetToDefaults,
} from '../services/settingsService';

export type SettingsStatus = 'loading' | 'ready' | 'error' | 'saving';

export const DEFAULT_DEBOUNCE_MS = 300;

/**
 * Text fields that naturally require debouncing when users type in input fields.
 */
export const DEBOUNCED_FIELDS: ReadonlySet<keyof UpdateSettingsInput> = new Set([
  'outputDirectory',
  'namingSuffix',
]);

export interface UpdateFieldOptions {
  /**
   * Debounce delay in milliseconds.
   * If set to 0, save will be dispatched immediately.
   * If omitted, text fields default to DEFAULT_DEBOUNCE_MS (300ms) and other fields default to 0.
   */
  debounceMs?: number;
}

export interface SettingsContextValue {
  /**
   * The currently active settings record (optimistic if a save is in-flight, or confirmed from SQLite).
   * Null only before initial load completes or upon initial load failure.
   */
  settings: SettingsRecord | null;

  /**
   * Status of the settings management lifecycle.
   */
  status: SettingsStatus;

  /**
   * True when initial settings fetch or manual reload is actively loading.
   */
  isLoading: boolean;

  /**
   * True when settings have been loaded and are ready for consumption.
   */
  isReady: boolean;

  /**
   * True when a save or reset operation is currently in-flight to SQLite.
   */
  isSaving: boolean;

  /**
   * Holds the latest IPC error if initial fetch, save, or reset failed. Null on success.
   */
  error: IpcError | null;

  /**
   * Updates an individual settings field with optimistic UI and debounced/queued persistence.
   * Returns a promise resolving to true if persistence succeeded, or false if rolled back / failed.
   */
  updateSettingField: <K extends keyof UpdateSettingsInput>(
    field: K,
    value: UpdateSettingsInput[K],
    options?: UpdateFieldOptions
  ) => Promise<boolean>;

  /**
   * Updates multiple settings fields simultaneously.
   */
  updateSettings: (
    partial: UpdateSettingsInput,
    options?: UpdateFieldOptions
  ) => Promise<boolean>;

  /**
   * Resets all settings in SQLite to system defaults, clears any pending debounced edits,
   * and refreshes the context state.
   */
  resetSettings: () => Promise<boolean>;

  /**
   * Forces a reload of settings directly from SQLite.
   */
  reloadSettings: () => Promise<void>;

  /**
   * Clears the current error state.
   */
  clearError: () => void;
}

export const SettingsContext = createContext<SettingsContextValue | undefined>(
  undefined
);

export interface SettingsProviderProps {
  children: ReactNode;
  /**
   * Optional initial settings (useful for testing or pre-seeded state).
   */
  initialSettings?: SettingsRecord;
  /**
   * Whether to automatically fetch settings on mount. Defaults to true.
   */
  autoLoad?: boolean;
}

export const SettingsProvider: React.FC<SettingsProviderProps> = ({
  children,
  initialSettings,
  autoLoad = true,
}) => {
  const [settings, setSettings] = useState<SettingsRecord | null>(
    initialSettings ?? null
  );
  const [status, setStatus] = useState<SettingsStatus>(
    initialSettings ? 'ready' : autoLoad ? 'loading' : 'ready'
  );
  const [error, setError] = useState<IpcError | null>(null);

  // Tracks the last successfully confirmed settings snapshot from SQLite for rollbacks
  const lastConfirmedSettingsRef = useRef<SettingsRecord | null>(
    initialSettings ?? null
  );

  // Buffer of optimistic changes waiting to be saved
  const pendingUpdatesRef = useRef<UpdateSettingsInput>({});

  // Concurrency & Save serialization guards
  const isSavingRef = useRef<boolean>(false);
  const saveQueuedRef = useRef<boolean>(false);
  const savePromiseResolversRef = useRef<Array<(success: boolean) => void>>([]);
  const saveSequenceRef = useRef<number>(0);

  // Debounce timers management
  const debounceTimersRef = useRef<Map<string, NodeJS.Timeout | number>>(
    new Map()
  );
  const generalDebounceTimerRef = useRef<NodeJS.Timeout | number | null>(null);

  // Mount tracking
  const isMountedRef = useRef<boolean>(true);

  const clearAllDebounceTimers = useCallback(() => {
    for (const timer of debounceTimersRef.current.values()) {
      clearTimeout(timer as NodeJS.Timeout);
    }
    debounceTimersRef.current.clear();
    if (generalDebounceTimerRef.current !== null) {
      clearTimeout(generalDebounceTimerRef.current as NodeJS.Timeout);
      generalDebounceTimerRef.current = null;
    }
  }, []);

  const resolveAllWaiting = useCallback((success: boolean) => {
    const resolvers = savePromiseResolversRef.current;
    savePromiseResolversRef.current = [];
    for (const resolve of resolvers) {
      resolve(success);
    }
  }, []);

  /**
   * Serialized save execution: ensures only one IPC saveSettings request runs at a time.
   * If updates arrive while a save is in-flight, they are queued and flushed immediately after.
   */
  const flushPendingSaves = useCallback(async (): Promise<boolean> => {
    if (!isMountedRef.current) return false;

    // If a save is already in-flight, flag queue and return a promise waiting for resolution
    if (isSavingRef.current) {
      saveQueuedRef.current = true;
      return new Promise<boolean>((resolve) => {
        savePromiseResolversRef.current.push(resolve);
      });
    }

    // Take snapshot of accumulated pending changes
    const toSave: UpdateSettingsInput = { ...pendingUpdatesRef.current };
    if (Object.keys(toSave).length === 0) {
      return true;
    }

    // Clear buffer for next cycle
    pendingUpdatesRef.current = {};
    isSavingRef.current = true;
    setStatus('saving');

    const saveId = ++saveSequenceRef.current;

    try {
      const result = await saveSettings(toSave);

      if (!isMountedRef.current) return false;

      // Ensure no older out-of-order response overwrites a newer save
      if (saveId !== saveSequenceRef.current) {
        return true;
      }

      if (result.ok) {
        lastConfirmedSettingsRef.current = result.data;
        // Merge returned state with any changes that occurred while this save was in-flight
        setSettings((current) => {
          if (!current) return result.data;
          return {
            ...result.data,
            ...pendingUpdatesRef.current,
          };
        });
        setError(null);

        // Check if more saves were queued while in-flight
        if (
          saveQueuedRef.current ||
          Object.keys(pendingUpdatesRef.current).length > 0
        ) {
          saveQueuedRef.current = false;
          isSavingRef.current = false;
          return flushPendingSaves();
        }

        isSavingRef.current = false;
        setStatus('ready');
        resolveAllWaiting(true);
        return true;
      } else {
        // Save failed: ROLLBACK to last confirmed settings from SQLite
        console.warn(
          '[SettingsContext] saveSettings failed, rolling back:',
          result.error
        );

        setSettings(lastConfirmedSettingsRef.current);
        pendingUpdatesRef.current = {};
        saveQueuedRef.current = false;

        setError(result.error);
        isSavingRef.current = false;
        setStatus('error');

        resolveAllWaiting(false);
        return false;
      }
    } catch (err) {
      if (!isMountedRef.current) return false;

      console.error('[SettingsContext] Unexpected error during saveSettings:', err);
      setSettings(lastConfirmedSettingsRef.current);
      pendingUpdatesRef.current = {};
      saveQueuedRef.current = false;

      setError({
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
      isSavingRef.current = false;
      setStatus('error');

      resolveAllWaiting(false);
      return false;
    }
  }, [resolveAllWaiting]);

  /**
   * Reload settings directly from SQLite via IPC.
   */
  const reloadSettings = useCallback(async (): Promise<void> => {
    if (!isMountedRef.current) return;
    setStatus('loading');
    setError(null);

    try {
      const result = await fetchSettings();
      if (!isMountedRef.current) return;

      if (result.ok) {
        lastConfirmedSettingsRef.current = result.data;
        setSettings(result.data);
        setStatus('ready');
        setError(null);
      } else {
        lastConfirmedSettingsRef.current = null;
        setSettings(null);
        setStatus('error');
        setError(result.error);
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      lastConfirmedSettingsRef.current = null;
      setSettings(null);
      setStatus('error');
      setError({
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }, []);

  /**
   * Initial load effect.
   */
  useEffect(() => {
    isMountedRef.current = true;
    if (autoLoad && !initialSettings) {
      reloadSettings();
    }

    return () => {
      isMountedRef.current = false;
      clearAllDebounceTimers();
      resolveAllWaiting(false);
    };
  }, [autoLoad, initialSettings, reloadSettings, clearAllDebounceTimers, resolveAllWaiting]);

  /**
   * Updates an individual settings field.
   */
  const updateSettingField = useCallback(
    <K extends keyof UpdateSettingsInput>(
      field: K,
      value: UpdateSettingsInput[K],
      options?: UpdateFieldOptions
    ): Promise<boolean> => {
      if (!isMountedRef.current) return Promise.resolve(false);

      // 1. Optimistic UI update
      setSettings((prev) => {
        if (!prev) return prev;
        return { ...prev, [field]: value };
      });

      // 2. Buffer pending update
      pendingUpdatesRef.current = {
        ...pendingUpdatesRef.current,
        [field]: value,
      };

      // 3. Determine debounce delay
      const debounceMs =
        options?.debounceMs !== undefined
          ? options.debounceMs
          : DEBOUNCED_FIELDS.has(field)
            ? DEFAULT_DEBOUNCE_MS
            : 0;

      if (debounceMs > 0) {
        const existingTimer = debounceTimersRef.current.get(field as string);
        if (existingTimer) {
          clearTimeout(existingTimer as NodeJS.Timeout);
        }

        return new Promise<boolean>((resolve) => {
          savePromiseResolversRef.current.push(resolve);

          const timer = setTimeout(() => {
            debounceTimersRef.current.delete(field as string);
            flushPendingSaves();
          }, debounceMs);

          debounceTimersRef.current.set(field as string, timer);
        });
      } else {
        const existingTimer = debounceTimersRef.current.get(field as string);
        if (existingTimer) {
          clearTimeout(existingTimer as NodeJS.Timeout);
          debounceTimersRef.current.delete(field as string);
        }
        return flushPendingSaves();
      }
    },
    [flushPendingSaves]
  );

  /**
   * Updates multiple settings fields.
   */
  const updateSettings = useCallback(
    (
      partial: UpdateSettingsInput,
      options?: UpdateFieldOptions
    ): Promise<boolean> => {
      if (!isMountedRef.current) return Promise.resolve(false);

      // 1. Optimistic UI update
      setSettings((prev) => {
        if (!prev) return prev;
        return { ...prev, ...partial };
      });

      // 2. Buffer pending updates
      pendingUpdatesRef.current = {
        ...pendingUpdatesRef.current,
        ...partial,
      };

      const anyDebounced = Object.keys(partial).some((k) =>
        DEBOUNCED_FIELDS.has(k as keyof UpdateSettingsInput)
      );
      const debounceMs =
        options?.debounceMs !== undefined
          ? options.debounceMs
          : anyDebounced
            ? DEFAULT_DEBOUNCE_MS
            : 0;

      if (debounceMs > 0) {
        return new Promise<boolean>((resolve) => {
          savePromiseResolversRef.current.push(resolve);

          if (generalDebounceTimerRef.current !== null) {
            clearTimeout(generalDebounceTimerRef.current as NodeJS.Timeout);
          }

          generalDebounceTimerRef.current = setTimeout(() => {
            generalDebounceTimerRef.current = null;
            flushPendingSaves();
          }, debounceMs);
        });
      } else {
        if (generalDebounceTimerRef.current !== null) {
          clearTimeout(generalDebounceTimerRef.current as NodeJS.Timeout);
          generalDebounceTimerRef.current = null;
        }
        return flushPendingSaves();
      }
    },
    [flushPendingSaves]
  );

  /**
   * Resets settings in SQLite to approved system defaults.
   */
  const resetSettings = useCallback(async (): Promise<boolean> => {
    if (!isMountedRef.current) return false;

    clearAllDebounceTimers();
    pendingUpdatesRef.current = {};
    isSavingRef.current = true;
    setStatus('saving');

    try {
      const result = await resetToDefaults();
      if (!isMountedRef.current) return false;

      if (result.ok) {
        lastConfirmedSettingsRef.current = result.data;
        setSettings(result.data);
        setError(null);
        isSavingRef.current = false;
        setStatus('ready');
        resolveAllWaiting(true);
        return true;
      } else {
        console.warn(
          '[SettingsContext] resetToDefaults failed, preserving state:',
          result.error
        );
        setSettings(lastConfirmedSettingsRef.current);
        setError(result.error);
        isSavingRef.current = false;
        setStatus('error');
        resolveAllWaiting(false);
        return false;
      }
    } catch (err) {
      if (!isMountedRef.current) return false;
      console.error('[SettingsContext] Unexpected error during resetToDefaults:', err);
      setSettings(lastConfirmedSettingsRef.current);
      setError({
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
      isSavingRef.current = false;
      setStatus('error');
      resolveAllWaiting(false);
      return false;
    }
  }, [clearAllDebounceTimers, resolveAllWaiting]);

  const clearError = useCallback(() => {
    setError(null);
    if (status === 'error') {
      setStatus(settings !== null ? 'ready' : 'loading');
    }
  }, [status, settings]);

  const contextValue = useMemo<SettingsContextValue>(() => {
    const isLoading = status === 'loading';
    const isSaving = status === 'saving';
    const isReady = settings !== null && status !== 'loading';

    return {
      settings,
      status,
      isLoading,
      isReady,
      isSaving,
      error,
      updateSettingField,
      updateSettings,
      resetSettings,
      reloadSettings,
      clearError,
    };
  }, [
    settings,
    status,
    error,
    updateSettingField,
    updateSettings,
    resetSettings,
    reloadSettings,
    clearError,
  ]);

  return (
    <SettingsContext.Provider value={contextValue}>
      {children}
    </SettingsContext.Provider>
  );
};

/**
 * Custom hook to consume the central application settings context.
 * Throws a descriptive error if called outside a SettingsProvider.
 */
export function useSettings(): SettingsContextValue {
  const context = useContext(SettingsContext);
  if (!context) {
    throw new Error('useSettings must be used within a SettingsProvider');
  }
  return context;
}

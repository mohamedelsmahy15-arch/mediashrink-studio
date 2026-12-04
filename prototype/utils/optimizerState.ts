import type { BilingualText, FileStatus, Locale } from '../types';

export function pickText(value: string | BilingualText, locale: Locale): string {
  return typeof value === 'string' ? value : value[locale];
}

/**
 * In Image Optimizer (pre-execution input stage), never show post-run outcomes
 * such as 'done' or 'skipped' ("أُبقي الأصل") before optimization runs.
 */
export function getOptimizerInputStatus(status: FileStatus): FileStatus {
  return status === 'failed' ? 'failed' : 'ready';
}

export function splitOptimizerFiles<T extends { status: FileStatus }>(
  files: T[]
): {
  validFiles: T[];
  rejectedFiles: T[];
} {
  const validFiles: T[] = [];
  const rejectedFiles: T[] = [];

  for (const file of files) {
    if (file.status === 'failed') {
      rejectedFiles.push(file);
    } else {
      validFiles.push(file);
    }
  }

  return { validFiles, rejectedFiles };
}

import React, { useState } from 'react';
import {
  ArrowRight,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  GitCompare,
} from 'lucide-react';
import type { Locale, SampleFileItem, ViewStateMode } from '../types';
import { getCopy } from '../i18n/translations';
import { StatusIndicator } from '../components/StatusIndicator';
import { MediaThumbnail } from '../components/MediaThumbnail';
import { BeforeAfterViewer } from '../components/BeforeAfterViewer';
import { formatBilingualBytes } from '../../src/services/optimizationService';
import { isDesktopEnvironment } from '../../src/services/settingsService';

interface ResultsComparisonScreenProps {
  locale: Locale;
  viewState: ViewStateMode;
  files: SampleFileItem[];
  outputFolder?: string;
  onExportReport: (format: 'csv' | 'html') => void;
  onDownloadSingle: (file: SampleFileItem) => void;
  onCopySnippet: (snippet: string) => void;
  onGoToDownloads: () => void;
  onLoadSampleResults: () => void;
  onOpenExplorer?: () => void;
  onOpenItemFolder?: (file: SampleFileItem) => void;
}

export const ResultsComparisonScreen: React.FC<ResultsComparisonScreenProps> = ({
  locale,
  viewState,
  files,
  outputFolder,
  onExportReport,
  onDownloadSingle,
  onCopySnippet,
  onGoToDownloads,
  onLoadSampleResults,
  onOpenExplorer,
  onOpenItemFolder,
}) => {
  const t = getCopy(locale).results;
  const globalCopy = getCopy(locale);
  const [filter, setFilter] = useState<'all' | 'done' | 'skipped' | 'web' | 'failed'>('all');
  const [selectedId, setSelectedId] = useState<string>(files[0]?.id ?? '');

  const effectiveFiles =
    viewState === 'empty'
      ? []
      : viewState === 'failed'
        ? files.filter((f) => f.status === 'failed' || f.status === 'skipped')
        : files;

  const filtered = effectiveFiles.filter((f) => {
    if (filter === 'done') return f.status === 'done';
    if (filter === 'skipped') return f.status === 'skipped';
    if (filter === 'web') return Boolean(f.websiteReadyHints);
    if (filter === 'failed') return f.status === 'failed';
    return true;
  });

  const activeFile =
    filtered.find((f) => f.id === selectedId) ?? filtered[0] ?? effectiveFiles[0];

  const isDesktop = isDesktopEnvironment();
  const hasRealByteData =
    isDesktop || effectiveFiles.some((f) => typeof f.originalBytes === 'number' && f.originalBytes > 0);

  const completedOrSkipped = effectiveFiles.filter(
    (f) => f.status === 'done' || f.status === 'skipped'
  );
  const totalOriginalBytes = effectiveFiles.reduce(
    (acc, f) => acc + (f.originalBytes ?? 0),
    0
  );
  const totalOutputBytes = effectiveFiles.reduce(
    (acc, f) =>
      acc +
      (f.status === 'done'
        ? (f.outputBytes ?? f.originalBytes ?? 0)
        : (f.originalBytes ?? 0)),
    0
  );
  const totalSavedBytes = Math.max(0, totalOriginalBytes - totalOutputBytes);
  const savedPercent =
    totalOriginalBytes > 0
      ? Math.round((totalSavedBytes / totalOriginalBytes) * 1000) / 10
      : 0;

  const summaryFilesValue =
    effectiveFiles.length === 0
      ? '0'
      : hasRealByteData
        ? completedOrSkipped.length > 0 && completedOrSkipped.length < effectiveFiles.length
          ? `${completedOrSkipped.length} / ${effectiveFiles.length}`
          : `${effectiveFiles.length}`
        : `${effectiveFiles.length} (${globalCopy.sampleBadge})`;

  const summaryOriginalValue =
    effectiveFiles.length === 0
      ? '—'
      : hasRealByteData
        ? totalOriginalBytes > 0
          ? formatBilingualBytes(totalOriginalBytes)[locale]
          : '0 B'
        : t.sampleTotalOriginal;

  const summaryResultValue =
    effectiveFiles.length === 0
      ? '—'
      : hasRealByteData
        ? completedOrSkipped.length > 0
          ? formatBilingualBytes(totalOutputBytes)[locale]
          : '—'
        : t.sampleTotalResult;

  const summarySavedValue =
    effectiveFiles.length === 0
      ? '—'
      : hasRealByteData
        ? completedOrSkipped.length > 0
          ? `${formatBilingualBytes(totalSavedBytes)[locale]} (−${savedPercent}%)`
          : '—'
        : t.sampleTotalSaved;

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold text-slate-50">{t.title}</h1>
          <p className="text-[13.5px] text-slate-400 mt-0.5">{t.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenExplorer && (
            <button
              type="button"
              onClick={onOpenExplorer}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] active:scale-[0.98] text-[12.5px] font-medium text-slate-100 transition-all whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
              <span>{locale === 'ar' ? 'فتح مجلد الإخراج' : 'Open Output Folder'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onExportReport('csv')}
            disabled={effectiveFiles.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] active:scale-[0.98] disabled:opacity-40 text-[12.5px] font-medium text-slate-100 transition-all whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            <span>{t.exportCsv}</span>
          </button>
          <button
            type="button"
            onClick={() => onExportReport('html')}
            disabled={effectiveFiles.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] active:scale-[0.98] disabled:opacity-40 text-[12.5px] font-medium text-slate-100 transition-all whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-sky-400" />
            <span>{t.exportHtml}</span>
          </button>
          <button
            type="button"
            onClick={onGoToDownloads}
            disabled={effectiveFiles.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] active:scale-[0.98] disabled:opacity-40 text-white text-[12.5px] font-medium transition-all whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.goDownloads}</span>
            <ArrowRight className="w-3.5 h-3.5 rtl:-scale-x-100" />
          </button>
        </div>
      </div>

      {/* 4-Cell Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          {
            label: t.summaryFiles,
            value: summaryFilesValue,
            tone: 'text-slate-100',
          },
          {
            label: t.summaryOriginal,
            value: summaryOriginalValue,
            tone: 'text-slate-200',
          },
          {
            label: t.summaryResult,
            value: summaryResultValue,
            tone: 'text-sky-300',
          },
          {
            label: t.summarySaved,
            value: summarySavedValue,
            tone: 'text-emerald-300',
          },
        ].map((cell) => (
          <div
            key={cell.label}
            className="rounded-xl bg-[#111827] border border-slate-800/90 px-4 py-3"
          >
            <div className="text-[12px] text-slate-400">{cell.label}</div>
            <div className={`text-[18px] font-semibold tabular-nums mt-0.5 ${cell.tone}`}>
              {cell.value}
            </div>
          </div>
        ))}
      </div>

      {viewState === 'loading' ? (
        <div className="rounded-xl bg-[#111827] border border-slate-800/90 h-[360px] animate-pulse p-6 flex flex-col justify-between">
          <div className="h-6 w-56 rounded bg-slate-800" />
          <div className="h-52 w-full rounded-xl bg-slate-800/70" />
          <div className="h-12 w-full rounded-lg bg-slate-800/60" />
        </div>
      ) : effectiveFiles.length === 0 ? (
        <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-10 text-center space-y-3">
          <GitCompare className="w-8 h-8 text-slate-500 mx-auto" />
          <h3 className="text-[15px] font-semibold text-slate-200">{t.emptyTitle}</h3>
          <p className="text-[13px] text-slate-400 max-w-md mx-auto">{t.emptyDesc}</p>
          <button
            type="button"
            onClick={onLoadSampleResults}
            className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[13px] font-medium transition-colors"
          >
            {t.emptyCta}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Filters */}
          <div className="inline-flex flex-wrap items-center gap-1 bg-[#090E1A] border border-slate-800 rounded-lg p-1">
            {(
              [
                { id: 'all', label: t.filterAll },
                { id: 'done', label: t.filterDone },
                { id: 'skipped', label: t.filterSkipped },
                { id: 'web', label: t.filterWeb },
                { id: 'failed', label: t.filterFailed },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-[#1E293B] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Split File Selector (38%) + Comparison Stage (62%) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-5 rounded-xl bg-[#111827] border border-slate-800/90 divide-y divide-slate-800/80 overflow-hidden">
              {filtered.map((item) => {
                const isSelected = activeFile?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-start p-3.5 flex items-start justify-between gap-3 transition-colors ${
                      isSelected ? 'bg-[#162033]' : 'hover:bg-[#162033]/50'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <MediaThumbnail
                        file={item}
                        imgClassName="max-w-full max-h-full object-contain"
                      />
                      <div className="min-w-0 space-y-1">
                        <div
                          className={`text-[13px] font-medium truncate text-start ${
                            isSelected ? 'text-white' : 'text-slate-200'
                          }`}
                        >
                          <bdi dir="ltr">{item.fileName}</bdi>
                        </div>
                        <div className="text-[11.5px] tabular-nums text-slate-400 text-start">
                          <bdi dir="ltr">
                            {item.originalSizeLabel[locale]} →{' '}
                            <span className="text-sky-300">{item.optimizedSizeLabel[locale]}</span>
                          </bdi>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <StatusIndicator status={item.status} locale={locale} />
                      <span className="text-[11.5px] font-mono-tabular text-slate-300">
                        {item.savedDeltaLabel[locale]}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-7">
              {activeFile && (
                <BeforeAfterViewer
                  file={activeFile}
                  locale={locale}
                  onDownloadSingle={onDownloadSingle}
                  onCopySnippet={onCopySnippet}
                  onOpenExplorer={onOpenItemFolder}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  PackageCheck,
  ShieldCheck,
} from 'lucide-react';
import type { Locale, SampleFileItem, ViewStateMode } from '../types';
import { getCopy } from '../i18n/translations';
import { StatusIndicator } from '../components/StatusIndicator';
import { MediaThumbnail } from '../components/MediaThumbnail';
import { isDesktopEnvironment } from '../../src/services/settingsService';

interface DownloadCenterScreenProps {
  locale: Locale;
  viewState: ViewStateMode;
  files: SampleFileItem[];
  outputFolder: string;
  onChangeOutputFolder: (folder: string) => void;
  onPickFolder?: () => void;
  onDownloadSingle: (file: SampleFileItem) => void;
  onDownloadAll: () => void;
  onExportZip: () => void;
  onExportReport: (format: 'csv' | 'html') => void;
  onOpenExplorer: () => void;
  onOpenItemFolder?: (file: SampleFileItem) => void;
  onGoToResults: () => void;
}

export const DownloadCenterScreen: React.FC<DownloadCenterScreenProps> = ({
  locale,
  viewState,
  files,
  outputFolder,
  onChangeOutputFolder,
  onPickFolder,
  onDownloadSingle,
  onDownloadAll,
  onExportZip,
  onExportReport,
  onOpenExplorer,
  onOpenItemFolder,
  onGoToResults,
}) => {
  const t = getCopy(locale).downloads;
  const isDesktop = isDesktopEnvironment();
  const [keepOriginalsSafe, setKeepOriginalsSafe] = useState(true);

  const downloadableFiles =
    viewState === 'empty'
      ? []
      : files.filter((f) => f.status === 'done' || f.status === 'skipped');

  const sampleFolders = [
    'C:\\Users\\Studio\\Pictures\\MediaShrink-Output',
    'D:\\Store-Catalog-2026\\Optimized-WebP',
    'C:\\Users\\Studio\\Desktop\\Client-Delivery',
  ];

  const handleCycleFolder = () => {
    const idx = sampleFolders.indexOf(outputFolder);
    const next = sampleFolders[(idx + 1) % sampleFolders.length];
    onChangeOutputFolder(next);
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-[22px] font-semibold text-slate-50">{t.title}</h1>
        <p className="text-[13.5px] text-slate-400 mt-0.5">{t.subtitle}</p>
      </div>

      {viewState === 'loading' ? (
        <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-6 space-y-4 animate-pulse">
          <div className="h-5 w-72 rounded bg-slate-800" />
          <div className="h-12 w-full rounded-lg bg-slate-800/80" />
          <div className="h-32 w-full rounded-lg bg-slate-800/60" />
        </div>
      ) : downloadableFiles.length === 0 ? (
        <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-10 text-center space-y-3">
          <PackageCheck className="w-8 h-8 text-slate-500 mx-auto" />
          <h3 className="text-[15px] font-semibold text-slate-200">{t.emptyTitle}</h3>
          <p className="text-[13px] text-slate-400 max-w-md mx-auto">{t.emptyDesc}</p>
          <button
            type="button"
            onClick={onGoToResults}
            className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[13px] font-medium transition-colors"
          >
            {t.emptyCta}
          </button>
        </div>
      ) : (
        <>
          {/* Destination Picker & Batch Actions Card */}
          <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="space-y-1.5 flex-1 min-w-[260px]">
                <label className="block text-[12.5px] font-medium text-slate-300">
                  {t.folderLabel}
                </label>
                <div className="flex items-center gap-2">
                  <div
                    dir="ltr"
                    className="flex-1 px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-800 text-[13px] font-mono-tabular text-slate-200 truncate"
                  >
                    {outputFolder || '—'}
                  </div>
                  <button
                    type="button"
                    onClick={onPickFolder ?? handleCycleFolder}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] active:scale-[0.98] text-[12.5px] font-medium text-slate-100 transition-all whitespace-nowrap shrink-0"
                  >
                    <FolderOpen className="w-4 h-4 text-sky-400" />
                    <span>{t.changeFolder}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={onDownloadAll}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] active:scale-[0.98] text-white text-[13px] font-semibold shadow-[var(--ms-glow-cta)] transition-all whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>{t.btnDownloadAll}</span>
                </button>
                {!isDesktop && (
                  <button
                    type="button"
                    onClick={onExportZip}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-violet-500/40 bg-violet-500/15 hover:bg-violet-500/25 active:scale-[0.98] text-violet-200 text-[13px] font-medium transition-all whitespace-nowrap"
                  >
                    <FileArchive className="w-4 h-4" />
                    <span>{t.btnExportZip}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenExplorer}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-slate-700 bg-[#0E1526] hover:bg-[#162033] active:scale-[0.98] text-slate-200 text-[12.5px] font-medium transition-all whitespace-nowrap"
                >
                  <FolderOpen className="w-4 h-4 text-slate-400" />
                  <span>{t.btnOpenExplorer}</span>
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-[12.5px]">
              <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepOriginalsSafe}
                  onChange={(e) => setKeepOriginalsSafe(e.target.checked)}
                  className="accent-[#2563EB]"
                />
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{t.safetyToggle}</span>
              </label>

              <span className="inline-flex items-center gap-1.5 text-slate-400">
                <HardDrive className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>{t.diskCheck}</span>
              </span>
            </div>
          </div>

          {/* Individual Files + Reports */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-8 rounded-xl bg-[#111827] border border-slate-800/90 overflow-hidden">
              <div className="px-4 py-3 bg-[#0E1526] border-b border-slate-800 flex items-center justify-between">
                <h2 className="text-[14px] font-semibold text-slate-100">
                  {t.individualHeading}
                </h2>
                <span className="text-[12px] font-mono-tabular text-slate-400">
                  {downloadableFiles.length}
                </span>
              </div>

              <div className="divide-y divide-slate-800/80">
                {downloadableFiles.map((file) => (
                  <div
                    key={file.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-[#162033]/60 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <MediaThumbnail
                        file={file}
                        imgClassName="max-w-full max-h-full object-contain"
                      />
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium text-slate-100 truncate text-start">
                          <bdi dir="ltr">{file.fileName}</bdi>
                        </div>
                        <div className="text-[12px] font-mono-tabular text-slate-400 flex flex-wrap items-center gap-2">
                          <span>{file.targetFormatLabel[locale]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{file.optimizedSizeLabel[locale]}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-sky-300">{file.savedDeltaLabel[locale]}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <StatusIndicator status={file.status} locale={locale} />
                      {onOpenItemFolder && (
                        <button
                          type="button"
                          onClick={() => onOpenItemFolder(file)}
                          title={locale === 'ar' ? 'عرض الملف في مستكشف Windows' : 'Reveal file in Windows Explorer'}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0E1526] hover:bg-[#1E293B] active:scale-[0.98] text-[12px] font-medium text-slate-200 transition-all whitespace-nowrap"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                          <span>{locale === 'ar' ? 'عرض في ويندوز' : 'Reveal'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDownloadSingle(file)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0E1526] hover:bg-[#1E293B] active:scale-[0.98] text-[12px] font-medium text-slate-100 transition-all whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5 text-sky-400" />
                        <span>{t.individualDownload}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Reports & Guidance Bundle */}
            <aside className="lg:col-span-4 rounded-xl bg-[#111827] border border-slate-800/90 p-5 space-y-4">
              <h2 className="text-[15px] font-semibold text-slate-100">{t.reportsHeading}</h2>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => onExportReport('csv')}
                  className="w-full flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-800 bg-[#090E1A] hover:border-slate-700 hover:bg-[#162033] text-start transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-[13px] font-medium text-slate-200 text-start">
                      <bdi dir="ltr">mediashrink-report.csv</bdi>
                    </span>
                  </div>
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                </button>

                <button
                  type="button"
                  onClick={() => onExportReport('html')}
                  className="w-full flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-800 bg-[#090E1A] hover:border-slate-700 hover:bg-[#162033] text-start transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                    <span className="text-[13px] font-medium text-slate-200 text-start">
                      <bdi dir="ltr">mediashrink-report.html</bdi>
                    </span>
                  </div>
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                </button>
              </div>

              <div className="pt-2 border-t border-slate-800/80 flex items-start gap-2 text-[12px] text-slate-400">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{t.diskCheck}</span>
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  );
};

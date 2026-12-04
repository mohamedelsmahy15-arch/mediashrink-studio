import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  FolderOpen,
  Layers,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';
import type { Locale, OutputFormat, SampleFileItem, ViewStateMode } from '../types';
import { getCopy } from '../i18n/translations';
import { BeforeAfterViewer } from '../components/BeforeAfterViewer';
import { MediaThumbnail } from '../components/MediaThumbnail';
import { StatusIndicator } from '../components/StatusIndicator';
import { formatBilingualBytes } from '../../src/services/optimizationService';

interface ProcessingQueueScreenProps {
  locale: Locale;
  viewState: ViewStateMode;
  items: SampleFileItem[];
  isPaused: boolean;
  isRunning?: boolean;
  hasRecoveryBanner: boolean;
  onSimulateRun: () => void;
  onTogglePauseAll: () => void;
  onCancelAll: () => void;
  onCancelItem: (id: string) => void;
  onRetryItem: (id: string) => void;
  onDismissRecovery: (resume: boolean) => void;
  onGoToResults: () => void;
  onGoToOptimizer: () => void;
  onOpenExplorer?: () => void;
  onOpenItemFolder?: (file: SampleFileItem) => void;
  onDownloadSingle?: (file: SampleFileItem) => void;
  onDownloadAll?: () => void;
  outputFolder?: string;
  onGoToDownloads?: () => void;
  onUpdateItemSettings?: (
    id: string,
    settings: {
      quality?: number;
      targetFormat?: OutputFormat;
      maxWidth?: number;
      maxHeight?: number;
    }
  ) => void;
}

export const ProcessingQueueScreen: React.FC<ProcessingQueueScreenProps> = ({
  locale,
  viewState,
  items,
  isPaused,
  isRunning = false,
  hasRecoveryBanner,
  onSimulateRun,
  onTogglePauseAll,
  onCancelAll,
  onCancelItem,
  onRetryItem,
  onDismissRecovery,
  onGoToResults,
  onGoToOptimizer,
  onOpenExplorer,
  onOpenItemFolder,
  onDownloadSingle,
  onDownloadAll,
  outputFolder,
  onGoToDownloads,
  onUpdateItemSettings,
}) => {
  const t = getCopy(locale).queue;
  const [editingItem, setEditingItem] = useState<SampleFileItem | null>(null);
  const [previewItem, setPreviewItem] = useState<SampleFileItem | null>(null);

  const effectiveItems =
    viewState === 'empty'
      ? []
      : viewState === 'failed'
        ? items.filter((i) => i.status === 'failed' || i.status === 'skipped')
        : items;

  const activeCount = effectiveItems.filter(
    (i) => i.status === 'analyzing' || i.status === 'processing' || i.status === 'pending'
  ).length;
  const doneCount = effectiveItems.filter((i) => i.status === 'done').length;
  const skippedCount = effectiveItems.filter((i) => i.status === 'skipped').length;
  const failedCount = effectiveItems.filter((i) => i.status === 'failed').length;
  const cancelledCount = effectiveItems.filter((i) => i.status === 'cancelled').length;

  const finishedCount = doneCount + skippedCount;
  const totalOriginalBytes = effectiveItems.reduce((acc, i) => acc + (i.originalBytes ?? 0), 0);
  const totalOutputBytes = effectiveItems.reduce(
    (acc, i) =>
      acc +
      (i.status === 'done'
        ? (i.outputBytes ?? i.originalBytes ?? 0)
        : (i.originalBytes ?? 0)),
    0
  );
  const totalSavedBytes = Math.max(0, totalOriginalBytes - totalOutputBytes);
  const totalSavedPercent =
    totalOriginalBytes > 0
      ? Math.round((totalSavedBytes / totalOriginalBytes) * 1000) / 10
      : 0;

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold text-slate-50">{t.title}</h1>
          <p className="text-[13.5px] text-slate-400 mt-0.5">{t.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSimulateRun}
            disabled={isRunning || effectiveItems.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-40 text-white text-[12.5px] font-medium transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{t.simulateRun}</span>
          </button>
          <button
            type="button"
            onClick={onTogglePauseAll}
            disabled={activeCount === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] disabled:opacity-40 text-slate-100 text-[12.5px] font-medium transition-colors whitespace-nowrap"
          >
            {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{isPaused ? t.resumeAll : t.pauseAll}</span>
          </button>
          <button
            type="button"
            onClick={onCancelAll}
            disabled={effectiveItems.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 disabled:opacity-40 text-red-300 text-[12.5px] font-medium transition-colors whitespace-nowrap"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>{t.cancelAll}</span>
          </button>
        </div>
      </div>

      {/* Interrupted Session Recovery Banner */}
      {hasRecoveryBanner && viewState !== 'empty' && (
        <div className="rounded-xl bg-[#111827] border border-sky-500/35 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-[14px] font-semibold text-sky-300">{t.resumeTitle}</h2>
            <p className="text-[12.5px] text-slate-300">{t.resumeDesc}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onDismissRecovery(true)}
              className="px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[12.5px] font-medium transition-colors whitespace-nowrap"
            >
              {t.resumeBtn}
            </button>
            <button
              type="button"
              onClick={() => onDismissRecovery(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0E1526] hover:bg-[#162033] text-slate-300 text-[12.5px] font-medium transition-colors whitespace-nowrap"
            >
              {t.discardBtn}
            </button>
          </div>
        </div>
      )}

      {/* 4-Cell Queue Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: t.statActive, value: activeCount, tone: 'text-sky-300' },
          { label: t.statDone, value: doneCount, tone: 'text-emerald-300' },
          { label: t.statSkipped, value: skippedCount + cancelledCount, tone: 'text-amber-300' },
          { label: t.statFailed, value: failedCount, tone: 'text-red-300' },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-xl bg-[#111827] border border-slate-800/90 px-4 py-3"
          >
            <div className="text-[12px] text-slate-400">{stat.label}</div>
            <div className={`text-[20px] font-semibold font-mono-tabular mt-0.5 ${stat.tone}`}>
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      {/* Live Original vs Compressed Totals Strip (Displayed on the same page) */}
      {effectiveItems.length > 0 && totalOriginalBytes > 0 && (
        <div className="rounded-xl bg-[#0E1526] border border-slate-800/90 px-4 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <div className="text-[11px] text-slate-400">
                {locale === 'ar' ? 'الحجم الأصلي الإجمالي' : 'Original Total'}
              </div>
              <div className="text-[15px] font-semibold font-mono-tabular text-slate-200">
                <bdi dir="ltr">{formatBilingualBytes(totalOriginalBytes)[locale]}</bdi>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">
                {locale === 'ar' ? 'الحجم الجديد بعد الضغط' : 'Compressed Total'}
              </div>
              <div className="text-[15px] font-semibold font-mono-tabular text-sky-300">
                <bdi dir="ltr">
                  {finishedCount > 0 ? formatBilingualBytes(totalOutputBytes)[locale] : '—'}
                </bdi>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">
                {locale === 'ar' ? 'المساحة الموفرة' : 'Space Saved'}
              </div>
              <div className="text-[15px] font-semibold font-mono-tabular text-emerald-300">
                <bdi dir="ltr">
                  {finishedCount > 0
                    ? `${formatBilingualBytes(totalSavedBytes)[locale]} (−${totalSavedPercent}%)`
                    : '—'}
                </bdi>
              </div>
            </div>
          </div>

          {(onDownloadAll || onOpenExplorer) && finishedCount > 0 && (
            <button
              type="button"
              onClick={onDownloadAll ?? onOpenExplorer}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] active:scale-[0.98] text-white text-[12.5px] font-medium shadow-[var(--ms-glow-cta)] transition-all whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>
                {locale === 'ar' ? 'فتح وتنزيل المجلد بالكامل' : 'Open / Download Full Folder'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Queue List */}
      {effectiveItems.length === 0 ? (
        <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-10 text-center space-y-3">
          <Layers className="w-8 h-8 text-slate-500 mx-auto" />
          <h3 className="text-[15px] font-semibold text-slate-200">{t.emptyTitle}</h3>
          <p className="text-[13px] text-slate-400 max-w-md mx-auto">{t.emptyDesc}</p>
          <button
            type="button"
            onClick={onGoToOptimizer}
            className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[13px] font-medium transition-colors"
          >
            {t.emptyCta}
          </button>
        </div>
      ) : (
        <div className="rounded-xl bg-[#111827] border border-slate-800/90 divide-y divide-slate-800/80 overflow-hidden">
          {effectiveItems.map((item) => (
            <div
              key={item.id}
              className={`px-4 py-3.5 flex flex-wrap items-center justify-between gap-4 ${
                item.status === 'failed' ? 'bg-red-500/[0.04]' : 'hover:bg-[#162033]/60'
              }`}
            >
              <div className="flex items-center gap-3 min-w-[220px] flex-1">
                <MediaThumbnail
                  file={item}
                  imgClassName="max-w-full max-h-full object-contain"
                />

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-medium text-slate-100 truncate text-start">
                      <bdi dir="ltr">{item.fileName}</bdi>
                    </span>
                    <span className="text-[11.5px] text-slate-400 font-mono-tabular">
                      <bdi dir="ltr">
                        {item.originalSizeLabel[locale]}
                        {item.status === 'done' && (
                          <>
                            {' → '}
                            <span className="text-sky-300 font-semibold">
                              {item.optimizedSizeLabel[locale]}
                            </span>
                            <span className="text-emerald-300 ms-1.5">
                              ({item.savedDeltaLabel[locale]})
                            </span>
                          </>
                        )}
                      </bdi>
                    </span>
                    {item.status === 'done' && (
                      <span className="px-1.5 py-0.5 rounded text-[10.5px] font-mono-tabular bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        {item.targetFormatLabel[locale]}
                      </span>
                    )}
                    {item.customSettings && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-sky-500/20 text-sky-300 font-medium">
                        {locale === 'ar' ? 'مخصص' : 'Custom'}
                      </span>
                    )}
                  </div>

                  {/* Progress Track */}
                  <div className="w-full max-w-md h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-[width] duration-300 ${
                        item.status === 'failed'
                          ? 'bg-red-500'
                          : item.status === 'skipped'
                            ? 'bg-amber-500'
                            : item.status === 'done'
                              ? 'bg-emerald-500'
                              : 'bg-gradient-to-r from-[#38BDF8] via-[#2563EB] to-[#7C3AED]'
                      }`}
                      style={{ width: `${item.status === 'failed' ? 100 : item.progress}%` }}
                    />
                  </div>

                  {(item.status === 'skipped' || item.status === 'failed') && (
                    <p
                      className={`text-[12px] ${
                        item.status === 'failed' ? 'text-red-300' : 'text-amber-300'
                      }`}
                    >
                      {item.decisionTitle[locale]}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <StatusIndicator
                  status={viewState === 'loading' ? 'analyzing' : item.status}
                  locale={locale}
                  progress={item.status === 'processing' ? item.progress : undefined}
                />

                {item.status === 'done' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPreviewItem(item)}
                      title={locale === 'ar' ? 'معاينة النتيجة (قبل/بعد)' : 'Preview Before/After'}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-[12px] text-sky-200 transition-colors whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{locale === 'ar' ? 'معاينة' : 'Preview'}</span>
                    </button>
                    {onOpenItemFolder && (
                      <button
                        type="button"
                        onClick={() => onOpenItemFolder(item)}
                        title={locale === 'ar' ? 'فتح مكان الملف المحسّن' : 'Reveal in Explorer'}
                        className="p-1.5 rounded-md text-slate-300 hover:text-sky-300 hover:bg-slate-800 transition-colors"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </>
                )}

                {item.status !== 'done' && item.status !== 'skipped' && !isRunning && (
                  <button
                    type="button"
                    onClick={() => setEditingItem(item)}
                    title={locale === 'ar' ? 'تخصيص إعدادات هذا الملف' : 'Customize this file settings'}
                    className={`p-1.5 rounded-md transition-colors ${
                      item.customSettings
                        ? 'text-sky-400 bg-sky-500/15 border border-sky-500/30'
                        : 'text-slate-400 hover:text-sky-300 hover:bg-slate-800'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                )}

                {item.status === 'failed' ? (
                  <button
                    type="button"
                    onClick={() => onRetryItem(item.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-700 bg-[#0E1526] hover:bg-[#1E293B] text-[12px] text-slate-200 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t.retryItem}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onCancelItem(item.id)}
                    title={t.cancelItem}
                    className="p-1.5 rounded-md text-slate-400 hover:text-red-300 hover:bg-red-500/10 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Processing Completed Actions Banner */}
      {effectiveItems.length > 0 && activeCount === 0 && (doneCount > 0 || skippedCount > 0) && (
        <div className="rounded-xl bg-gradient-to-r from-emerald-950/40 via-sky-950/30 to-[#111827] border border-emerald-500/35 p-4 flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h3 className="text-[14.5px] font-semibold text-emerald-200">
                {locale === 'ar' ? 'اكتملت معالجة الملفات بنجاح!' : 'All media files processed successfully!'}
              </h3>
              <p className="text-[12.5px] text-slate-300">
                {locale === 'ar'
                  ? `تم إنجاز ${doneCount} ملفات (${skippedCount} أُبقي الأصل) · وفر ${formatBilingualBytes(totalSavedBytes).ar} (${totalSavedPercent}%)`
                  : `Completed ${doneCount} file(s) (${skippedCount} kept original) · Saved ${formatBilingualBytes(totalSavedBytes).en} (${totalSavedPercent}%)`}
              </p>
              {outputFolder && (
                <p className="text-[11.5px] text-slate-400 font-mono-tabular mt-0.5 truncate max-w-lg" dir="ltr">
                  {outputFolder}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(onDownloadAll || onOpenExplorer) && (
              <button
                type="button"
                onClick={onDownloadAll ?? onOpenExplorer}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] active:scale-[0.98] text-[12.5px] font-semibold text-white shadow-[var(--ms-glow-cta)] transition-all whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>{locale === 'ar' ? 'تنزيل / فتح المجلد بالكامل' : 'Open Full Output Folder'}</span>
              </button>
            )}
            {onOpenExplorer && onDownloadAll && (
              <button
                type="button"
                onClick={onOpenExplorer}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] active:scale-[0.98] text-[12.5px] font-medium text-slate-100 transition-all whitespace-nowrap"
              >
                <FolderOpen className="w-4 h-4 text-sky-400" />
                <span>{locale === 'ar' ? 'فتح مجلد المخرجات' : 'Open Output Folder'}</span>
              </button>
            )}
            {onGoToDownloads && (
              <button
                type="button"
                onClick={onGoToDownloads}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] active:scale-[0.98] text-[12.5px] font-medium text-slate-100 transition-all whitespace-nowrap"
              >
                <Download className="w-4 h-4 text-sky-400" />
                <span>{locale === 'ar' ? 'مركز التنزيل' : 'Download Center'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onGoToResults}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] active:scale-[0.98] text-white text-[13px] font-semibold shadow-[var(--ms-glow-cta)] transition-all whitespace-nowrap"
            >
              <span>{t.goToResults}</span>
              <ArrowRight className="w-4 h-4 rtl:-scale-x-100" />
            </button>
          </div>
        </div>
      )}

      {/* Footer CTA to Results */}
      {effectiveItems.length > 0 && activeCount > 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onGoToResults}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-sky-500/40 bg-[#2563EB]/15 hover:bg-[#2563EB]/25 active:scale-[0.98] text-sky-200 text-[13px] font-medium transition-all whitespace-nowrap"
          >
            <span>{t.goToResults}</span>
            <ArrowRight className="w-4 h-4 rtl:-scale-x-100" />
          </button>
        </div>
      )}

      {/* Per-Item Customization Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#0F172A] border border-slate-700 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-sky-400" />
                <span>{locale === 'ar' ? 'تخصيص إعدادات الملف' : 'Custom Item Settings'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="text-slate-400 hover:text-slate-100 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-300 font-mono truncate bg-slate-900/60 p-2 rounded-lg border border-slate-800">
              <bdi dir="ltr">{editingItem.fileName}</bdi>
            </div>

            {/* Target Format */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">
                {locale === 'ar' ? 'صيغة الإخراج المستهدفة' : 'Target Output Format'}
              </label>
              <select
                value={editingItem.customSettings?.targetFormat ?? 'auto'}
                onChange={(e) => {
                  const fmt = e.target.value as OutputFormat;
                  setEditingItem({
                    ...editingItem,
                    customSettings: { ...editingItem.customSettings, targetFormat: fmt },
                  });
                }}
                className="w-full bg-[#1E293B] border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-100"
              >
                <option value="auto">{locale === 'ar' ? 'تلقائي (Auto)' : 'Auto'}</option>
                <option value="webp">WebP</option>
                <option value="avif">AVIF</option>
                <option value="png">PNG</option>
                <option value="jpeg">JPEG</option>
              </select>
            </div>

            {/* Quality Slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>{locale === 'ar' ? 'جودة الضغط' : 'Compression Quality'}</span>
                <span className="font-mono text-sky-400 font-semibold">
                  {editingItem.customSettings?.quality ?? 82}%
                </span>
              </div>
              <input
                type="range"
                min="20"
                max="100"
                value={editingItem.customSettings?.quality ?? 82}
                onChange={(e) => {
                  const q = parseInt(e.target.value, 10);
                  setEditingItem({
                    ...editingItem,
                    customSettings: { ...editingItem.customSettings, quality: q },
                  });
                }}
                className="w-full accent-sky-500 cursor-pointer"
              />
            </div>

            {/* Max Dimensions */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">
                  {locale === 'ar' ? 'أقصى عرض (px)' : 'Max Width (px)'}
                </label>
                <input
                  type="number"
                  placeholder={locale === 'ar' ? 'مثال: 1920' : 'e.g. 1920'}
                  value={editingItem.customSettings?.maxWidth ?? ''}
                  onChange={(e) => {
                    const val = e.target.value ? parseInt(e.target.value, 10) : undefined;
                    setEditingItem({
                      ...editingItem,
                      customSettings: { ...editingItem.customSettings, maxWidth: val },
                    });
                  }}
                  className="w-full bg-[#1E293B] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">
                  {locale === 'ar' ? 'أقصى ارتفاع (px)' : 'Max Height (px)'}
                </label>
                <input
                  type="number"
                  placeholder={locale === 'ar' ? 'مثال: 1080' : 'e.g. 1080'}
                  value={editingItem.customSettings?.maxHeight ?? ''}
                  onChange={(e) => {
                    const val = e.target.value ? parseInt(e.target.value, 10) : undefined;
                    setEditingItem({
                      ...editingItem,
                      customSettings: { ...editingItem.customSettings, maxHeight: val },
                    });
                  }}
                  className="w-full bg-[#1E293B] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  if (onUpdateItemSettings && editingItem) {
                    onUpdateItemSettings(editingItem.id, editingItem.customSettings || {});
                  }
                  setEditingItem(null);
                }}
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-xs font-medium transition-colors"
              >
                {locale === 'ar' ? 'حفظ التخصيص' : 'Save Custom Settings'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Result Before/After Preview Modal (Right on Queue Page) */}
      {previewItem && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl bg-[#0B1120] border border-slate-700 rounded-2xl p-5 shadow-2xl space-y-4 my-auto">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-slate-100 truncate">
                  <bdi dir="ltr">{previewItem.fileName}</bdi>
                </h3>
                <p className="text-[12px] text-slate-400 font-mono-tabular">
                  <bdi dir="ltr">
                    {previewItem.originalSizeLabel[locale]} → {previewItem.optimizedSizeLabel[locale]} ({previewItem.savedDeltaLabel[locale]})
                  </bdi>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <BeforeAfterViewer
              file={previewItem}
              locale={locale}
              onDownloadSingle={onDownloadSingle ?? (() => onOpenExplorer?.())}
              onCopySnippet={(snippet) => {
                if (navigator.clipboard?.writeText) {
                  navigator.clipboard.writeText(snippet).catch(() => {});
                }
              }}
              onOpenExplorer={onOpenItemFolder}
            />
          </div>
        </div>
      )}
    </div>
  );
};

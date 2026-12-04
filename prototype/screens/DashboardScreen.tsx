import React, { useState, useEffect } from 'react';
import {
  ArrowUpRight,
  Database,
  FileArchive,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  UploadCloud,
} from 'lucide-react';
import type {
  Locale,
  OptimizationMode,
  OutputFormat,
  ScreenId,
  ViewStateMode,
} from '../types';
import type { BatchRecord, GlobalBatchStats } from '../../shared/contracts';
import {
  fetchGlobalStats,
  fetchBatches,
  formatBytes,
  formatSavings,
  formatTimestamp,
} from '../../src/services/batchService';
import { isDesktopEnvironment } from '../../src/services/settingsService';
import { getCopy } from '../i18n/translations';
import { LogoMark } from '../components/LogoMark';

interface DashboardScreenProps {
  locale: Locale;
  viewState?: ViewStateMode;
  batches?: BatchRecord[];
  stats?: GlobalBatchStats;
  onDropSampleImages: () => void;
  onDropSampleZip: () => void;
  onDropFiles?: (files: File[]) => void;
  onPickImages?: () => void;
  onPickFolder?: () => void;
  onSelectPreset: (mode: OptimizationMode, target: OutputFormat) => void;
  onNavigate: (screen: ScreenId) => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  locale,
  viewState,
  batches: propsBatches,
  stats: propsStats,
  onDropSampleImages,
  onDropSampleZip,
  onDropFiles,
  onPickImages,
  onPickFolder,
  onSelectPreset,
  onNavigate,
}) => {
  const t = getCopy(locale).dashboard;
  const globalCopy = getCopy(locale);
  const [dragOver, setDragOver] = useState(false);

  // Live SQLite state
  const [liveBatches, setLiveBatches] = useState<BatchRecord[]>(propsBatches ?? []);
  const [liveStats, setLiveStats] = useState<GlobalBatchStats | null>(propsStats ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(
    !propsBatches && !propsStats && viewState !== 'populated' && viewState !== 'empty'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Load real batches and statistics from SQLite
  useEffect(() => {
    if (propsBatches || propsStats) {
      if (propsBatches) setLiveBatches(propsBatches);
      if (propsStats) setLiveStats(propsStats);
      setIsLoading(false);
      return;
    }

    let active = true;

    const loadData = async () => {
      setIsLoading(true);
      setErrorMessage(null);

      try {
        const [statsRes, batchesRes] = await Promise.all([
          fetchGlobalStats(),
          fetchBatches({ limit: 10, orderBy: 'created_at', orderDir: 'DESC' }),
        ]);

        if (!active) return;

        if (statsRes.ok) {
          setLiveStats(statsRes.data);
        }
        if (batchesRes.ok) {
          setLiveBatches(batchesRes.data);
        }
      } catch (err) {
        if (active) {
          setErrorMessage(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };

    loadData();

    return () => {
      active = false;
    };
  }, [propsBatches, propsStats]);

  const handlePresetClick = (presetId: string) => {
    if (presetId === 'smart_auto') onSelectPreset('smart_auto', 'auto');
    else if (presetId === 'website_ready') onSelectPreset('balanced', 'website_ready');
    else onSelectPreset('best_quality', 'auto');
  };

  const isWebPreview = !isDesktopEnvironment();
  const hasBatches = liveBatches.length > 0;
  const showEmpty = !isLoading && !hasBatches;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Welcome Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <LogoMark size={28} />
            <h1 className="text-[24px] font-semibold tracking-tight text-slate-50">
              {t.welcomeTitle}
            </h1>
          </div>
          <p className="text-[14px] text-slate-400 max-w-2xl">{t.welcomeDesc}</p>
        </div>

        <span className="text-[12px] text-slate-400 font-medium">
          {globalCopy.titlebar.mvpNote}
        </span>
      </div>

      {/* Web Preview Notice (if outside Electron) */}
      {isWebPreview && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[12.5px] flex items-center justify-between">
          <span>
            {locale === 'ar'
              ? 'وضع المعاينة (Web Preview): يتم عرض الواجهة فقط دون اتصال بقاعدة بيانات SQLite المحلية.'
              : 'Web Preview mode: Running in browser preview without local SQLite persistence.'}
          </span>
          <span className="text-[11.5px] font-mono opacity-80">Electron Offline</span>
        </div>
      )}

      {/* Hero Dropzone (Sole Atmospheric Glow Anchor) */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const droppedFiles = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
          if (droppedFiles.length > 0 && onDropFiles) {
            onDropFiles(droppedFiles);
          } else if (isWebPreview) {
            onDropSampleImages();
          }
        }}
        style={{ backgroundImage: 'var(--ms-glow-dropzone)' }}
        className={`relative rounded-2xl border-[1.5px] border-dashed px-6 py-10 text-center transition-colors ${
          dragOver
            ? 'border-[#38BDF8] bg-[#2563EB]/10'
            : 'border-slate-700/80 bg-[#0E1526]/90 hover:border-slate-600'
        }`}
      >
        <div className="mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-[#38BDF8]/20 via-[#2563EB]/25 to-[#7C3AED]/25 border border-sky-500/30 flex items-center justify-center mb-4">
          <UploadCloud className="w-7 h-7 text-sky-400" />
        </div>

        <h2 className="text-[18px] font-semibold text-slate-100">
          {dragOver ? t.dropActive : t.dropTitle}
        </h2>
        <p className="mt-1.5 text-[13.5px] text-slate-400 max-w-xl mx-auto">
          {t.dropSubtitle}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onPickImages ?? onDropSampleImages}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[13px] font-medium shadow-[var(--ms-glow-cta)] transition-colors whitespace-nowrap shrink-0"
          >
            <ImageIcon className="w-4 h-4" />
            <span>{t.btnPickImages}</span>
          </button>

          <button
            type="button"
            onClick={onPickFolder ?? onDropSampleImages}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] text-slate-100 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-4 h-4 text-sky-400" />
            <span>{t.btnPickFolder}</span>
          </button>

          {isWebPreview && (
            <button
              type="button"
              onClick={onDropSampleZip}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] text-slate-100 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <FileArchive className="w-4 h-4 text-violet-400" />
              <span>{t.btnPickZip}</span>
            </button>
          )}
        </div>

        <p className="mt-5 text-[12px] text-slate-500">{t.supportedFormats}</p>
      </div>

      {/* Quick-Start Presets (3 Cards Max) */}
      <section className="space-y-3">
        <div>
          <h3 className="text-[16px] font-semibold text-slate-100">{t.presetsTitle}</h3>
          <p className="text-[13px] text-slate-400">{t.presetsSubtitle}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {t.presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handlePresetClick(preset.id)}
              className="text-start p-4 rounded-xl bg-[#111827] border border-slate-800/90 hover:border-sky-500/45 hover:bg-[#162033] transition-colors flex flex-col justify-between gap-3 group"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[15px] font-semibold text-slate-100 flex items-center gap-1.5">
                    {preset.id === 'smart_auto' && (
                      <Sparkles className="w-4 h-4 text-violet-400 shrink-0" />
                    )}
                    {preset.title}
                  </span>
                  <span className="text-[11.5px] font-medium text-sky-400 whitespace-nowrap">
                    {preset.badge}
                  </span>
                </div>
                <p className="text-[13px] text-slate-400 leading-relaxed">{preset.desc}</p>
              </div>
              <div className="flex items-center gap-1 text-[12.5px] font-medium text-slate-300 group-hover:text-sky-300">
                <span>{globalCopy.nav.optimizer}</span>
                <ArrowUpRight className="w-3.5 h-3.5 rtl:-scale-x-100" />
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Live Global Statistics Banner (Rendered when SQLite has completed batches) */}
      {liveStats && liveStats.totalBatches > 0 && (
        <section className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
          <div className="p-4 rounded-xl bg-[#111827] border border-slate-800/90 flex flex-col justify-between">
            <span className="text-[12px] font-medium text-slate-400">
              {locale === 'ar' ? 'إجمالي الدفعات' : 'Total Batches'}
            </span>
            <span className="text-[20px] font-semibold font-mono-tabular text-slate-100 mt-1">
              {liveStats.totalBatches}
            </span>
          </div>

          <div className="p-4 rounded-xl bg-[#111827] border border-slate-800/90 flex flex-col justify-between">
            <span className="text-[12px] font-medium text-slate-400">
              {locale === 'ar' ? 'الصور المعالجة' : 'Images Processed'}
            </span>
            <span className="text-[20px] font-semibold font-mono-tabular text-slate-100 mt-1">
              {liveStats.totalCompletedItems}
            </span>
          </div>

          <div className="p-4 rounded-xl bg-[#111827] border border-slate-800/90 flex flex-col justify-between">
            <span className="text-[12px] font-medium text-slate-400">
              {locale === 'ar' ? 'المساحة الموفرة' : 'Storage Saved'}
            </span>
            <span className="text-[20px] font-semibold font-mono-tabular text-sky-400 mt-1 flex items-center gap-1">
              <TrendingDown className="w-4 h-4" />
              {formatBytes(liveStats.totalSavedBytes)}
            </span>
          </div>

          <div className="p-4 rounded-xl bg-[#111827] border border-slate-800/90 flex flex-col justify-between">
            <span className="text-[12px] font-medium text-slate-400">
              {locale === 'ar' ? 'نسبة النجاح' : 'Success Rate'}
            </span>
            <span className="text-[20px] font-semibold font-mono-tabular text-emerald-400 mt-1">
              {liveStats.totalItems > 0
                ? `${Math.round((liveStats.totalCompletedItems / liveStats.totalItems) * 100)}%`
                : '100%'}
            </span>
          </div>
        </section>
      )}

      {/* Recent Batches from SQLite / View State Handling */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-[16px] font-semibold text-slate-100">{t.recentTitle}</h3>
            <p className="text-[13px] text-slate-400">{t.recentSubtitle}</p>
          </div>
          <span className="text-[12px] text-slate-400 font-medium flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-sky-400" />
            <span>{locale === 'ar' ? 'سجل SQLite الحي' : 'Live SQLite'}</span>
          </span>
        </div>

        {isLoading ? (
          <div className="space-y-2">
            {[1, 2].map((i) => (
              <div
                key={i}
                className="h-[62px] rounded-xl bg-[#111827] border border-slate-800/80 px-4 flex items-center justify-between animate-pulse"
              >
                <div className="h-3.5 w-48 rounded bg-slate-800" />
                <div className="h-3.5 w-32 rounded bg-slate-800" />
              </div>
            ))}
          </div>
        ) : showEmpty ? (
          /* Genuine Empty State (when 0 batches in SQLite) */
          <div className="rounded-xl bg-[#111827] border border-slate-800/80 p-8 text-center space-y-3">
            <Layers className="w-8 h-8 text-slate-500 mx-auto" />
            <h4 className="text-[15px] font-semibold text-slate-200">{t.emptyTitle}</h4>
            <p className="text-[13px] text-slate-400 max-w-md mx-auto">{t.emptyDesc}</p>
            <button
              type="button"
              onClick={!isWebPreview && onPickImages ? onPickImages : onDropSampleImages}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[13px] font-medium transition-colors"
            >
              {!isWebPreview && onPickImages ? t.btnPickImages : t.emptyCta}
            </button>
          </div>
        ) : (
          /* Real Batches List from SQLite */
          <div className="rounded-xl bg-[#111827] border border-slate-800/90 divide-y divide-slate-800/80 overflow-hidden">
            {liveBatches.map((batch) => {
              const savings = formatSavings(batch.totalOriginalBytes, batch.totalOutputBytes);
              const formattedDate = formatTimestamp(batch.createdAt, locale);

              return (
                <div
                  key={batch.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-[#162033]/70 transition-colors"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[14px] font-medium text-slate-100 truncate">
                      {batch.name}
                    </div>
                    <div className="text-[12px] text-slate-400 flex flex-wrap items-center gap-2 font-mono-tabular">
                      <span>
                        {batch.totalItems} {locale === 'ar' ? 'عنصر' : 'items'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{batch.mode.replace('_', ' ')}</span>
                      {formattedDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formattedDate}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <div className="text-end font-mono-tabular">
                      <div className="text-[12.5px] text-slate-200">
                        <bdi dir="ltr">
                          {formatBytes(batch.totalOriginalBytes)} → {formatBytes(batch.totalOutputBytes)}
                        </bdi>
                      </div>
                      <div className="text-[11.5px] text-sky-400">
                        {savings.savedLabel} ({savings.percentLabel})
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('results')}
                        className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0E1526] hover:bg-[#1E293B] text-[12px] font-medium text-slate-200 transition-colors whitespace-nowrap"
                      >
                        {t.openResults}
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('downloads')}
                        className="px-3 py-1.5 rounded-lg bg-[#2563EB]/15 border border-[#2563EB]/40 hover:bg-[#2563EB]/25 text-[12px] font-medium text-sky-300 transition-colors whitespace-nowrap"
                      >
                        {t.openDownloads}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Calm Privacy Footnote */}
      <div className="flex items-center gap-2 text-[12px] text-slate-500 pt-1">
        <ShieldCheck className="w-4 h-4 text-emerald-500/80 shrink-0" />
        <span>{t.privacyFoot}</span>
      </div>
    </div>
  );
};

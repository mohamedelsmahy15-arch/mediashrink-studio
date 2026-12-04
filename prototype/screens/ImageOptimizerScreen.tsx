import React, { useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  FolderPlus,
  ImagePlus,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  Locale,
  MetadataPolicy,
  OptimizationMode,
  OutputFormat,
  SampleFileItem,
  ViewStateMode,
} from '../types';
import { getCopy } from '../i18n/translations';
import { MediaThumbnail } from '../components/MediaThumbnail';
import { StatusIndicator } from '../components/StatusIndicator';
import { getOptimizerInputStatus, splitOptimizerFiles } from '../utils/optimizerState';
import { isDesktopEnvironment } from '../../src/services/settingsService';

interface ImageOptimizerScreenProps {
  locale: Locale;
  viewState: ViewStateMode;
  files: SampleFileItem[];
  mode: OptimizationMode;
  targetFormat: OutputFormat;
  metadataPolicy: MetadataPolicy;
  maxDimension?: number;
  onChangeMode: (mode: OptimizationMode) => void;
  onChangeTarget: (target: OutputFormat) => void;
  onChangeMetadata: (policy: MetadataPolicy) => void;
  onChangeMaxDimension?: (maxDim: number | undefined) => void;
  onLoadSamples: () => void;
  onPickImages?: () => void;
  onPickFolder?: () => void;
  onDropFiles?: (files: File[]) => void;
  onClearFiles: () => void;
  onRemoveFile: (id: string) => void;
  onStartOptimization: () => void;
}

export const ImageOptimizerScreen: React.FC<ImageOptimizerScreenProps> = ({
  locale,
  viewState,
  files,
  mode,
  targetFormat,
  metadataPolicy,
  maxDimension,
  onChangeMode,
  onChangeTarget,
  onChangeMetadata,
  onChangeMaxDimension,
  onLoadSamples,
  onPickImages,
  onPickFolder,
  onDropFiles,
  onClearFiles,
  onRemoveFile,
  onStartOptimization,
}) => {
  const t = getCopy(locale).optimizer;
  const [filter, setFilter] = useState<'all' | 'ready' | 'alerts'>('all');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [customTarget, setCustomTarget] = useState('250 KB');
  const [localResizeOption, setLocalResizeOption] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const isDesktop = isDesktopEnvironment();

  const resizeOption =
    onChangeMaxDimension !== undefined
      ? maxDimension === 1920
        ? 1
        : maxDimension === 1200
          ? 2
          : maxDimension === 720
            ? 3
            : 0
      : localResizeOption;

  const handleResizeChange = (idx: number) => {
    const dim = idx === 1 ? 1920 : idx === 2 ? 1200 : idx === 3 ? 720 : undefined;
    if (onChangeMaxDimension) {
      onChangeMaxDimension(dim);
    } else {
      setLocalResizeOption(idx);
    }
  };

  const effectiveFiles =
    viewState === 'empty'
      ? []
      : viewState === 'failed'
        ? files.filter((f) => f.status === 'failed' || Boolean(f.extensionMismatch))
        : files;

  const { validFiles, rejectedFiles } = splitOptimizerFiles(effectiveFiles);

  const filteredFiles = effectiveFiles.filter((f) => {
    if (filter === 'ready') return f.status !== 'failed';
    if (filter === 'alerts') return f.status === 'failed' || Boolean(f.extensionMismatch);
    return true;
  });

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
            onClick={onPickImages ?? onLoadSamples}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] text-[12.5px] font-medium text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            <ImagePlus className="w-4 h-4 text-sky-400" />
            <span>{t.addImages}</span>
          </button>
          <button
            type="button"
            onClick={onPickFolder ?? onLoadSamples}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] text-[12.5px] font-medium text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-4 h-4 text-violet-400" />
            <span>{t.addFolder}</span>
          </button>
          <button
            type="button"
            onClick={onClearFiles}
            disabled={effectiveFiles.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-800 bg-[#0E1526] hover:bg-[#162033] disabled:opacity-40 text-[12.5px] font-medium text-slate-300 transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t.clearList}</span>
          </button>
        </div>
      </div>

      {/* Split Workspace: File List / Optimization Controls (stacks cleanly < 1280px) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* File List Area (supports direct Drag & Drop in Desktop & Web Preview) */}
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
            }
          }}
          className={`xl:col-span-8 min-w-0 space-y-3 rounded-xl transition-colors ${
            dragOver ? 'ring-2 ring-[#38BDF8]/70 bg-[#2563EB]/5' : ''
          }`}
        >
          {/* Filter Segmented Control + Accepted vs Rejected Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex items-center gap-1 bg-[#090E1A] border border-slate-800 rounded-lg p-1">
              {(
                [
                  { id: 'all', label: t.filterAll },
                  { id: 'ready', label: t.filterReady },
                  { id: 'alerts', label: t.filterAlerts },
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

            <div className="flex flex-wrap items-center gap-3 text-[12px] font-mono-tabular">
              <span data-testid="optimizer-accepted-count" className="text-emerald-300">
                {t.acceptedCountLabel}: {validFiles.length}
              </span>
              <span
                data-testid="optimizer-rejected-count"
                className={rejectedFiles.length > 0 ? 'text-red-300' : 'text-slate-400'}
              >
                {t.rejectedCountLabel}: {rejectedFiles.length}
              </span>
              <span className="text-slate-400">
                {filteredFiles.length} / {effectiveFiles.length}
              </span>
            </div>
          </div>

          {effectiveFiles.length > 0 && (
            <div
              onClick={onPickImages}
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-dashed border-slate-700/80 bg-[#0E1526]/80 hover:border-sky-500/50 cursor-pointer transition-colors text-[12.5px] text-slate-300"
            >
              <span>
                {locale === 'ar'
                  ? 'اسحب وأفلت صورًا أو فيديوهات إضافية هنا، أو اضغط لإضافة المزيد'
                  : 'Drag & drop more photos or videos here, or click to browse'}
              </span>
              <span className="text-[11.5px] text-sky-400 font-medium whitespace-nowrap">
                {t.addImages}
              </span>
            </div>
          )}

          {/* States */}
          {viewState === 'loading' ? (
            <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-4 space-y-3">
              {[1, 2, 3].map((row) => (
                <div
                  key={row}
                  className="flex items-center justify-between gap-3 py-2 border-b last:border-b-0 border-slate-800/60 animate-pulse"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-slate-800" />
                    <div className="space-y-1.5">
                      <div className="h-3.5 w-44 rounded bg-slate-800" />
                      <div className="h-3 w-28 rounded bg-slate-800/80" />
                    </div>
                  </div>
                  <div className="h-5 w-20 rounded bg-slate-800" />
                </div>
              ))}
            </div>
          ) : filteredFiles.length === 0 ? (
            <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-10 text-center space-y-3">
              <ImagePlus className="w-8 h-8 text-slate-500 mx-auto" />
              <h3 className="text-[15px] font-semibold text-slate-200">{t.emptyTitle}</h3>
              <p className="text-[13px] text-slate-400 max-w-md mx-auto">{t.emptyDesc}</p>
              <button
                type="button"
                onClick={isDesktop && onPickImages ? onPickImages : onLoadSamples}
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[13px] font-medium transition-colors"
              >
                {isDesktop && onPickImages ? t.addImages : t.emptyCta}
              </button>
            </div>
          ) : (
            <div className="rounded-xl bg-[#111827] border border-slate-800/90 overflow-hidden">
              <div className="overflow-x-auto">
                <table data-testid="optimizer-table" className="w-full text-[13px] text-start">
                  <thead className="bg-[#0E1526] border-b border-slate-800 text-[12px] text-slate-400">
                    <tr>
                      <th className="py-2.5 px-3.5 font-medium text-start">{t.colFile}</th>
                      <th className="hidden 2xl:table-cell py-2.5 px-3 font-medium text-end whitespace-nowrap">
                        {t.colDimensions}
                      </th>
                      <th className="py-2.5 px-3 font-medium text-end whitespace-nowrap">
                        {t.colSize}
                      </th>
                      <th className="py-2.5 px-3 font-medium text-start">{t.colStatus}</th>
                      <th className="py-2.5 px-3 font-medium text-end">{t.colAction}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {filteredFiles.map((file) => (
                      <tr
                        key={file.id}
                        className={`transition-colors ${
                          file.status === 'failed'
                            ? 'bg-red-500/[0.04] hover:bg-red-500/[0.08]'
                            : 'hover:bg-[#162033]/75'
                        }`}
                      >
                        <td className="py-3 px-3.5 max-w-[320px]">
                          <div className="flex items-start gap-3">
                            <MediaThumbnail
                              file={file}
                              imgClassName="max-w-full max-h-full object-contain"
                            />

                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="text-[13.5px] font-medium text-slate-100 truncate text-start">
                                <bdi dir="ltr">{file.fileName}</bdi>
                              </div>
                              <div className="text-[12px] text-slate-400 flex flex-wrap items-center gap-1.5">
                                <span className="font-mono-tabular text-sky-300">
                                  {file.detectedType}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{file.category[locale]}</span>
                                <span className="2xl:hidden" aria-hidden="true">·</span>
                                <bdi dir="ltr" className="2xl:hidden font-mono-tabular text-slate-300">
                                  {file.dimensions}
                                </bdi>
                              </div>
                              {file.extensionMismatch && (
                                <div className="text-[11.5px] text-amber-300">
                                  {locale === 'ar'
                                    ? `تنبيه امتداد: النوع الحقيقي ${file.detectedType} رغم الامتداد ${file.claimedExtension}`
                                    : `Extension notice: actual format is ${file.detectedType} despite ${file.claimedExtension}`}
                                </div>
                              )}
                              {file.status === 'failed' && (file.suggestedAction || file.whyExplanation) && (
                                <div className="text-[11.5px] text-red-300">
                                  {(file.whyExplanation?.[locale] || file.suggestedAction?.[locale])}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="hidden 2xl:table-cell py-3 px-3 text-end font-mono-tabular text-[12px] text-slate-300 whitespace-nowrap">
                          <bdi dir="ltr">{file.dimensions}</bdi>
                        </td>
                        <td className="py-3 px-3 text-end font-mono-tabular text-[12px] text-slate-200 whitespace-nowrap">
                          <bdi dir="ltr">{file.originalSizeLabel[locale]}</bdi>
                        </td>
                        <td className="py-3 px-3">
                          <StatusIndicator
                            status={getOptimizerInputStatus(file.status)}
                            locale={locale}
                          />
                        </td>
                        <td className="py-3 px-3 text-end">
                          <button
                            type="button"
                            onClick={() => onRemoveFile(file.id)}
                            title={t.clearList}
                            className="p-1.5 rounded-md text-slate-400 hover:text-red-300 hover:bg-red-500/10 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Optimization Settings Panel (Progressive Disclosure: 3 Primary Controls + Advanced Drawer) */}
        <aside className="xl:col-span-4 min-w-0 bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-5">
          <div>
            <h2 className="text-[16px] font-semibold text-slate-100">{t.panelTitle}</h2>
            <p className="text-[12px] text-slate-400 mt-0.5">{t.panelRuleNote}</p>
          </div>

          {/* Control 1: Optimization Mode */}
          <div className="space-y-2">
            <label className="block text-[13px] font-medium text-slate-200">
              {t.opt1Label}
            </label>
            <div className="grid grid-cols-1 gap-1.5">
              {(
                [
                  'smart_auto',
                  'balanced',
                  'best_quality',
                  'smallest_size',
                ] as OptimizationMode[]
              ).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangeMode(m)}
                  className={`text-start px-3 py-2 rounded-lg border text-[13px] font-medium transition-colors ${
                    mode === m
                      ? 'bg-[#2563EB]/15 border-[#3B82F6] text-white'
                      : 'bg-[#090E1A] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {t.modes[m]}
                </button>
              ))}
            </div>
            <div className="p-2.5 rounded-lg bg-[#090E1A] border border-slate-800/90 text-[12px] text-slate-300 leading-relaxed">
              {t.modeDesc[mode]}
            </div>

            {mode === 'custom_target' && (
              <div className="pt-1 space-y-1.5">
                <input
                  type="text"
                  dir="ltr"
                  value={customTarget}
                  onChange={(e) => setCustomTarget(e.target.value)}
                  placeholder={t.customTargetPlaceholder}
                  className="w-full px-3 py-1.5 rounded-lg bg-[#090E1A] border border-slate-700 text-[13px] font-mono-tabular text-slate-100 focus:outline-none focus:border-[#38BDF8]"
                />
                <p className="text-[11.5px] text-amber-300">{t.customTargetHint}</p>
              </div>
            )}
          </div>

          {/* Control 2: Target Format / Website Ready */}
          <div className="space-y-2 pt-2 border-t border-slate-800/80">
            <label
              htmlFor="target-format-select"
              className="block text-[13px] font-medium text-slate-200"
            >
              {t.opt2Label}
            </label>
            <select
              id="target-format-select"
              value={targetFormat}
              onChange={(e) => onChangeTarget(e.target.value as OutputFormat)}
              className="w-full px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-700/80 text-[13px] text-slate-100 focus:outline-none focus:border-[#38BDF8]"
            >
              {(Object.keys(t.targets) as (keyof typeof t.targets)[]).map((fmt) => (
                <option key={fmt} value={fmt}>
                  {t.targets[fmt]}
                </option>
              ))}
            </select>
          </div>

          {/* Control 3: Max Resolution / Resize (Always visible for easy Video & Image reduction) */}
          <div className="space-y-2 pt-2 border-t border-slate-800/80">
            <label
              htmlFor="resize-dimension-select"
              className="block text-[13px] font-medium text-slate-200"
            >
              {t.resizeLabel}
            </label>
            <select
              id="resize-dimension-select"
              value={resizeOption}
              onChange={(e) => handleResizeChange(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-700/80 text-[13px] text-slate-100 focus:outline-none focus:border-[#38BDF8]"
            >
              {t.resizeOptions.map((opt, idx) => (
                <option key={opt} value={idx}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          {/* Collapsible Advanced Settings */}
          <div className="pt-2 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => setAdvancedOpen((o) => !o)}
              className="w-full flex items-center justify-between gap-2 py-1.5 text-[13px] font-medium text-slate-300 hover:text-white transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
                <span>{t.advancedToggle}</span>
              </span>
              {advancedOpen ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {advancedOpen && (
              <div className="mt-3 space-y-4 pt-3 border-t border-slate-800/70">

                <div className="space-y-1.5">
                  <label className="block text-[12px] font-medium text-slate-300">
                    {t.metadataLabel}
                  </label>
                  <div className="space-y-1.5">
                    {(Object.keys(t.metadataOptions) as MetadataPolicy[]).map((pol) => (
                      <label
                        key={pol}
                        className="flex items-start gap-2 text-[12px] text-slate-300 cursor-pointer"
                      >
                        <input
                          type="radio"
                          name="metadata-policy"
                          checked={metadataPolicy === pol}
                          onChange={() => onChangeMetadata(pol)}
                          className="mt-0.5 accent-[#2563EB]"
                        />
                        <span>{t.metadataOptions[pol]}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="text-[12px] font-medium text-slate-300">
                    {t.minGainLabel}
                  </div>
                  <p className="text-[11.5px] text-slate-400">{t.minGainValue}</p>
                </div>
              </div>
            )}
          </div>

          {/* Control 3: Primary Execution Action */}
          <div className="pt-2 space-y-2">
            <button
              type="button"
              data-testid="optimizer-start-btn"
              onClick={onStartOptimization}
              disabled={validFiles.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] disabled:opacity-40 disabled:pointer-events-none text-white text-[13.5px] font-semibold shadow-[var(--ms-glow-cta)] transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4 shrink-0" />
              <span>
                {validFiles.length === 0
                  ? t.opt3StartNoValid
                  : `${t.opt3StartCountPrefix} (${validFiles.length}) ${t.opt3StartCountUnit}`}
              </span>
            </button>
            <p className="flex items-start gap-1.5 text-[11.5px] text-slate-400 leading-relaxed">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span>{t.sacredNote}</span>
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
};

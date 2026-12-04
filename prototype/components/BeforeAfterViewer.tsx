import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Columns2,
  Copy,
  Download,
  Eye,
  Film,
  FolderOpen,
  Grid,
  HelpCircle,
  MoveHorizontal,
  ZoomIn,
} from 'lucide-react';
import type { Locale, SampleFileItem } from '../types';
import { getCopy } from '../i18n/translations';
import { StatusIndicator } from './StatusIndicator';
import { toMediaProtocolUrl } from '../../src/utils/mediaImport';

interface BeforeAfterViewerProps {
  file: SampleFileItem;
  locale: Locale;
  onDownloadSingle: (file: SampleFileItem) => void;
  onCopySnippet: (snippet: string) => void;
  onOpenExplorer?: (file: SampleFileItem) => void;
}

type CompareMode = 'slider' | 'side_by_side' | 'toggle';
type ZoomLevel = 'fit' | '100' | '200';

export const BeforeAfterViewer: React.FC<BeforeAfterViewerProps> = ({
  file,
  locale,
  onDownloadSingle,
  onCopySnippet,
  onOpenExplorer,
}) => {
  const t = getCopy(locale).results;
  const [mode, setMode] = useState<CompareMode>('slider');
  const [zoom, setZoom] = useState<ZoomLevel>('fit');
  const [checker, setChecker] = useState(false);
  const [splitPercent, setSplitPercent] = useState(52);
  const [showOriginalToggle, setShowOriginalToggle] = useState(false);
  const [copied, setCopied] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA'
      ) {
        return;
      }
      if (mode === 'toggle' && e.code === 'Space') {
        e.preventDefault();
        setShowOriginalToggle(true);
      }
      if (mode === 'slider') {
        if (e.key === 'ArrowLeft') setSplitPercent((p) => Math.max(5, p - 4));
        if (e.key === 'ArrowRight') setSplitPercent((p) => Math.min(95, p + 4));
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (mode === 'toggle' && e.code === 'Space') {
        setShowOriginalToggle(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [mode]);

  const updateSplitFromClientX = (clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(Math.min(96, Math.max(4, Math.round(ratio))));
  };

  const isVideo = file.mediaType === 'video' || file.detectedType === 'Video';
  const [videoShowOriginal, setVideoShowOriginal] = useState(false);

  const scaleClass =
    zoom === 'fit' ? 'scale-100' : zoom === '100' ? 'scale-[1.35]' : 'scale-[1.85]';

  const beforeSrc = file.proxyThumbnail
    ? file.proxyThumbnail
    : file.realPath
      ? toMediaProtocolUrl(file.realPath)
      : file.thumbnail;

  const afterSrc = file.outputPath
    ? toMediaProtocolUrl(file.outputPath)
    : (file.proxyThumbnail || file.thumbnail || beforeSrc);

  const hasOptimizedVideo = isVideo && Boolean(file.outputPath) && file.status === 'done';

  const baseName = file.fileName.replace(/\.[^.]+$/, '');
  const htmlSnippet = `<picture>
  <source type="image/avif" srcset="${baseName}-480.avif 480w, ${baseName}-960.avif 960w" />
  <source type="image/webp" srcset="${baseName}-480.webp 480w, ${baseName}-960.webp 960w" />
  <img src="${baseName}-960.jpg" alt="${baseName}" loading="lazy" decoding="async" />
</picture>`;

  const handleCopy = () => {
    onCopySnippet(htmlSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#111827] border border-slate-800/80 rounded-xl px-3.5 py-2.5">
        {isVideo ? (
          <>
            <div className="flex items-center gap-1 bg-[#090E1A] border border-slate-800 rounded-lg p-1">
              <button
                type="button"
                onClick={() => setMode('side_by_side')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode !== 'toggle'
                    ? 'bg-[#1E293B] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>{t.modeSideBySide}</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('toggle')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'toggle'
                    ? 'bg-[#1E293B] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>{locale === 'ar' ? 'مشغّل واحد (تبديل)' : 'Single Player'}</span>
              </button>
            </div>

            {mode === 'toggle' && (
              <div className="flex items-center gap-1 bg-[#090E1A] border border-slate-800 rounded-lg p-1">
                <button
                  type="button"
                  onClick={() => setVideoShowOriginal(false)}
                  className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
                    !videoShowOriginal ? 'bg-[#2563EB] text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.afterLabel}
                </button>
                <button
                  type="button"
                  onClick={() => setVideoShowOriginal(true)}
                  className={`px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
                    videoShowOriginal ? 'bg-[#1E293B] text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.beforeLabel}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex items-center gap-1 bg-[#090E1A] border border-slate-800 rounded-lg p-1">
              <button
                type="button"
                onClick={() => setMode('slider')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'slider'
                    ? 'bg-[#1E293B] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <MoveHorizontal className="w-3.5 h-3.5" />
                <span>{t.modeSlider}</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('side_by_side')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'side_by_side'
                    ? 'bg-[#1E293B] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>{t.modeSideBySide}</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('toggle')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'toggle'
                    ? 'bg-[#1E293B] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{t.modeToggle}</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 bg-[#090E1A] border border-slate-800 rounded-lg p-1">
                <ZoomIn className="w-3.5 h-3.5 text-slate-500 mx-1" />
                {(['fit', '100', '200'] as ZoomLevel[]).map((z) => (
                  <button
                    key={z}
                    type="button"
                    onClick={() => setZoom(z)}
                    className={`px-2 py-0.5 rounded text-[11.5px] font-mono-tabular transition-colors whitespace-nowrap ${
                      zoom === z
                        ? 'bg-[#1E293B] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {z === 'fit' ? t.zoomFit : `${z}%`}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setChecker((c) => !c)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  checker
                    ? 'bg-[#1E293B] border-sky-500/40 text-sky-300'
                    : 'bg-[#090E1A] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>{t.checkerToggle}</span>
              </button>
            </div>
          </>
        )}
      </div>

      {/* Stage Canvas */}
      <div
        className={`relative rounded-xl border border-slate-800/90 overflow-hidden ${
          checker && !isVideo ? 'ms-checkerboard-dark select-none' : 'bg-[#070A12]'
        }`}
      >
        {file.status === 'failed' || (!isVideo && !file.thumbnail && !file.proxyThumbnail) ? (
          <div className="h-[310px] flex flex-col items-center justify-center p-6 text-center">
            <StatusIndicator status={file.status} locale={locale} />
            <p className="mt-3 text-[14px] font-medium text-slate-200">
              {file.decisionTitle[locale]}
            </p>
            <p className="mt-1.5 text-[13px] text-slate-400 max-w-md">
              {file.whyExplanation[locale]}
            </p>
          </div>
        ) : isVideo ? (
          mode === 'toggle' || !hasOptimizedVideo ? (
            <div className="relative h-[340px] flex flex-col items-center justify-center p-3 bg-black/70">
              {beforeSrc || afterSrc ? (
                <video
                  key={videoShowOriginal || !hasOptimizedVideo ? beforeSrc : afterSrc}
                  src={videoShowOriginal || !hasOptimizedVideo ? beforeSrc : afterSrc}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-full max-w-full rounded-lg bg-black object-contain"
                />
              ) : (
                <div className="flex flex-col items-center gap-2 text-slate-400">
                  <Film className="w-8 h-8 text-sky-400" />
                  <span className="text-[13px]">
                    {locale === 'ar' ? 'مسار الفيديو غير متاح للمعاينة' : 'Video source unavailable'}
                  </span>
                </div>
              )}
              <span className="absolute top-3 start-3 px-2.5 py-1 rounded-md bg-slate-950/90 border border-slate-700/70 text-[11.5px] font-mono-tabular text-slate-100 pointer-events-none">
                {videoShowOriginal || !hasOptimizedVideo
                  ? `${t.beforeLabel} · ${file.originalSizeLabel[locale]}`
                  : `${t.afterLabel} · ${file.optimizedSizeLabel[locale]} · ${file.targetFormatLabel[locale]}`}
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800 min-h-[320px]" dir="ltr">
              <div className="relative flex items-center justify-center p-3 bg-black/60 h-[320px]">
                <video
                  src={beforeSrc}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-full max-w-full rounded-lg bg-black object-contain"
                />
                <span className="absolute top-2.5 left-2.5 px-2 py-1 rounded-md bg-slate-950/90 border border-slate-700/70 text-[11.5px] font-mono-tabular text-slate-200 pointer-events-none">
                  {t.beforeLabel} · {file.originalSizeLabel[locale]}
                </span>
              </div>
              <div className="relative flex items-center justify-center p-3 bg-black/60 h-[320px]">
                <video
                  src={afterSrc}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-full max-w-full rounded-lg bg-black object-contain"
                />
                <span className="absolute top-2.5 right-2.5 px-2 py-1 rounded-md bg-blue-950/90 border border-sky-500/40 text-[11.5px] font-mono-tabular text-sky-200 pointer-events-none">
                  {t.afterLabel} · {file.optimizedSizeLabel[locale]}
                </span>
              </div>
            </div>
          )
        ) : mode === 'side_by_side' ? (
          <div className="grid grid-cols-2 divide-x divide-slate-800 h-[310px]" dir="ltr">
            <div className="relative overflow-hidden flex items-center justify-center p-3">
              <img
                src={beforeSrc}
                alt={`${file.fileName} original`}
                className={`max-h-full max-w-full object-contain transition-transform duration-150 ${scaleClass}`}
              />
              <span className="absolute top-2.5 left-2.5 px-2 py-1 rounded-md bg-slate-950/85 border border-slate-700/60 text-[11.5px] font-mono-tabular text-slate-200">
                {t.beforeLabel} · {file.originalSizeLabel[locale]}
              </span>
            </div>
            <div className="relative overflow-hidden flex items-center justify-center p-3">
              <img
                src={afterSrc}
                alt={`${file.fileName} optimized`}
                className={`max-h-full max-w-full object-contain transition-transform duration-150 ${scaleClass}`}
              />
              <span className="absolute top-2.5 right-2.5 px-2 py-1 rounded-md bg-blue-950/85 border border-sky-500/40 text-[11.5px] font-mono-tabular text-sky-200">
                {t.afterLabel} · {file.optimizedSizeLabel[locale]}
              </span>
            </div>
          </div>
        ) : mode === 'toggle' ? (
          <div
            onMouseDown={() => setShowOriginalToggle(true)}
            onMouseUp={() => setShowOriginalToggle(false)}
            onMouseLeave={() => setShowOriginalToggle(false)}
            className="relative h-[310px] flex items-center justify-center p-3 cursor-pointer overflow-hidden"
          >
            <img
              src={showOriginalToggle ? beforeSrc : afterSrc}
              alt={file.fileName}
              className={`max-h-full max-w-full object-contain transition-transform duration-150 ${scaleClass}`}
            />
            <div className="absolute top-3 inset-x-3 flex items-center justify-between pointer-events-none">
              <span className="px-2.5 py-1 rounded-md bg-slate-950/85 border border-slate-700/60 text-[12px] font-mono-tabular text-slate-100">
                {showOriginalToggle
                  ? `${t.beforeLabel} · ${file.originalSizeLabel[locale]}`
                  : `${t.afterLabel} · ${file.optimizedSizeLabel[locale]} · ${file.targetFormatLabel[locale]}`}
              </span>
            </div>
          </div>
        ) : (
          /* Interactive Split Slider (dir="ltr" internal geometry for accurate clipping) */
          <div
            ref={stageRef}
            dir="ltr"
            onPointerDown={(e) => {
              isDraggingRef.current = true;
              (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
              updateSplitFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!isDraggingRef.current) return;
              updateSplitFromClientX(e.clientX);
            }}
            onPointerUp={() => {
              isDraggingRef.current = false;
            }}
            className="relative h-[310px] w-full overflow-hidden cursor-ew-resize"
          >
            {/* Optimized Layer (Right / Full Background) */}
            <div className="absolute inset-0 flex items-center justify-center p-3">
              <img
                src={afterSrc}
                alt={`${file.fileName} optimized`}
                draggable={false}
                className={`max-h-full max-w-full object-contain transition-transform duration-150 ${scaleClass}`}
              />
            </div>

            {/* Original Layer (Left / Clipped) */}
            <div
              className="absolute inset-0 flex items-center justify-center p-3"
              style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
            >
              <img
                src={beforeSrc}
                alt={`${file.fileName} original`}
                draggable={false}
                className={`max-h-full max-w-full object-contain transition-transform duration-150 ${scaleClass}`}
              />
            </div>

            {/* Labels */}
            <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-md bg-slate-950/85 border border-slate-700/60 text-[11.5px] tabular-nums text-slate-200 pointer-events-none">
              {t.beforeLabel} · {file.originalSizeLabel[locale]}
            </span>
            <span className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-md bg-blue-950/85 border border-sky-500/40 text-[11.5px] tabular-nums text-sky-200 pointer-events-none">
              {t.afterLabel} · {file.optimizedSizeLabel[locale]}
            </span>

            {/* Vertical Divider & Handle */}
            <div
              className="absolute inset-y-0 w-[2px] bg-white/90 shadow-[0_0_10px_rgba(0,0,0,0.75)] pointer-events-none"
              style={{ left: `${splitPercent}%` }}
            >
              <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#2563EB] border-2 border-white flex items-center justify-center shadow-lg">
                <MoveHorizontal className="w-4 h-4 text-white" />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Transparent "Why?" Explanation + Actions */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-violet-400 shrink-0" />
              <span className="text-[12.5px] font-semibold text-violet-300">
                {t.whyHeading}
              </span>
            </div>
            <h4 className="text-[15px] font-semibold text-slate-100">
              {file.decisionTitle[locale]}
            </h4>
          </div>

          <div className="flex items-center gap-2">
            {onOpenExplorer && (
              <button
                type="button"
                onClick={() => onOpenExplorer(file)}
                title={locale === 'ar' ? 'عرض الملف في مستكشف Windows' : 'Reveal file in Windows Explorer'}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] active:scale-[0.98] text-[12.5px] font-medium text-slate-100 transition-all whitespace-nowrap shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                <span>{locale === 'ar' ? 'عرض في ويندوز' : 'Reveal in Explorer'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onDownloadSingle(file)}
              disabled={file.status === 'failed'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] active:scale-[0.98] disabled:opacity-40 disabled:pointer-events-none text-white text-[12.5px] font-medium transition-all whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t.downloadSingle}</span>
            </button>
          </div>
        </div>

        <p className="text-[13.5px] text-slate-300 leading-relaxed">
          {file.whyExplanation[locale]}
        </p>

        {/* Clean Unboxed Metadata Row (Zero-Pill Discipline) */}
        <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-400 font-mono-tabular">
          <span>{file.targetFormatLabel[locale]}</span>
          <span aria-hidden="true">·</span>
          <span>{file.dimensions}</span>
          <span aria-hidden="true">·</span>
          <span>
            {t.qualityLabel}: <strong className="text-slate-200">{file.qualityMetricLabel[locale]}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-sky-300">{file.savedDeltaLabel[locale]}</span>
        </div>

        {/* Optional Website Ready Hints */}
        {file.websiteReadyHints && (
          <div className="pt-3 border-t border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12.5px] font-semibold text-sky-300">
                <Code2 className="w-4 h-4 shrink-0" />
                <span>{t.webHintsHeading}</span>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-700 bg-[#0E1526] hover:bg-[#162033] text-[12px] text-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{t.copyHtml}</span>
              </button>
            </div>
            {file.websiteReadyHints.warning && (
              <p className="text-[12.5px] text-amber-300">
                {file.websiteReadyHints.warning[locale]}
              </p>
            )}
            <pre
              dir="ltr"
              className="p-2.5 rounded-lg bg-[#090E1A] border border-slate-800/90 text-[11.5px] font-mono-tabular text-slate-300 overflow-x-auto"
            >
              {htmlSnippet}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import {
  AlertTriangle,
  FileArchive,
  FileImage,
  FileText,
  Folder,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { Locale, ViewStateMode, ZipTreeNode } from '../types';
import { getCopy } from '../i18n/translations';

interface ZipProcessorScreenProps {
  locale: Locale;
  viewState: ViewStateMode;
  zipTree: ZipTreeNode[];
  onToggleZipNode: (nodeId: string) => void;
  onSelectAllSupported: () => void;
  onStartZipProcessing: (repackage: boolean) => void;
  onLoadSampleZip: () => void;
}

export const ZipProcessorScreen: React.FC<ZipProcessorScreenProps> = ({
  locale,
  viewState,
  zipTree,
  onToggleZipNode,
  onSelectAllSupported,
  onStartZipProcessing,
  onLoadSampleZip,
}) => {
  const t = getCopy(locale).zip;
  const [encryptedDemo, setEncryptedDemo] = useState(false);
  const [repackageMode, setRepackageMode] = useState<'repackage' | 'extract'>('repackage');
  const [keepNonMedia, setKeepNonMedia] = useState(true);

  const isFailedView = viewState === 'failed' || encryptedDemo;

  const renderNode = (node: ZipTreeNode, depth = 0) => {
    const isBlocked = node.nodeType === 'security_blocked';
    const isUnsupported = node.nodeType === 'unsupported';

    return (
      <div key={node.id}>
        <div
          style={{ paddingInlineStart: `${depth * 20 + 12}px` }}
          className={`flex flex-wrap items-center justify-between gap-2 py-2.5 pe-3 border-b border-slate-800/70 transition-colors ${
            isBlocked
              ? 'bg-red-500/[0.06]'
              : isUnsupported
                ? 'bg-slate-900/40 text-slate-400'
                : 'hover:bg-[#162033]/70'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {node.nodeType === 'image' ? (
              <input
                type="checkbox"
                checked={node.selected}
                onChange={() => onToggleZipNode(node.id)}
                className="mt-1 accent-[#2563EB] shrink-0"
              />
            ) : (
              <span className="w-4 shrink-0" />
            )}

            {node.nodeType === 'folder' ? (
              <Folder className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
            ) : node.nodeType === 'image' ? (
              <FileImage className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
            ) : isBlocked ? (
              <ShieldAlert className="w-4 h-4 text-red-400 mt-0.5 shrink-0" />
            ) : (
              <FileText className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
            )}

            <div className="min-w-0">
              <div
                className={`text-[13px] font-medium truncate text-start ${
                  isBlocked
                    ? 'text-red-300 line-through'
                    : isUnsupported
                      ? 'text-slate-400'
                      : 'text-slate-100'
                }`}
              >
                <bdi dir="ltr">{node.name}</bdi>
              </div>
              {node.reason && (
                <div
                  className={`text-[11.5px] mt-0.5 ${
                    isBlocked ? 'text-red-300' : 'text-amber-300/90'
                  }`}
                >
                  {node.reason[locale]}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 text-[12px] font-mono-tabular shrink-0">
            {node.detectedFormat && (
              <span className="text-sky-300">{node.detectedFormat[locale]}</span>
            )}
            <span className="text-slate-400">{node.sizeLabel[locale]}</span>
          </div>
        </div>

        {node.children?.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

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
            onClick={() => {
              setEncryptedDemo(false);
              onLoadSampleZip();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] text-[12.5px] font-medium text-slate-100 transition-colors whitespace-nowrap"
          >
            <FileArchive className="w-4 h-4 text-sky-400" />
            <span>{t.pickZip}</span>
          </button>
          <button
            type="button"
            onClick={() => setEncryptedDemo((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-[12.5px] font-medium transition-colors whitespace-nowrap ${
              encryptedDemo
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                : 'border-slate-700 bg-[#0E1526] hover:bg-[#162033] text-slate-300'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{t.testEncrypted}</span>
          </button>
        </div>
      </div>

      {/* States */}
      {viewState === 'empty' ? (
        <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-10 text-center space-y-3">
          <FileArchive className="w-9 h-9 text-slate-500 mx-auto" />
          <h3 className="text-[15px] font-semibold text-slate-200">{t.emptyTitle}</h3>
          <p className="text-[13px] text-slate-400 max-w-md mx-auto">{t.emptyDesc}</p>
          <button
            type="button"
            onClick={onLoadSampleZip}
            className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[13px] font-medium transition-colors"
          >
            {t.emptyCta}
          </button>
        </div>
      ) : viewState === 'loading' ? (
        <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-6 space-y-3 animate-pulse">
          <div className="h-5 w-64 rounded bg-slate-800" />
          <div className="h-4 w-full rounded bg-slate-800/80" />
          <div className="h-4 w-5/6 rounded bg-slate-800/70" />
          <div className="h-4 w-4/6 rounded bg-slate-800/60" />
        </div>
      ) : isFailedView ? (
        <div className="rounded-xl bg-[#111827] border border-amber-500/35 p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6 text-amber-400" />
          </div>
          <h3 className="text-[16px] font-semibold text-amber-200">
            {t.encryptedBannerTitle}
          </h3>
          <p className="text-[13.5px] text-slate-300 max-w-lg mx-auto">
            {t.encryptedBannerDesc}
          </p>
          <button
            type="button"
            onClick={() => setEncryptedDemo(false)}
            className="px-4 py-2 rounded-lg bg-[#162033] border border-slate-700 hover:bg-[#1E293B] text-slate-100 text-[13px] font-medium transition-colors"
          >
            {t.encryptedBackBtn}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Archive Tree */}
          <div className="lg:col-span-8 space-y-3">
            {/* Archive Header Card */}
            <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="text-[12px] text-slate-400">{t.archiveHeader}</div>
                <div className="text-[15px] font-semibold text-slate-100 font-mono-tabular text-start">
                  <bdi dir="ltr">catalog-2026-raw-shoot.zip</bdi>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[12px]">
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>{t.hashPreserved}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-sky-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{t.securityBadge}</span>
                </span>
              </div>
            </div>

            {/* Tree Container */}
            <div className="rounded-xl bg-[#111827] border border-slate-800/90 overflow-hidden">
              <div className="px-4 py-2.5 bg-[#0E1526] border-b border-slate-800 flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-slate-200">{t.treeTitle}</span>
                <button
                  type="button"
                  onClick={onSelectAllSupported}
                  className="text-[12px] font-medium text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap"
                >
                  {t.selectAllImages}
                </button>
              </div>
              <div>{zipTree.map((node) => renderNode(node, 0))}</div>
            </div>
          </div>

          {/* Output Options Panel */}
          <aside className="lg:col-span-4 bg-[#111827] border border-slate-800/90 rounded-xl p-5 space-y-5">
            <h2 className="text-[16px] font-semibold text-slate-100">{t.outputPanelTitle}</h2>

            <div className="space-y-2.5">
              <label className="block text-[13px] font-medium text-slate-200">
                {t.outputMethodLabel}
              </label>
              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-800 bg-[#090E1A] cursor-pointer">
                <input
                  type="radio"
                  name="zip-output"
                  checked={repackageMode === 'repackage'}
                  onChange={() => setRepackageMode('repackage')}
                  className="mt-0.5 accent-[#2563EB]"
                />
                <span className="text-[12.5px] text-slate-200 leading-relaxed">
                  {t.outputRepackage}
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-800 bg-[#090E1A] cursor-pointer">
                <input
                  type="radio"
                  name="zip-output"
                  checked={repackageMode === 'extract'}
                  onChange={() => setRepackageMode('extract')}
                  className="mt-0.5 accent-[#2563EB]"
                />
                <span className="text-[12.5px] text-slate-200 leading-relaxed">
                  {t.outputExtract}
                </span>
              </label>
            </div>

            {repackageMode === 'repackage' && (
              <label className="flex items-start gap-2.5 text-[12.5px] text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={keepNonMedia}
                  onChange={(e) => setKeepNonMedia(e.target.checked)}
                  className="mt-0.5 accent-[#2563EB]"
                />
                <span>{t.includeNonMedia}</span>
              </label>
            )}

            <button
              type="button"
              onClick={() => onStartZipProcessing(repackageMode === 'repackage')}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[13.5px] font-semibold shadow-[var(--ms-glow-cta)] transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4 shrink-0" />
              <span>{t.startZipBtn}</span>
            </button>
          </aside>
        </div>
      )}
    </div>
  );
};

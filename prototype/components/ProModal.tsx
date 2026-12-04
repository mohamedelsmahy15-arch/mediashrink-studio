import React from 'react';
import { Crown, KeyRound, X } from 'lucide-react';
import type { Locale } from '../types';
import { getCopy } from '../i18n/translations';

interface ProModalProps {
  open: boolean;
  locale: Locale;
  onClose: () => void;
  onActivatePreviewKey?: (key: string) => void;
}

export const ProModal: React.FC<ProModalProps> = ({
  open,
  locale,
  onClose,
}) => {
  const t = getCopy(locale).proModal;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pro-modal-title"
    >
      <div className="w-full max-w-2xl bg-[#111827] border border-slate-700/80 rounded-2xl shadow-[0_16px_40px_-12px_rgba(2,6,23,0.85)] overflow-hidden">
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Crown className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h2 id="pro-modal-title" className="text-[17px] font-semibold text-slate-100">
                {t.title}
              </h2>
              <p className="text-[12.5px] text-slate-400 mt-0.5">{t.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="w-full text-[13px] text-start">
              <thead className="bg-[#0E1526] text-slate-300 border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-3.5 font-medium text-start">{t.colFeature}</th>
                  <th className="py-2.5 px-3.5 font-medium text-start">{t.colFree}</th>
                  <th className="py-2.5 px-3.5 font-semibold text-sky-300 text-start">
                    {t.colPro}
                  </th>
                  <th className="py-2.5 px-3.5 font-semibold text-violet-300 text-start">
                    {t.colBusiness}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {t.rows.map((row) => (
                  <tr key={row.feature} className="hover:bg-[#162033]/60">
                    <td className="py-2.5 px-3.5 text-slate-200">{row.feature}</td>
                    <td className="py-2.5 px-3.5 text-slate-400">{row.free}</td>
                    <td className="py-2.5 px-3.5 text-slate-100 font-medium">{row.pro}</td>
                    <td className="py-2.5 px-3.5 text-slate-200">{row.business}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[13px] font-medium text-sky-300">
              <KeyRound className="w-4 h-4 text-sky-400 shrink-0" />
              <span>{t.keyLabel}</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[13px] font-medium transition-colors whitespace-nowrap"
            >
              {t.close}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

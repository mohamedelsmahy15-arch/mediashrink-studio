import React from 'react';
import { ArrowRight, ExternalLink, MessageCircle, Share2, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { Locale } from '../types';
import smhEmblemUrl from '../../src/assets/smh-brand-emblem.jpg';

interface SmhWelcomeModalProps {
  open: boolean;
  locale: Locale;
  showOnStartup: boolean;
  onToggleStartup: (show: boolean) => void;
  onClose: () => void;
}

const SMH_LINKS = [
  {
    id: 'whatsapp',
    url: 'https://wa.me/201024235205',
    labelAr: 'واتساب · 01024235205',
    labelEn: 'WhatsApp · 01024235205',
    style:
      'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 hover:border-emerald-400/70',
    icon: <MessageCircle className="w-4 h-4 shrink-0" />,
  },
  {
    id: 'facebook',
    url: 'https://web.facebook.com/smh.tec?locale=ar_AR',
    labelAr: 'فيسبوك SMH',
    labelEn: 'Facebook SMH',
    style:
      'border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 hover:border-sky-400/70',
    icon: <Share2 className="w-4 h-4 shrink-0" />,
  },
  {
    id: 'tiktok',
    url: 'https://www.tiktok.com/@src.elsmahi',
    labelAr: 'تيك توك',
    labelEn: 'TikTok',
    style:
      'border-amber-400/40 bg-amber-400/15 text-amber-200 hover:bg-amber-400/25 hover:border-amber-300/70',
    icon: <ExternalLink className="w-4 h-4 shrink-0" />,
  },
] as const;

export const SmhWelcomeModal: React.FC<SmhWelcomeModalProps> = ({
  open,
  locale,
  showOnStartup,
  onToggleStartup,
  onClose,
}) => {
  if (!open) return null;

  const isAr = locale === 'ar';

  const handleOpenLink = (url: string) => {
    if (typeof window !== 'undefined' && window.mediashrinkAPI?.shell?.openExternal) {
      void window.mediashrinkAPI.shell.openExternal(url);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 smh-backdrop-enter"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smh-welcome-title"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="w-full max-w-2xl rounded-2xl border border-amber-400/35 bg-gradient-to-b from-[#08152B] via-[#0B172A] to-[#060E1E] shadow-[0_24px_60px_-12px_rgba(2,6,23,0.92)] overflow-hidden smh-modal-enter">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800/80">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-amber-300">
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>
              {isAr
                ? 'SMH Digital Solutions — من الفكرة إلى الأثر'
                : 'SMH Digital Solutions — From Idea to Impact'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 grid grid-cols-1 md:grid-cols-[210px_1fr] gap-6 items-center">
          <div className="flex justify-center">
            <div className="relative w-48 h-48 flex items-center justify-center">
              <div
                aria-hidden="true"
                className="absolute inset-1 rounded-full bg-gradient-to-tr from-amber-400/25 via-sky-400/10 to-amber-300/25 blur-xl smh-halo-breathe"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 rounded-full border border-dashed border-amber-300/35 smh-ring-spin"
              />
              <div className="relative w-40 h-40 rounded-full p-1 bg-gradient-to-br from-amber-300/70 via-amber-500/25 to-sky-400/50 shadow-[0_0_28px_-6px_rgba(219,164,52,0.45)] smh-emblem-float">
                <img
                  src={smhEmblemUrl}
                  alt="SMH Digital Solutions"
                  className="w-full h-full rounded-full object-cover"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3 text-start">
            <h2
              id="smh-welcome-title"
              className="text-[20px] font-bold text-slate-50 leading-snug smh-stagger-1"
            >
              {isAr
                ? 'أهلاً بك في MediaShrink Studio!'
                : 'Welcome to MediaShrink Studio!'}
            </h2>
            <p className="text-[13.5px] text-slate-300 leading-relaxed smh-stagger-1">
              {isAr
                ? 'هدية مجانية بالكامل من شركة SMH Digital Solutions (محمد السماحي) — ضغط الصور والفيديوهات محلياً 100% بدون إنترنت وبدون ما يلمس ملفاتك الأصلية.'
                : 'A 100% free desktop gift from SMH Digital Solutions (Mohamed El-Samahy) — local offline photo & video compression with originals kept completely untouched.'}
            </p>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-[11.5px] font-medium text-emerald-300 smh-stagger-2">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isAr
                  ? 'خصوصية كاملة: ملفاتك على جهازك فقط ولا يراها أي مستخدم آخر.'
                  : 'Private by design: your files stay strictly on your PC.'}
              </span>
            </div>
            <p className="text-[12.5px] text-amber-200/90 leading-relaxed smh-stagger-2">
              {isAr
                ? 'نُصمّم ونطوّر المواقع، المتاجر الإلكترونية، برامج ويندوز، وأنظمة الذكاء الاصطناعي. تابعنا أو تواصل معنا مباشرة:'
                : 'We build websites, e-commerce stores, Windows desktop apps, and AI automation systems. Follow or reach us directly:'}
            </p>

            <div className="flex flex-wrap gap-2 pt-1 smh-stagger-3">
              {SMH_LINKS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleOpenLink(item.url)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-[12.5px] font-semibold transition-all duration-200 hover:-translate-y-0.5 cursor-pointer ${item.style}`}
                >
                  {item.icon}
                  <span dir="auto">{isAr ? item.labelAr : item.labelEn}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 bg-[#050B18]/80 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-[12.5px] text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showOnStartup}
              onChange={(e) => onToggleStartup(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-sky-500 focus:ring-sky-500"
            />
            <span>
              {isAr
                ? 'إظهار هذه النافذة عند فتح البرنامج'
                : 'Show this welcome screen on startup'}
            </span>
          </label>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0284C7] hover:brightness-110 hover:-translate-y-0.5 text-white text-[13.5px] font-semibold shadow-lg shadow-blue-950/50 transition-all duration-200 cursor-pointer"
          >
            <span>
              {isAr ? 'ابدأ استخدام البرنامج' : 'Start Using MediaShrink'}
            </span>
            <ArrowRight className={`w-4 h-4 ${isAr ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>
    </div>
  );
};

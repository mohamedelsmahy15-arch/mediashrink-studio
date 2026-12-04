import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { FileStatus, Locale } from '../types';
import { getCopy } from '../i18n/translations';

interface StatusIndicatorProps {
  status: FileStatus;
  locale: Locale;
  progress?: number;
}

export const StatusIndicator: React.FC<StatusIndicatorProps> = ({
  status,
  locale,
  progress,
}) => {
  const t = getCopy(locale).statuses;

  const config: Record<
    FileStatus,
    {
      label: string;
      icon: React.ReactNode;
      className: string;
    }
  > = {
    pending: {
      label: t.pending,
      icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
      className: 'text-slate-300 bg-slate-800/70 border-slate-700/60',
    },
    analyzing: {
      label: t.analyzing,
      icon: <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-sky-400" />,
      className: 'text-sky-300 bg-sky-500/10 border-sky-500/30',
    },
    ready: {
      label: t.ready,
      icon: <Sparkles className="w-3.5 h-3.5 shrink-0 text-blue-400" />,
      className: 'text-blue-300 bg-blue-500/10 border-blue-500/30',
    },
    processing: {
      label:
        typeof progress === 'number' ? `${t.processing} ${progress}%` : t.processing,
      icon: <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-violet-400" />,
      className: 'text-sky-200 bg-blue-600/15 border-blue-500/35',
    },
    done: {
      label: t.done,
      icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />,
      className: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
    },
    skipped: {
      label: t.skipped,
      icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />,
      className: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
    },
    failed: {
      label: t.failed,
      icon: <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-red-400" />,
      className: 'text-red-300 bg-red-500/10 border-red-500/30',
    },
    cancelled: {
      label: t.cancelled,
      icon: <XCircle className="w-3.5 h-3.5 shrink-0 text-slate-400" />,
      className: 'text-slate-300 bg-slate-800/70 border-slate-600/70',
    },
  };

  const current = config[status];

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[12px] font-medium whitespace-nowrap shrink-0 tabular-nums ${current.className}`}
    >
      {current.icon}
      <span>{current.label}</span>
    </span>
  );
};

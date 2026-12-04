import React from 'react';
import {
  Crown,
  Download,
  FileArchive,
  GitCompare,
  Home,
  Image as ImageIcon,
  Layers,
  Settings,
} from 'lucide-react';
import type { Locale, ScreenId } from '../types';
import { getCopy } from '../i18n/translations';

interface SidebarProps {
  locale: Locale;
  activeScreen: ScreenId;
  collapsed: boolean;
  activeQueueCount: number;
  onSelectScreen: (screen: ScreenId) => void;
  onOpenProModal: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  locale,
  activeScreen,
  collapsed,
  activeQueueCount,
  onSelectScreen,
  onOpenProModal,
}) => {
  const t = getCopy(locale);

  const groups: {
    label: string;
    items: { id: ScreenId; label: string; icon: React.ReactNode; badge?: number; tag?: string }[];
  }[] = [
    {
      label: t.navGroups.studio,
      items: [
        { id: 'dashboard', label: t.nav.dashboard, icon: <Home className="w-4 h-4 shrink-0" /> },
        {
          id: 'optimizer',
          label: t.nav.optimizer,
          icon: <ImageIcon className="w-4 h-4 shrink-0" />,
        },
      ],
    },
    {
      label: t.navGroups.pipeline,
      items: [
        {
          id: 'queue',
          label: t.nav.queue,
          icon: <Layers className="w-4 h-4 shrink-0" />,
          badge: activeQueueCount > 0 ? activeQueueCount : undefined,
        },
        {
          id: 'results',
          label: t.nav.results,
          icon: <GitCompare className="w-4 h-4 shrink-0" />,
        },
        {
          id: 'downloads',
          label: t.nav.downloads,
          icon: <Download className="w-4 h-4 shrink-0" />,
        },
      ],
    },
    {
      label: t.navGroups.system,
      items: [
        {
          id: 'settings',
          label: t.nav.settings,
          icon: <Settings className="w-4 h-4 shrink-0" />,
        },
        {
          id: 'zip',
          label: t.nav.zip,
          icon: <FileArchive className="w-4 h-4 shrink-0" />,
          tag: locale === 'ar' ? 'قريبًا' : 'Soon',
        },
      ],
    },
  ];

  return (
    <aside
      data-testid="app-sidebar"
      className={`h-full min-h-0 overflow-hidden bg-[#0E1526] border-e border-slate-800/80 flex flex-col justify-between shrink-0 transition-[width] duration-200 ${
        collapsed ? 'w-[72px]' : 'w-[240px]'
      }`}
    >
      <nav className="flex-1 min-h-0 p-3 space-y-5 overflow-y-auto" aria-label="Main Navigation">
        {groups.map((group) => (
          <div key={group.label} className="space-y-1">
            {!collapsed && (
              <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-500">
                {group.label}
              </div>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const isActive = activeScreen === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectScreen(item.id)}
                    title={collapsed ? item.label : undefined}
                    className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium active:scale-[0.98] transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#38BDF8] ${
                      isActive
                        ? 'bg-[#2563EB] text-white shadow-[0_6px_18px_-6px_rgba(37,99,235,0.6)]'
                        : 'text-slate-300 hover:text-white hover:bg-[#162033]'
                    } ${collapsed ? 'justify-center px-0' : ''}`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className={isActive ? 'text-white' : 'text-slate-400'}>
                        {item.icon}
                      </span>
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>

                    {!collapsed && typeof item.badge === 'number' && (
                      <span
                        className={`text-[11px] font-mono-tabular px-1.5 py-0.5 rounded ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-[#1E293B] text-sky-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                    {!collapsed && item.tag && typeof item.badge !== 'number' && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-400">
                        {item.tag}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Pro Version Card */}
      <div className="p-3 border-t border-slate-800/70 shrink-0">
        {collapsed ? (
          <button
            type="button"
            onClick={onOpenProModal}
            title={t.proCard.title}
            className="w-full h-10 rounded-lg border border-violet-500/30 bg-gradient-to-br from-blue-600/20 to-violet-600/20 flex items-center justify-center text-amber-300 hover:border-violet-400/50 transition-colors"
          >
            <Crown className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenProModal}
            className="w-full text-start p-3 rounded-xl border border-violet-500/25 bg-gradient-to-br from-blue-600/15 via-[#111827] to-violet-600/15 hover:border-violet-400/45 transition-colors group"
          >
            <div className="flex items-center gap-2 mb-1">
              <Crown className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-[13px] font-semibold text-slate-100 whitespace-nowrap">
                {t.proCard.title}
              </span>
            </div>
            <p className="text-[11.5px] text-slate-400 leading-relaxed mb-2">
              {t.proCard.subtitle}
            </p>
            <span className="text-[12px] font-medium text-sky-400 group-hover:text-sky-300">
              {t.proCard.cta}
            </span>
          </button>
        )}
      </div>
    </aside>
  );
};

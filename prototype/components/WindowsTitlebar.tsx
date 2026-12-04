import React from 'react';
import { Globe, Minus, PanelRightClose, PanelRightOpen, Square, X } from 'lucide-react';
import type { Locale, ScreenId, ViewStateMode } from '../types';
import { getCopy } from '../i18n/translations';
import { LogoMark } from './LogoMark';

interface WindowsTitlebarProps {
  locale: Locale;
  activeScreen: ScreenId;
  viewState: ViewStateMode;
  sidebarCollapsed: boolean;
  isDesktopShell?: boolean;
  onToggleLocale: () => void;
  onChangeViewState: (mode: ViewStateMode) => void;
  onToggleSidebar: () => void;
  onWindowAction: (action: 'minimize' | 'maximize' | 'close') => void;
}

export const WindowsTitlebar: React.FC<WindowsTitlebarProps> = ({
  locale,
  activeScreen,
  viewState,
  sidebarCollapsed,
  isDesktopShell = false,
  onToggleLocale,
  onChangeViewState,
  onToggleSidebar,
  onWindowAction,
}) => {
  const t = getCopy(locale);

  return (
    <header className="ms-app-drag h-[40px] bg-[#060913] border-b border-slate-800/80 flex items-center justify-between px-3 select-none shrink-0">
      {/* Start Zone: Sidebar Toggle + App Identity + Screen Breadcrumb */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          title={sidebarCollapsed ? t.titlebar.expandSidebar : t.titlebar.collapseSidebar}
          className="ms-app-no-drag w-7 h-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors focus-visible:outline-2 focus-visible:outline-[#38BDF8]"
        >
          {sidebarCollapsed ? (
            <PanelRightOpen className="w-4 h-4" />
          ) : (
            <PanelRightClose className="w-4 h-4" />
          )}
        </button>

        <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
          <LogoMark size={20} />
          <span className="text-[13px] font-semibold tracking-tight text-slate-100">
            {t.brandName}{' '}
            <span className="text-sky-400 font-semibold">{t.brandSuffix}</span>
          </span>
        </div>

        <span className="text-slate-700 hidden sm:inline" aria-hidden="true">
          /
        </span>
        <span className="text-[12px] text-slate-400 truncate hidden sm:inline">
          {t.nav[activeScreen]}
        </span>
      </div>

      {/* Center / End Utilities: Interactive Prototype State Simulator + Locale Switch + Win11 Caption Controls */}
      <div className="ms-app-no-drag flex items-center gap-3 shrink-0">
        {/* Interactive Prototype View-State Simulator (Web Preview only) */}
        {!isDesktopShell && (
          <div className="hidden lg:flex items-center gap-1.5">
            <span className="text-[11px] text-slate-500 whitespace-nowrap">
              {t.viewStateLabel}
            </span>
            <div className="flex items-center bg-[#0B1120] border border-slate-800/90 rounded-md p-0.5">
              {(['populated', 'empty', 'loading', 'failed'] as ViewStateMode[]).map(
                (mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChangeViewState(mode)}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded-[5px] transition-colors whitespace-nowrap shrink-0 ${
                      viewState === mode
                        ? 'bg-[#1E293B] text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.viewStates[mode]}
                  </button>
                )
              )}
            </div>
          </div>
        )}

        {/* Language & RTL/LTR Toggle */}
        <button
          type="button"
          onClick={onToggleLocale}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-800 bg-[#0E1526] hover:bg-[#162033] text-[12px] font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#38BDF8]"
        >
          <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span>{t.titlebar.langSwitch}</span>
        </button>

        {/* Windows Desktop Caption Controls */}
        <div className="ms-app-no-drag flex items-center border-s border-slate-800/80 ps-2 gap-0.5">
          <button
            type="button"
            onClick={() => onWindowAction('minimize')}
            title={t.titlebar.minimize}
            className="w-8 h-7 inline-flex items-center justify-center rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onWindowAction('maximize')}
            title={t.titlebar.maximize}
            className="w-8 h-7 inline-flex items-center justify-center rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onWindowAction('close')}
            title={t.titlebar.close}
            className="w-8 h-7 inline-flex items-center justify-center rounded text-slate-400 hover:text-white hover:bg-red-600/90 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};

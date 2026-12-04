import React, { useState, useEffect } from 'react';
import {
  AlertCircle,
  FolderOpen,
  Globe,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import type { Locale } from '../types';
import { getCopy } from '../i18n/translations';
import { useSettings } from '../../src/context/SettingsContext';
import type { UpdateStatusContract } from '../../shared/contracts';
import {
  formatBytesToMbString,
  parseMbStringToBytes,
  formatDimensionString,
  parseDimensionString,
  isDesktopEnvironment,
} from '../../src/services/settingsService';

interface SettingsScreenProps {
  locale: Locale;
  outputFolder: string;
  onChangeLocale: (locale: Locale) => void;
  onChangeOutputFolder: (folder: string) => void;
  onOpenProModal: () => void;
  onNotify: (msg: string) => void;
}

type SettingsTab = 'general' | 'limits' | 'privacy' | 'license';

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  locale,
  outputFolder,
  onChangeLocale,
  onChangeOutputFolder,
  onOpenProModal,
  onNotify,
}) => {
  const {
    settings,
    isLoading,
    isSaving,
    error,
    updateSettingField,
    resetSettings,
  } = useSettings();

  const activeLocale: Locale = (settings?.language as Locale) || locale;
  const t = getCopy(activeLocale).settings;
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusContract>({
    state: 'idle',
    currentVersion: '1.0.0',
  });

  useEffect(() => {
    const unsub = window.mediashrinkAPI?.updates?.onStatusChanged?.((next) => {
      setUpdateStatus(next);
    });
    return () => unsub?.();
  }, []);

  const handleCheckUpdates = async () => {
    if (!isDesktopEnvironment() || !window.mediashrinkAPI?.updates) {
      onNotify(
        activeLocale === 'ar'
          ? 'فحص التحديثات التلقائي متاح في تطبيق سطح المكتب المثبت'
          : 'Auto-update check is available in the installed desktop app'
      );
      return;
    }
    setUpdateStatus((prev) => ({ ...prev, state: 'checking' }));
    const res = await window.mediashrinkAPI.updates.check();
    if (res.ok) {
      setUpdateStatus(res.data);
      if (res.data.state === 'not-available') {
        onNotify(
          activeLocale === 'ar'
            ? `أنت تستخدم أحدث إصدار (v${res.data.currentVersion})`
            : `You are on the latest version (v${res.data.currentVersion})`
        );
      } else if (res.data.state === 'unavailable') {
        onNotify(
          activeLocale === 'ar'
            ? 'يعمل الفحص التلقائي في النسخة المثبتة على ويندوز'
            : 'Auto-update runs in installed Windows builds'
        );
      }
    } else {
      setUpdateStatus((prev) => ({
        ...prev,
        state: 'error',
        message: res.error.message,
      }));
      onNotify(
        activeLocale === 'ar'
          ? 'تعذر الوصول إلى خادم التحديثات الآن — تأكد من الاتصال بالإنترنت'
          : 'Could not reach update server — check your internet connection'
      );
    }
  };

  // Input text buffers to support fluid typing before debounced parse/persist
  const [outputFolderBuffer, setOutputFolderBuffer] = useState(
    settings?.outputDirectory ?? outputFolder
  );
  const [suffixBuffer, setSuffixBuffer] = useState(
    settings?.namingSuffix ?? '_optimized'
  );
  const [maxSizeMbBuffer, setMaxSizeMbBuffer] = useState(
    settings ? formatBytesToMbString(settings.maxFileSizeBytes) : '100 MB'
  );
  const [maxDimPxBuffer, setMaxDimPxBuffer] = useState(
    settings ? formatDimensionString(settings.maxDimensionPixels) : '16000 × 16000 px'
  );
  const [zipDepthBuffer, setZipDepthBuffer] = useState(
    String(settings?.maxZipDepth ?? 1)
  );
  const [workersBuffer, setWorkersBuffer] = useState(
    String(settings?.workersCount ?? 4)
  );
  const [defaultQualityBuffer, setDefaultQualityBuffer] = useState(
    String(settings?.defaultQuality ?? 82)
  );

  // Prototype UI local state
  const [licenseInput, setLicenseInput] = useState('');

  // Keep input buffers synchronized with incoming settings updates from SQLite
  useEffect(() => {
    if (settings) {
      setOutputFolderBuffer(settings.outputDirectory);
      setSuffixBuffer(settings.namingSuffix);
      setMaxSizeMbBuffer(formatBytesToMbString(settings.maxFileSizeBytes));
      setMaxDimPxBuffer(formatDimensionString(settings.maxDimensionPixels));
      setZipDepthBuffer(String(settings.maxZipDepth));
      setWorkersBuffer(String(settings.workersCount));
      setDefaultQualityBuffer(String(settings.defaultQuality));
    }
  }, [settings]);

  // Handlers for settings updates
  const handleLanguageChange = async (newLang: 'ar' | 'en') => {
    onChangeLocale(newLang);
    const ok = await updateSettingField('language', newLang);
    if (!ok && error) {
      onNotify(error.message);
    }
  };

  const handleOutputFolderChange = (val: string) => {
    setOutputFolderBuffer(val);
    onChangeOutputFolder(val);
    updateSettingField('outputDirectory', val);
  };

  const handleSuffixChange = (val: string) => {
    setSuffixBuffer(val);
    updateSettingField('namingSuffix', val);
  };

  const handleMaxSizeChange = (val: string) => {
    setMaxSizeMbBuffer(val);
    const parsedBytes = parseMbStringToBytes(val);
    if (parsedBytes !== null && parsedBytes > 0) {
      updateSettingField('maxFileSizeBytes', parsedBytes, { debounceMs: 400 });
    }
  };

  const handleMaxDimChange = (val: string) => {
    setMaxDimPxBuffer(val);
    const parsedPx = parseDimensionString(val);
    if (parsedPx !== null && parsedPx > 0) {
      updateSettingField('maxDimensionPixels', parsedPx, { debounceMs: 400 });
    }
  };

  const handleZipDepthChange = (val: string) => {
    setZipDepthBuffer(val);
    const parsed = parseInt(val, 10);
    if (!isNaN(parsed) && parsed >= 1) {
      updateSettingField('maxZipDepth', parsed, { debounceMs: 300 });
    }
  };

  const handleWorkersChange = (val: string) => {
    setWorkersBuffer(val);
    const parsed = parseInt(val, 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= 16) {
      updateSettingField('workersCount', parsed, { debounceMs: 300 });
    }
  };

  const handleDefaultQualityChange = (val: string) => {
    setDefaultQualityBuffer(val);
    const parsed = parseInt(val, 10);
    if (!isNaN(parsed) && parsed >= 10 && parsed <= 100) {
      updateSettingField('defaultQuality', parsed, { debounceMs: 300 });
    }
  };

  const handleRestoreDefaults = async () => {
    const ok = await resetSettings();
    if (ok) {
      onNotify(t.restoreDefaults);
    } else {
      onNotify(
        activeLocale === 'ar'
          ? 'تعذرت استعادة الإعدادات الافتراضية'
          : 'Failed to restore default settings'
      );
    }
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      {/* Header & Status Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold text-slate-50">{t.title}</h1>
          <p className="text-[13.5px] text-slate-400 mt-0.5">{t.subtitle}</p>
        </div>

        {/* Live Saving Badge */}
        {isSaving && (
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/20 text-sky-400 text-[12px] font-medium animate-pulse">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            <span>
              {activeLocale === 'ar' ? 'جارٍ الحفظ في SQLite...' : 'Saving to SQLite...'}
            </span>
          </div>
        )}
      </div>

      {/* Error Alert */}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[13px] flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error.message}</span>
        </div>
      )}

      {/* Loading Skeleton Banner */}
      {isLoading && !settings && (
        <div className="p-4 rounded-xl bg-[#090E1A] border border-slate-800 text-slate-400 text-[13px] flex items-center gap-2.5">
          <RefreshCw className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
          <span>
            {activeLocale === 'ar'
              ? 'جارٍ تحميل الإعدادات من قاعدة البيانات...'
              : 'Loading persistent settings from SQLite database...'}
          </span>
        </div>
      )}

      {/* Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 bg-[#090E1A] border border-slate-800 rounded-lg p-1">
        {(Object.keys(t.tabs) as SettingsTab[]).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={`px-3.5 py-1.5 rounded-md text-[12.5px] font-medium transition-colors whitespace-nowrap ${
              activeTab === tab
                ? 'bg-[#1E293B] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.tabs[tab]}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="rounded-xl bg-[#111827] border border-slate-800/90 p-6 space-y-6">
        {/* Tab 1: General & Language */}
        {activeTab === 'general' && (
          <div className="space-y-5">
            <div className="space-y-1">
              <h2 className="text-[16px] font-semibold text-slate-100 flex items-center gap-2">
                <Globe className="w-4 h-4 text-sky-400" />
                <span>{t.langHeading}</span>
              </h2>
              <p className="text-[13px] text-slate-400">{t.langDesc}</p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isLoading}
                onClick={() => handleLanguageChange('ar')}
                className={`px-4 py-2.5 rounded-lg border text-[13px] font-medium transition-colors ${
                  activeLocale === 'ar'
                    ? 'bg-[#2563EB]/15 border-[#3B82F6] text-white'
                    : 'bg-[#090E1A] border-slate-800 text-slate-300 hover:border-slate-700 disabled:opacity-50'
                }`}
              >
                العربية (RTL)
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => handleLanguageChange('en')}
                className={`px-4 py-2.5 rounded-lg border text-[13px] font-medium transition-colors ${
                  activeLocale === 'en'
                    ? 'bg-[#2563EB]/15 border-[#3B82F6] text-white'
                    : 'bg-[#090E1A] border-slate-800 text-slate-300 hover:border-slate-700 disabled:opacity-50'
                }`}
              >
                English (LTR)
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-800/80">
              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-medium text-slate-300">
                  {t.defaultFolderLabel}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    disabled={isLoading}
                    value={outputFolderBuffer}
                    onChange={(e) => handleOutputFolderChange(e.target.value)}
                    placeholder="C:\Users\...\Pictures\MediaShrink-Output"
                    className="flex-1 px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-700/80 text-[13px] font-mono-tabular text-slate-100 focus:outline-none focus:border-[#38BDF8] disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const api = window.mediashrinkAPI;
                      if (api?.media?.openFolder) {
                        const res = await api.media.openFolder({
                          title: activeLocale === 'ar' ? 'اختر مجلد الإخراج الافتراضي' : 'Select Default Output Folder',
                        });
                        if (res.ok && res.data) {
                          handleOutputFolderChange(res.data);
                        }
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] active:scale-[0.98] text-[12.5px] font-medium text-slate-200 transition-all whitespace-nowrap shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                    <span>{activeLocale === 'ar' ? 'استعراض' : 'Browse'}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-medium text-slate-300">
                  {t.namingSuffixLabel}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={isLoading}
                  value={suffixBuffer}
                  onChange={(e) => handleSuffixChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-700/80 text-[13px] font-mono-tabular text-slate-100 focus:outline-none focus:border-[#38BDF8] disabled:opacity-50"
                />
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Limits & Guardrails */}
        {activeTab === 'limits' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-[16px] font-semibold text-slate-100 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-sky-400" />
                  <span>{t.limitsHeading}</span>
                </h2>
                <p className="text-[13px] text-slate-400">{t.limitsDesc}</p>
              </div>
              <button
                type="button"
                disabled={isLoading || isSaving}
                onClick={handleRestoreDefaults}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] text-[12px] font-medium text-slate-200 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t.restoreDefaults}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-medium text-slate-300">
                  {t.maxFileSize}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={isLoading}
                  value={maxSizeMbBuffer}
                  onChange={(e) => handleMaxSizeChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-700/80 text-[13px] font-mono-tabular text-slate-100 focus:outline-none focus:border-[#38BDF8] disabled:opacity-50"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-medium text-slate-300">
                  {t.maxDimensions}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={isLoading}
                  value={maxDimPxBuffer}
                  onChange={(e) => handleMaxDimChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-700/80 text-[13px] font-mono-tabular text-slate-100 focus:outline-none focus:border-[#38BDF8] disabled:opacity-50"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-medium text-slate-300">
                  {t.maxZipDepth}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={isLoading}
                  value={zipDepthBuffer}
                  onChange={(e) => handleZipDepthChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-700/80 text-[13px] font-mono-tabular text-slate-100 focus:outline-none focus:border-[#38BDF8] disabled:opacity-50"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-medium text-slate-300">
                  {t.workersCount}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={isLoading}
                  value={workersBuffer}
                  onChange={(e) => handleWorkersChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-700/80 text-[13px] font-mono-tabular text-slate-100 focus:outline-none focus:border-[#38BDF8] disabled:opacity-50"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[12.5px] font-medium text-slate-300">
                  {activeLocale === 'ar'
                    ? 'جودة الضغط الافتراضية (10 - 100)'
                    : 'Default Quality (10 - 100)'}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  disabled={isLoading}
                  value={defaultQualityBuffer}
                  onChange={(e) => handleDefaultQualityChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090E1A] border border-slate-700/80 text-[13px] font-mono-tabular text-slate-100 focus:outline-none focus:border-[#38BDF8] disabled:opacity-50"
                />
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Privacy & Metadata */}
        {activeTab === 'privacy' && (
          <div className="space-y-5">
            <div className="space-y-1">
              <h2 className="text-[16px] font-semibold text-slate-100 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>{t.privacyHeading}</span>
              </h2>
            </div>

            <ul className="space-y-2.5 text-[13.5px] text-slate-300">
              {t.privacyPoints.map((pt) => (
                <li key={pt} className="flex items-start gap-2.5">
                  <span className="text-emerald-400 mt-0.5">•</span>
                  <span>{pt}</span>
                </li>
              ))}
            </ul>

            <div className="pt-4 border-t border-slate-800/80 space-y-3.5">
              <label className="inline-flex items-center gap-2.5 text-[13px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isLoading}
                  checked={settings?.stripGpsMetadata ?? true}
                  onChange={(e) =>
                    updateSettingField('stripGpsMetadata', e.target.checked)
                  }
                  className="accent-[#2563EB]"
                />
                <span>
                  {activeLocale === 'ar'
                    ? 'تجريد بيانات الموقع الجغرافي (Strip GPS Metadata)'
                    : 'Strip GPS location metadata'}
                </span>
              </label>

              <label className="flex items-center gap-2.5 text-[13px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isLoading}
                  checked={settings?.preserveColorProfile ?? true}
                  onChange={(e) =>
                    updateSettingField('preserveColorProfile', e.target.checked)
                  }
                  className="accent-[#2563EB]"
                />
                <span>
                  {activeLocale === 'ar'
                    ? 'الحفاظ على ملفات الألوان المضمنة (Preserve Color Profile - ICC)'
                    : 'Preserve embedded color profiles (ICC)'}
                </span>
              </label>

              <label className="flex items-center gap-2.5 text-[13px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isLoading}
                  checked={settings?.telemetryOptIn ?? false}
                  onChange={(e) =>
                    updateSettingField('telemetryOptIn', e.target.checked)
                  }
                  className="accent-[#2563EB]"
                />
                <span>{t.telemetryLabel}</span>
              </label>
            </div>

            <div className="pt-3 border-t border-slate-800/80 flex items-center gap-2 text-[12.5px] text-emerald-300/90">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{t.cleanTempBtn}</span>
            </div>
          </div>
        )}

        {/* Tab 4: About & Developer */}
        {activeTab === 'license' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[16px] font-semibold text-slate-100 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-sky-400" />
                  <span>{t.licenseHeading}</span>
                </h2>
                <p className="text-[13px] text-slate-300 mt-1">{t.currentPlan}</p>
              </div>

              <button
                type="button"
                onClick={onOpenProModal}
                className="px-3.5 py-2 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 text-[12.5px] font-medium transition-colors whitespace-nowrap"
              >
                {getCopy(activeLocale).proCard.cta}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800/80">
              <div className="p-3.5 rounded-xl bg-[#090E1A] border border-slate-800/90 space-y-1">
                <div className="text-[11.5px] text-slate-400">
                  {activeLocale === 'ar' ? 'المطور والمشرف' : 'Developer'}
                </div>
                <div className="text-[14.5px] font-semibold text-sky-300">
                  {activeLocale === 'ar' ? 'محمد السماحي (Mohamed El-Samahy)' : 'Mohamed El-Samahy'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-[#090E1A] border border-slate-800/90 space-y-1">
                <div className="text-[11.5px] text-slate-400">
                  {activeLocale === 'ar' ? 'حالة الإصدار' : 'Edition Status'}
                </div>
                <div className="text-[14px] font-semibold text-emerald-300">
                  {activeLocale === 'ar'
                    ? 'v1.0.0 · مفعّل بالكامل للصور والفيديو'
                    : 'v1.0.0 · Full Photos & Video Edition'}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-[13px] text-slate-300">{t.updatesLabel}</div>
                <div className="text-[11.5px] text-slate-400">
                  {updateStatus.state === 'checking'
                    ? activeLocale === 'ar'
                      ? 'جارٍ التحقق من وجود تحديثات عبر GitHub...'
                      : 'Checking GitHub Releases for updates...'
                    : updateStatus.state === 'available'
                      ? activeLocale === 'ar'
                        ? `يتوفر إصدار جديد: v${updateStatus.availableVersion}`
                        : `New version available: v${updateStatus.availableVersion}`
                      : updateStatus.state === 'downloading'
                        ? activeLocale === 'ar'
                          ? `جارٍ تنزيل التحديث... ${updateStatus.progressPercent ?? 0}%`
                          : `Downloading update... ${updateStatus.progressPercent ?? 0}%`
                        : updateStatus.state === 'downloaded'
                          ? activeLocale === 'ar'
                            ? `تم تنزيل v${updateStatus.availableVersion ?? ''} وجاهز للتثبيت`
                            : `v${updateStatus.availableVersion ?? ''} downloaded and ready`
                          : updateStatus.state === 'not-available'
                            ? activeLocale === 'ar'
                              ? `محدّث لأحدث إصدار (v${updateStatus.currentVersion})`
                              : `Up to date (v${updateStatus.currentVersion})`
                            : activeLocale === 'ar'
                              ? 'التحديثات التلقائية مربوطة بمستودع GitHub الرسمي'
                              : 'Auto-updates linked to official GitHub Releases'}
                </div>
              </div>

              {updateStatus.state === 'available' ? (
                <button
                  type="button"
                  onClick={() => void window.mediashrinkAPI?.updates?.download()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-[#3B82F6] text-white text-[12.5px] font-medium transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{activeLocale === 'ar' ? 'تنزيل التحديث الآن' : 'Download Update'}</span>
                </button>
              ) : updateStatus.state === 'downloaded' ? (
                <button
                  type="button"
                  onClick={() => void window.mediashrinkAPI?.updates?.install()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[12.5px] font-medium transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{activeLocale === 'ar' ? 'تثبيت وإعادة التشغيل' : 'Install & Restart'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={updateStatus.state === 'checking' || updateStatus.state === 'downloading'}
                  onClick={() => void handleCheckUpdates()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#162033] hover:bg-[#1E293B] disabled:opacity-50 text-slate-200 text-[12.5px] font-medium transition-colors whitespace-nowrap"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-sky-400 ${
                      updateStatus.state === 'checking' || updateStatus.state === 'downloading'
                        ? 'animate-spin'
                        : ''
                    }`}
                  />
                  <span>
                    {activeLocale === 'ar' ? 'فحص التحديثات' : 'Check for Updates'}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

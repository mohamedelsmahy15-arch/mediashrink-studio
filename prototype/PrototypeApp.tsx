import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Info, X } from 'lucide-react';
import type {
  Locale,
  MetadataPolicy,
  OptimizationMode,
  OutputFormat,
  SampleFileItem,
  ScreenId,
  ToastNotification,
  ViewStateMode,
  ZipTreeNode,
} from './types';
import { SAMPLE_FILES, SAMPLE_ZIP_TREE } from './data/sampleData';
import { getCopy } from './i18n/translations';
import { WindowsTitlebar } from './components/WindowsTitlebar';
import { Sidebar } from './components/Sidebar';
import { ProModal } from './components/ProModal';
import { SmhWelcomeModal } from './components/SmhWelcomeModal';
import { DashboardScreen } from './screens/DashboardScreen';
import { ImageOptimizerScreen } from './screens/ImageOptimizerScreen';
import { ZipProcessorScreen } from './screens/ZipProcessorScreen';
import { ProcessingQueueScreen } from './screens/ProcessingQueueScreen';
import { ResultsComparisonScreen } from './screens/ResultsComparisonScreen';
import { DownloadCenterScreen } from './screens/DownloadCenterScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { SettingsProvider, useSettings } from '../src/context/SettingsContext';
import type { BatchWithItems, UpdateStatusContract } from '../shared/contracts';
import {
  executeBatchOptimization,
  formatBilingualBytes,
  formatBilingualSavings,
} from '../src/services/optimizationService';
import {
  appendUniqueMediaFiles,
  generateProxiesForImportedItems,
  inspectAndBuildImportedItems,
  SUPPORTED_VIDEO_EXTENSIONS,
  toMediaProtocolUrl,
  type ImportCandidate,
} from '../src/utils/mediaImport';
import { BatchQueueCoordinator } from '../src/services/batchQueueCoordinator';
import { isDesktopEnvironment } from '../src/services/settingsService';

export const PrototypeAppContent: React.FC = () => {
  const isElectronShell =
    typeof window !== 'undefined' && Boolean(window.mediashrinkAPI);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const { settings, updateSettingField } = useSettings();
  const [locale, setLocale] = useState<Locale>('ar');
  const [activeScreen, setActiveScreen] = useState<ScreenId>('dashboard');
  const [viewState, setViewState] = useState<ViewStateMode>(() =>
    isElectronShell ? 'empty' : 'populated'
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1140 : false
  );
  const [isMaximized, setIsMaximized] = useState(true);
  const [proModalOpen, setProModalOpen] = useState(false);
  const [smhWelcomeStartup, setSmhWelcomeStartup] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mediashrink_smh_welcome_startup') !== 'false';
    } catch {
      return true;
    }
  });
  const [smhWelcomeOpen, setSmhWelcomeOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mediashrink_smh_welcome_startup') !== 'false';
    } catch {
      return true;
    }
  });

  // Optimizer state
  const [files, setFiles] = useState<SampleFileItem[]>(() =>
    isElectronShell ? [] : SAMPLE_FILES
  );
  const [optMode, setOptMode] = useState<OptimizationMode>('smart_auto');
  const [targetFormat, setTargetFormat] = useState<OutputFormat>('auto');
  const [metadataPolicy, setMetadataPolicy] =
    useState<MetadataPolicy>('strip_gps_keep_icc');
  const [maxDimension, setMaxDimension] = useState<number | undefined>(undefined);

  // ZIP state
  const [zipTree, setZipTree] = useState<ZipTreeNode[]>(SAMPLE_ZIP_TREE);

  // Queue state
  const [queueItems, setQueueItems] = useState<SampleFileItem[]>(() =>
    isElectronShell
      ? []
      : SAMPLE_FILES.map((item, idx) =>
          idx === 0
            ? { ...item, status: 'processing', progress: 68 }
            : idx === 1
              ? { ...item, status: 'analyzing', progress: 35 }
              : item
        )
  );
  const [isQueuePaused, setIsQueuePaused] = useState(false);
  const [hasRecoveryBanner, setHasRecoveryBanner] = useState(false);
  const [interruptedBatch, setInterruptedBatch] = useState<BatchWithItems | null>(null);
  const activeQueueBatchIdRef = useRef<string | null>(null);

  // Download & Settings state
  const [outputFolder, setOutputFolder] = useState(
    isElectronShell ? '' : 'C:\\Users\\Studio\\Pictures\\MediaShrink-Output'
  );
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  const simTimerRef = useRef<number | null>(null);
  const t = getCopy(locale);

  // Sync initial persisted language from SQLite when loaded/changed in settings (do NOT depend on locale so toggle never snaps back)
  useEffect(() => {
    if (settings?.language) {
      setLocale(settings.language);
    }
  }, [settings?.language]);

  useEffect(() => {
    if (settings?.outputDirectory && settings.outputDirectory !== outputFolder) {
      setOutputFolder(settings.outputDirectory);
    }
  }, [settings?.outputDirectory, outputFolder]);

  // Sync HTML dir/lang with active locale
  useEffect(() => {
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = locale;
  }, [locale]);

  // Auto-collapse sidebar below 1140px width (UX-02)
  useEffect(() => {
    let wasCompact = window.innerWidth < 1140;
    const onResize = () => {
      const isCompact = window.innerWidth < 1140;
      if (isCompact !== wasCompact) {
        wasCompact = isCompact;
        setSidebarCollapsed(isCompact);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Desktop keyboard shortcut: Ctrl+, for Settings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setActiveScreen('settings');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Sync maximize state when running inside Electron Desktop shell
  useEffect(() => {
    const api = window.mediashrinkAPI;
    if (!api) return;

    let active = true;
    api
      .getWindowState()
      .then((res) => {
        if (active && res.ok) {
          setIsMaximized(res.data.isMaximized);
        }
      })
      .catch(() => {});

    const unsubscribe = api.onWindowMaximizedChange((state) => {
      setIsMaximized(state.isMaximized);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (simTimerRef.current) window.clearInterval(simTimerRef.current);
    };
  }, []);

  const pushToast = (
    message: string,
    tone: ToastNotification['tone'] = 'info',
    actionLabel?: string,
    onAction?: () => void
  ) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, tone, message, actionLabel, onAction }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4000);
  };

  const runQueueSimulation = (seedItems?: SampleFileItem[]) => {
    if (simTimerRef.current) window.clearInterval(simTimerRef.current);
    setIsQueuePaused(false);
    setHasRecoveryBanner(false);

    const base = (seedItems ?? queueItems).map((item) => {
      if (item.status === 'failed') return item;
      return { ...item, status: 'processing' as const, progress: 18 };
    });
    setQueueItems(base);

    simTimerRef.current = window.setInterval(() => {
      setQueueItems((prev) => {
        let allFinished = true;
        const next = prev.map((item) => {
          if (item.status === 'failed') return item;
          if (item.progress < 100) {
            allFinished = false;
            const bumped = Math.min(100, item.progress + 22);
            if (bumped >= 100) {
              const originalMatch = SAMPLE_FILES.find((s) => s.id === item.id);
              return {
                ...item,
                progress: 100,
                status: originalMatch?.status ?? 'done',
              };
            }
            return {
              ...item,
              progress: bumped,
              status: bumped < 40 ? ('analyzing' as const) : ('processing' as const),
            };
          }
          return item;
        });

        if (allFinished && simTimerRef.current) {
          window.clearInterval(simTimerRef.current);
          simTimerRef.current = null;
        }
        return next;
      });
    }, 420);
  };

  const handleTogglePauseAll = () => {
    if (isDesktopEnvironment()) {
      if (!window.mediashrinkAPI?.queue) return;
      if (!isQueuePaused) {
        void window.mediashrinkAPI.queue.pause().then((res) => {
          if (res.ok && res.data) {
            setIsQueuePaused(true);
            pushToast(
              locale === 'ar' ? 'تم إيقاف الطابور مؤقتًا' : 'Processing queue paused',
              'info'
            );
          }
        });
      } else {
        void window.mediashrinkAPI.queue.resume().then((res) => {
          if (res.ok && res.data) {
            setIsQueuePaused(false);
            pushToast(
              locale === 'ar' ? 'تم استئناف معالجة الطابور' : 'Processing queue resumed',
              'info'
            );
          }
        });
      }
      return;
    }

    if (!isQueuePaused) {
      if (simTimerRef.current) {
        window.clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
      setIsQueuePaused(true);
      pushToast(
        locale === 'ar' ? 'تم إيقاف الطابور مؤقتًا' : 'Processing queue paused',
        'info'
      );
    } else {
      runQueueSimulation();
    }
  };

  useEffect(() => {
    if (isDesktopEnvironment() && typeof window.mediashrinkAPI?.batches?.getInterrupted === 'function') {
      void window.mediashrinkAPI.batches.getInterrupted().then((res) => {
        if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
          setInterruptedBatch(res.data[0]);
          setHasRecoveryBanner(true);
        }
      });
    }

    const unsubUpdates = window.mediashrinkAPI?.updates?.onStatusChanged?.((status: UpdateStatusContract) => {
      if (status.state === 'available' && status.availableVersion) {
        pushToast(
          locale === 'ar'
            ? `يتوفر تحديث جديد (${status.availableVersion})`
            : `New update available (v${status.availableVersion})`,
          'info',
          locale === 'ar' ? 'تنزيل التحديث' : 'Download Update',
          () => {
            void window.mediashrinkAPI?.updates?.download();
          }
        );
      } else if (status.state === 'downloaded') {
        pushToast(
          locale === 'ar'
            ? `تم تنزيل التحديث (${status.availableVersion ?? ''}) وجاهز للتثبيت`
            : `Update ${status.availableVersion ?? ''} downloaded and ready to install`,
          'success',
          locale === 'ar' ? 'تثبيت وإعادة التشغيل' : 'Install & Restart',
          () => {
            void window.mediashrinkAPI?.updates?.install();
          }
        );
      }
    });

    return () => {
      unsubUpdates?.();
      if (simTimerRef.current) {
        window.clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
      coordinatorRef.current?.cancel();
    };
  }, []);

  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const coordinatorRef = useRef<BatchQueueCoordinator | null>(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = new BatchQueueCoordinator({
      isDesktop: isDesktopEnvironment,
      executeRealBatch: executeBatchOptimization,
      runSimulation: (seed) => runQueueSimulation(seed),
    });
  }

  const handleStartOptimization = async () => {
    const validFiles = files.filter((f) => f.status !== 'failed');
    if (validFiles.length === 0) return;

    if (coordinatorRef.current?.isRunning()) {
      pushToast(
        locale === 'ar'
          ? 'توجد دفعة قيد المعالجة بالفعل'
          : 'A batch optimization is already running',
        'warning'
      );
      return;
    }

    let targetOutDir = outputFolder.trim() || settings?.outputDirectory?.trim() || '';
    if (!targetOutDir && isDesktopEnvironment() && window.mediashrinkAPI?.settings?.get) {
      try {
        const sRes = await window.mediashrinkAPI.settings.get();
        if (sRes.ok && sRes.data.outputDirectory?.trim()) {
          targetOutDir = sRes.data.outputDirectory.trim();
          setOutputFolder(targetOutDir);
        }
      } catch {
        // Handled cleanly below
      }
    }

    if (isDesktopEnvironment() && !targetOutDir) {
      pushToast(
        locale === 'ar'
          ? 'يرجى تحديد مجلد الإخراج أولاً'
          : 'Please select an output folder first',
        'warning'
      );
      return;
    }

    // Prepare fresh batch items so re-running the same file with a new setting never hits SQLite job_items.id UNIQUE constraints
    const runNonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const runFiles: SampleFileItem[] = isDesktopEnvironment()
      ? files.map((f, idx) => {
          // Keep permanently invalid/unbacked files untouched as failed
          if (f.status === 'failed' && !f.realPath) return f;
          const baseId = f.id.replace(/__r[a-z0-9_]+$/i, '');
          const isVideo = f.mediaType === 'video' || f.detectedType === 'Video';
          return {
            ...f,
            id: `${baseId}__r${runNonce}_${idx}`,
            status: 'ready',
            progress: 0,
            outputPath: undefined,
            outputBytes: undefined,
            optimizedSizeLabel: { ar: 'قيد الانتظار', en: 'Pending' },
            savedDeltaLabel: { ar: '—', en: '—' },
            qualityMetricLabel: { ar: '—', en: '—' },
            thumbnail: isVideo
              ? undefined
              : f.realPath
                ? toMediaProtocolUrl(f.realPath)
                : f.thumbnail,
          };
        })
      : files;

    if (isDesktopEnvironment()) {
      setFiles(runFiles);
    }

    const activeRunValidFiles = runFiles.filter((f) => f.status !== 'failed');
    if (activeRunValidFiles.length === 0) return;

    setActiveScreen('queue');
    setIsBatchRunning(true);
    pushToast(
      locale === 'ar'
        ? `بدأت معالجة ${activeRunValidFiles.length} ملفات...`
        : `Starting optimization for ${activeRunValidFiles.length} files...`,
      'info'
    );

    try {
      const outcome = await coordinatorRef.current!.start(
        runFiles,
        {
          mode: optMode,
          targetFormat,
          metadataPolicy,
          quality: settings?.defaultQuality ?? 82,
          maxDimension,
          outputDirectory: targetOutDir,
          onBatchStarted: (batchId) => {
            activeQueueBatchIdRef.current = batchId;
          },
          onProgress: (_idx, progress, item) => {
            setQueueItems((prev) =>
              prev.map((q) => (q.id === item.id ? { ...item, progress } : q))
            );
          },
        },
        {
          onQueueReset: (resetItems) => setQueueItems(resetItems),
          onComplete: (result) => {
            setFiles(result.items);
            setQueueItems(result.items);
            const cancelledCount = result.cancelledItems ?? 0;

            if (cancelledCount > 0) {
              pushToast(
                locale === 'ar'
                  ? `تم إلغاء الدفعة (مكتمل: ${result.completedItems}، ملغى: ${cancelledCount}، فشل: ${result.failedItems})`
                  : `Batch cancelled (done: ${result.completedItems}, cancelled: ${cancelledCount}, failed: ${result.failedItems})`,
                'warning'
              );
            } else if (result.failedItems > 0) {
              pushToast(
                locale === 'ar'
                  ? `انتهت المعالجة مع أخطاء (مكتمل: ${result.completedItems}، فشل: ${result.failedItems})`
                  : `Optimization finished with errors (done: ${result.completedItems}, failed: ${result.failedItems})`,
                'warning',
                locale === 'ar' ? 'عرض النتائج' : 'View Results',
                () => setActiveScreen('results')
              );
            } else {
              pushToast(
                locale === 'ar'
                  ? `اكتملت المعالجة بنجاح (وفّرنا ${(result.totalSavedBytes / (1024 * 1024)).toFixed(1)} MB)`
                  : `Optimization complete (saved ${(result.totalSavedBytes / (1024 * 1024)).toFixed(1)} MB)`,
                'success',
                locale === 'ar' ? 'عرض النتائج' : 'View Results',
                () => setActiveScreen('results')
              );
            }
          },
          onError: (err) => {
            setQueueItems((prev) =>
              prev.map((q) =>
                q.status === 'processing' || q.status === 'pending' || q.status === 'analyzing'
                  ? { ...q, status: 'failed', progress: 0 }
                  : q
              )
            );
            pushToast(
              locale === 'ar'
                ? `تعذر إتمام المعالجة: ${err.message}`
                : `Optimization failed: ${err.message}`,
              'error'
            );
          },
        }
      );

      if (outcome.started && outcome.mode === 'simulation') {
        // Web Preview simulation handled by runQueueSimulation
      }
    } finally {
      activeQueueBatchIdRef.current = null;
      setIsQueuePaused(false);
      setIsBatchRunning(false);
    }
  };

  const handleToggleZipNode = (nodeId: string) => {
    const toggleRecursive = (nodes: ZipTreeNode[]): ZipTreeNode[] =>
      nodes.map((n) => ({
        ...n,
        selected: n.id === nodeId ? !n.selected : n.selected,
        children: n.children ? toggleRecursive(n.children) : undefined,
      }));
    setZipTree((prev) => toggleRecursive(prev));
  };

  const handleSelectAllZipImages = () => {
    const selectRecursive = (nodes: ZipTreeNode[]): ZipTreeNode[] =>
      nodes.map((n) => ({
        ...n,
        selected: n.nodeType === 'image' ? true : n.selected,
        children: n.children ? selectRecursive(n.children) : undefined,
      }));
    setZipTree((prev) => selectRecursive(prev));
  };

  const handleStartZipProcessing = (repackage: boolean) => {
    if (isDesktopEnvironment()) {
      pushToast(
        locale === 'ar'
          ? 'معالجة أرشيفات ZIP الحقيقية قيد التطوير للمرحلة القادمة — استخدم استيراد المجلد للملفات المباشرة'
          : 'Real ZIP archive extraction is scheduled for an upcoming milestone — use Folder Import for local files',
        'info'
      );
      return;
    }

    setActiveScreen('queue');
    runQueueSimulation(SAMPLE_FILES);
    pushToast(
      locale === 'ar'
        ? repackage
          ? 'بدأت محاكاة معالجة الأرشيف وإعادة التغليف'
          : 'بدأت محاكاة استخراج الصور المحسّنة'
        : repackage
          ? 'Started ZIP repackage simulation'
          : 'Started optimized extraction simulation',
      'info'
    );
  };

  const handleUpdateItemSettings = (
    id: string,
    newSettings: {
      quality?: number;
      targetFormat?: OutputFormat;
      maxWidth?: number;
      maxHeight?: number;
    }
  ) => {
    setFiles((prev) =>
      prev.map((f) =>
        f.id === id ? { ...f, customSettings: { ...f.customSettings, ...newSettings } } : f
      )
    );
    setQueueItems((prev) =>
      prev.map((q) =>
        q.id === id ? { ...q, customSettings: { ...q.customSettings, ...newSettings } } : q
      )
    );
    pushToast(
      locale === 'ar' ? 'تم حفظ التخصيص للملف' : 'Custom settings saved for item',
      'info'
    );
  };

  const commitImportedCandidates = async (
    candidates: ImportCandidate[],
    idPrefix: string
  ) => {
    if (candidates.length === 0) return;
    const api = window.mediashrinkAPI;

    const newItems = await inspectAndBuildImportedItems(candidates, {
      inspectFile: api?.media?.inspectFile,
      idPrefix,
    });
    if (newItems.length === 0) return;

    setFiles((prev) => appendUniqueMediaFiles(prev, newItems));
    setViewState('populated');
    setActiveScreen('optimizer');

    void generateProxiesForImportedItems(
      newItems,
      api?.media?.generateProxy,
      (itemId, proxyUrl, w, h) => {
        setFiles((prev) =>
          prev.map((f) =>
            f.id === itemId
              ? {
                  ...f,
                  proxyThumbnail: proxyUrl,
                  dimensions:
                    f.dimensions === 'معاينة محلية' && w && h ? `${w} × ${h}` : f.dimensions,
                }
              : f
          )
        );
      }
    );

    const validCount = newItems.filter((i) => i.status !== 'failed').length;
    const invalidCount = newItems.length - validCount;
    const firstRejected = newItems.find((i) => i.status === 'failed');

    if (invalidCount > 0) {
      const reasonSuffix = firstRejected?.whyExplanation?.[locale]
        ? ` — ${firstRejected.whyExplanation[locale]}`
        : '';
      pushToast(
        locale === 'ar'
          ? validCount > 0
            ? `تمت إضافة ${validCount} ملفات، وتجاهل ${invalidCount} غير مدعومة${reasonSuffix}`
            : `تعذر إضافة الملف (${firstRejected?.fileName ?? ''})${reasonSuffix}`
          : validCount > 0
            ? `Added ${validCount} file(s), skipped ${invalidCount} unsupported${reasonSuffix}`
            : `Could not add file (${firstRejected?.fileName ?? ''})${reasonSuffix}`,
        'warning'
      );
    } else {
      pushToast(
        locale === 'ar'
          ? `تمت إضافة ${validCount} ملفات إلى القائمة بنجاح`
          : `Added ${validCount} file(s) to the list`,
        'success'
      );
    }
  };

  const handlePickInputFolder = async () => {
    const api = window.mediashrinkAPI;
    if (api?.media?.openFolder && api?.media?.traverseDirectory) {
      try {
        const res = await api.media.openFolder({
          title: locale === 'ar' ? 'اختر مجلد الصور أو الفيديوهات' : 'Select Media Folder to Import',
        });
        if (res.ok && res.data) {
          const folderPath = res.data;
          const travRes = await api.media.traverseDirectory({ directoryPath: folderPath });
          if (travRes.ok && travRes.data.files.length > 0) {
            const candidates: ImportCandidate[] = travRes.data.files.map((df) => ({
              filePath: df.fullPath,
              fileName: df.fileName,
              sizeBytes: df.sizeBytes,
              relativePath: df.relativePath,
              mediaTypeHint: df.mediaType,
              sourceBatch: 'Folder-Import',
            }));
            await commitImportedCandidates(candidates, 'folder');
            return;
          }
          pushToast(
            locale === 'ar'
              ? 'المجلد المحدد لا يحتوي على صور أو فيديوهات مدعومة'
              : 'Selected folder does not contain supported images or videos',
            'warning'
          );
          return;
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[PICK_INPUT_FOLDER_ERROR]', err);
        pushToast(
          locale === 'ar'
            ? 'تعذر قراءة المجلد المحدد'
            : 'Unable to scan selected folder',
          'error'
        );
      }
    }
  };

  const handleDropFiles = async (droppedFiles: File[]) => {
    if (!droppedFiles || droppedFiles.length === 0) return;

    const api = window.mediashrinkAPI;
    const candidates: ImportCandidate[] = [];
    let unbackedCount = 0;

    for (const file of droppedFiles) {
      const fullPath = api?.getPathForFile ? api.getPathForFile(file) : '';
      const hasMediaMime =
        typeof file.type === 'string' &&
        (file.type.startsWith('image/') || file.type.startsWith('video/'));

      if (fullPath && !hasMediaMime && api?.media?.traverseDirectory) {
        try {
          const travRes = await api.media.traverseDirectory({ directoryPath: fullPath });
          if (travRes.ok && travRes.data.files.length > 0) {
            for (const df of travRes.data.files) {
              candidates.push({
                filePath: df.fullPath,
                fileName: df.fileName,
                sizeBytes: df.sizeBytes,
                relativePath: df.relativePath,
                mediaTypeHint: df.mediaType,
                sourceBatch: 'Directory-Drop',
              });
            }
            continue;
          }
        } catch {
          // Continue as direct file
        }
      }

      if (isElectronShell && !fullPath) {
        unbackedCount++;
        continue;
      }

      candidates.push({
        filePath: fullPath || undefined,
        fileName: file.name,
        sizeBytes: file.size,
        sourceBatch: 'User-Drop',
        blobUrl: !fullPath ? URL.createObjectURL(file) : undefined,
      });
    }

    if (candidates.length === 0 && unbackedCount > 0) {
      pushToast(
        locale === 'ar'
          ? 'اسحب الملفات مباشرة من جهازك (Windows Explorer) وليس من نافذة متصفح خارجية'
          : 'Drag local files directly from Windows Explorer rather than an external browser window',
        'warning'
      );
      return;
    }

    await commitImportedCandidates(candidates, 'dropped');
  };

  const handlePickImages = async () => {
    const api = window.mediashrinkAPI;
    if (api?.media?.openFiles) {
      try {
        const res = await api.media.openFiles({
          title:
            locale === 'ar'
              ? 'اختر الصور أو الفيديوهات المراد تحسينها'
              : 'Select Images or Videos to Optimize',
        });
        if (!res.ok) {
          pushToast(
            locale === 'ar'
              ? `تعذر فتح نافذة الملفات: ${res.error.message}`
              : `Failed to open file dialog: ${res.error.message}`,
            'error'
          );
          return;
        }
        if (res.data && res.data.length > 0) {
          const candidates: ImportCandidate[] = res.data.map((filePath, i) => {
            const fileName = filePath.split(/[/\\]/).pop() || `media-${i}`;
            const dotIdx = fileName.lastIndexOf('.');
            const ext = dotIdx >= 0 ? fileName.slice(dotIdx).toLowerCase() : '';
            const isVideo = SUPPORTED_VIDEO_EXTENSIONS.has(ext);
            return {
              filePath,
              fileName,
              sizeBytes: 0,
              mediaTypeHint: isVideo ? 'video' : 'image',
              sourceBatch: 'User-Dialog',
            };
          });
          await commitImportedCandidates(candidates, 'picked');
          return;
        }
        return;
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[PICK_IMAGES_ERROR]', err);
        pushToast(
          locale === 'ar' ? 'حدث خطأ أثناء اختيار الملفات' : 'Error while picking files',
          'error'
        );
        return;
      }
    }

    if (!isElectronShell) {
      fileInputRef.current?.click();
    }
  };

  const handlePickFolder = async () => {
    const api = window.mediashrinkAPI;
    if (api?.media?.openFolder) {
      try {
        const res = await api.media.openFolder({
          title: locale === 'ar' ? 'اختر مجلد الإخراج' : 'Select Output Folder',
        });
        if (res.ok && res.data) {
          setOutputFolder(res.data);
          if (settings) {
            void updateSettingField('outputDirectory', res.data);
          }
          pushToast(
            locale === 'ar' ? `تم تحديد مجلد الإخراج: ${res.data}` : `Output folder set: ${res.data}`,
            'success'
          );
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[PICK_FOLDER_ERROR]', err);
      }
    }
  };

  const handleOpenExplorer = async (targetPath?: string) => {
    const dirToOpen = (targetPath || outputFolder).trim();
    if (!dirToOpen) {
      pushToast(
        locale === 'ar'
          ? 'لم يتم تحديد مجلد الإخراج بعد'
          : 'No output folder has been selected yet',
        'warning'
      );
      return;
    }

    const api = window.mediashrinkAPI;
    if (api?.shell?.openPath) {
      try {
        const res = await api.shell.openPath(dirToOpen);
        if (res.ok) {
          pushToast(
            locale === 'ar'
              ? `تم فتح المجلد في مستكشف Windows: ${dirToOpen}`
              : `Opened in Windows Explorer: ${dirToOpen}`,
            'success'
          );
          return;
        }
        pushToast(
          locale === 'ar'
            ? `تعذر فتح المجلد: ${res.error.message}`
            : `Failed to open folder: ${res.error.message}`,
          'error'
        );
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushToast(
          locale === 'ar' ? `تعذر فتح المجلد: ${msg}` : `Failed to open folder: ${msg}`,
          'error'
        );
        return;
      }
    }
    pushToast(
      locale === 'ar'
        ? `معاينة فتح المجلد: ${dirToOpen}`
        : `Preview open folder: ${dirToOpen}`,
      'info'
    );
  };

  const handleShowItemInFolder = async (file: SampleFileItem) => {
    const api = window.mediashrinkAPI;
    const target = file.outputPath || file.realPath;
    if (target && api?.shell?.showItemInFolder) {
      try {
        const res = await api.shell.showItemInFolder(target);
        if (res.ok) {
          pushToast(
            locale === 'ar'
              ? `تم تحديد الملف في مستكشف Windows: ${file.fileName}`
              : `Revealed in Windows Explorer: ${file.fileName}`,
            'success'
          );
          return;
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[SHOW_ITEM_ERROR]', err);
      }
    }
    await handleOpenExplorer();
  };

  const handleDownloadSingle = async (file: SampleFileItem) => {
    const api = window.mediashrinkAPI;
    if (file.outputPath && api?.shell?.showItemInFolder) {
      try {
        const res = await api.shell.showItemInFolder(file.outputPath);
        if (res.ok) {
          pushToast(
            locale === 'ar'
              ? `الملف المحسّن جاهز في المجلد: ${file.fileName}`
              : `Optimized file ready in folder: ${file.fileName}`,
            'success',
            locale === 'ar' ? 'فتح المجلد' : 'Open Folder',
            () => void handleOpenExplorer()
          );
          return;
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[DOWNLOAD_SINGLE_ERROR]', err);
      }
    }

    if (isDesktopEnvironment()) {
      await handleOpenExplorer();
      return;
    }

    pushToast(
      locale === 'ar'
        ? `معاينة موقع الملف: ${file.fileName}`
        : `Preview located file: ${file.fileName}`,
      'info'
    );
  };

  const handleDownloadAll = async () => {
    await handleOpenExplorer();
  };

  const handleExportReport = (fmt: 'csv' | 'html') => {
    const reportFiles = files.length > 0 ? files : isElectronShell ? [] : SAMPLE_FILES;
    if (reportFiles.length === 0) {
      pushToast(
        locale === 'ar'
          ? 'لا توجد ملفات لتصدير التقرير بعد'
          : 'No files available to export report',
        'warning'
      );
      return;
    }
    if (fmt === 'csv') {
      const headers = ['File Name', 'Status', 'Original Size', 'Optimized Size', 'Savings', 'Format', 'Dimensions'];
      const rows = reportFiles.map((f) => [
        `"${f.fileName}"`,
        `"${f.status}"`,
        `"${f.originalSizeLabel.en}"`,
        `"${f.optimizedSizeLabel.en}"`,
        `"${f.savedDeltaLabel.en}"`,
        `"${f.targetFormatLabel.en}"`,
        `"${f.dimensions}"`,
      ]);
      const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `mediashrink-report-${Date.now()}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } else {
      const htmlContent = `<!DOCTYPE html>
<html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}">
<head>
  <meta charset="utf-8" />
  <title>MediaShrink Optimization Report</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0b1120; color: #f8fafc; padding: 2rem; }
    h1 { color: #38bdf8; }
    table { width: 100%; border-collapse: collapse; margin-top: 1rem; }
    th, td { border: 1px solid #334155; padding: 8px 12px; text-align: start; }
    th { background: #1e293b; color: #94a3b8; }
    tr:nth-child(even) { background: #0f172a; }
  </style>
</head>
<body>
  <h1>${locale === 'ar' ? 'تقرير تحسين الوسائط — MediaShrink' : 'MediaShrink Optimization Report'}</h1>
  <p>${locale === 'ar' ? 'تاريخ التقرير: ' : 'Generated on: '}${new Date().toLocaleString()}</p>
  <table>
    <thead>
      <tr>
        <th>${locale === 'ar' ? 'اسم الملف' : 'File Name'}</th>
        <th>${locale === 'ar' ? 'الحالة' : 'Status'}</th>
        <th>${locale === 'ar' ? 'الحجم الأصلي' : 'Original Size'}</th>
        <th>${locale === 'ar' ? 'الحجم المحسّن' : 'Optimized Size'}</th>
        <th>${locale === 'ar' ? 'نسبة التوفير' : 'Savings'}</th>
        <th>${locale === 'ar' ? 'الصيغة' : 'Format'}</th>
      </tr>
    </thead>
    <tbody>
      ${reportFiles.map((f) => `<tr>
        <td>${f.fileName}</td>
        <td>${f.status}</td>
        <td>${f.originalSizeLabel[locale]}</td>
        <td>${f.optimizedSizeLabel[locale]}</td>
        <td>${f.savedDeltaLabel[locale]}</td>
        <td>${f.targetFormatLabel[locale]}</td>
      </tr>`).join('')}
    </tbody>
  </table>
</body>
</html>`;
      const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `mediashrink-report-${Date.now()}.html`;
      link.click();
      URL.revokeObjectURL(url);
    }

    pushToast(
      locale === 'ar'
        ? `تم تنزيل وتصدير تقرير ${fmt.toUpperCase()} بنجاح`
        : `Successfully exported ${fmt.toUpperCase()} report`,
      'success'
    );
  };

  const handleWindowAction = (action: 'minimize' | 'maximize' | 'close') => {
    const api = window.mediashrinkAPI;
    if (api) {
      void api
        .performWindowAction(action)
        .then((res) => {
          if (res.ok && action === 'maximize') {
            setIsMaximized(res.data.isMaximized);
          }
        })
        .catch(() => {});
      return;
    }

    if (action === 'maximize') {
      setIsMaximized((m) => !m);
      return;
    }
    pushToast(
      locale === 'ar'
        ? `محاكاة زر نافذة Windows (${action === 'minimize' ? 'تصغير' : 'إغلاق'})`
        : `Windows caption button preview (${action})`,
      'info'
    );
  };

  const activeQueueCount = queueItems.filter(
    (i) => i.status === 'analyzing' || i.status === 'processing' || i.status === 'pending'
  ).length;

  const fillViewport = isMaximized || isElectronShell;

  return (
    <div
      className={`h-screen w-screen overflow-hidden bg-[#04060D] flex items-center justify-center ${
        fillViewport ? 'p-0' : 'p-2 sm:p-3'
      }`}
    >
      {/* Hidden File Dialog Fallbacks */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,video/*,.jpg,.jpeg,.png,.webp,.avif,.gif,.svg,.bmp,.tiff,.tif,.mp4,.webm,.mov,.mkv,.avi,.m4v"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleDropFiles(Array.from(e.target.files));
          }
          e.target.value = '';
        }}
        className="hidden"
        style={{ display: 'none' }}
      />
      <input
        ref={folderInputRef}
        type="file"
        // @ts-expect-error webkitdirectory is standard in Chromium
        webkitdirectory="true"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleDropFiles(Array.from(e.target.files));
          }
          e.target.value = '';
        }}
        className="hidden"
        style={{ display: 'none' }}
      />

      {/* Windows Desktop App Shell */}
      <div
        className={`w-full flex flex-col bg-[#0B1120] overflow-hidden transition-all duration-200 ${
          fillViewport
            ? 'h-full rounded-none border-0'
            : 'max-w-[1280px] h-full max-h-[820px] rounded-xl border border-slate-800/90 shadow-[0_24px_70px_-15px_rgba(0,0,0,0.9)]'
        }`}
      >
        {/* Custom Windows 11 Titlebar */}
        <WindowsTitlebar
          locale={locale}
          activeScreen={activeScreen}
          viewState={viewState}
          sidebarCollapsed={sidebarCollapsed}
          isDesktopShell={isElectronShell}
          onToggleLocale={() => {
            const nextLocale: Locale = locale === 'ar' ? 'en' : 'ar';
            setLocale(nextLocale);
            if (isDesktopEnvironment()) {
              void updateSettingField('language', nextLocale);
            }
          }}
          onChangeViewState={(mode) => {
            setViewState(mode);
            if (mode === 'populated') setFiles(SAMPLE_FILES);
          }}
          onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
          onWindowAction={handleWindowAction}
        />

        {/* Sample Prototype Transparency Strip - hidden in real Electron desktop app */}
        {!isElectronShell && (
          <div className="bg-[#0E1526]/95 border-b border-slate-800/80 px-4 py-1.5 flex items-center justify-between gap-3 text-[12px] text-slate-300 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="truncate">{t.sampleBanner}</span>
            </div>
            <span className="text-[11.5px] font-medium text-sky-300 whitespace-nowrap shrink-0">
              {t.sampleBadge}
            </span>
          </div>
        )}

        {/* Workspace Body: Sidebar + Main Viewport */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <Sidebar
            locale={locale}
            activeScreen={activeScreen}
            collapsed={sidebarCollapsed}
            activeQueueCount={activeQueueCount}
            onSelectScreen={setActiveScreen}
            onOpenProModal={() => setProModalOpen(true)}
          />

          <main className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden p-5 lg:p-6 bg-[#0B1120]">
            {activeScreen === 'dashboard' && (
              <DashboardScreen
                locale={locale}
                viewState={viewState}
                onDropFiles={handleDropFiles}
                onPickImages={handlePickImages}
                onPickFolder={handlePickInputFolder}
                onDropSampleImages={() => {
                  setFiles(SAMPLE_FILES);
                  setViewState('populated');
                  setActiveScreen('optimizer');
                }}
                onDropSampleZip={() => {
                  setZipTree(SAMPLE_ZIP_TREE);
                  setViewState('populated');
                  setActiveScreen('zip');
                }}
                onSelectPreset={(mode, target) => {
                  setOptMode(mode);
                  setTargetFormat(target);
                  setFiles((prev) => (prev.length === 0 && !isElectronShell ? SAMPLE_FILES : prev));
                  setViewState('populated');
                  setActiveScreen('optimizer');
                  pushToast(
                    locale === 'ar'
                      ? `تم تفعيل نمط: ${mode === 'smart_auto' ? 'الذكي التلقائي' : mode === 'balanced' ? 'المتوازن للويب' : 'الجودة القصوى'}`
                      : `Activated preset: ${mode}`,
                    'info'
                  );
                }}
                onNavigate={setActiveScreen}
              />
            )}

            {activeScreen === 'optimizer' && (
              <ImageOptimizerScreen
                locale={locale}
                viewState={viewState}
                files={files}
                mode={optMode}
                targetFormat={targetFormat}
                metadataPolicy={metadataPolicy}
                maxDimension={maxDimension}
                onChangeMode={setOptMode}
                onChangeTarget={setTargetFormat}
                onChangeMetadata={setMetadataPolicy}
                onChangeMaxDimension={setMaxDimension}
                onPickImages={handlePickImages}
                onPickFolder={handlePickInputFolder}
                onDropFiles={handleDropFiles}
                onLoadSamples={() => {
                  setFiles(SAMPLE_FILES);
                  setViewState('populated');
                }}
                onClearFiles={() => {
                  files.forEach((f) => {
                    if (f.thumbnail && f.thumbnail.startsWith('blob:')) {
                      URL.revokeObjectURL(f.thumbnail);
                    }
                  });
                  setFiles([]);
                }}
                onRemoveFile={(id) =>
                  setFiles((prev) => {
                    const target = prev.find((item) => item.id === id);
                    if (target?.thumbnail && target.thumbnail.startsWith('blob:')) {
                      URL.revokeObjectURL(target.thumbnail);
                    }
                    return prev.filter((item) => item.id !== id);
                  })
                }
                onStartOptimization={handleStartOptimization}
              />
            )}

            {activeScreen === 'zip' && (
              <ZipProcessorScreen
                locale={locale}
                viewState={viewState}
                zipTree={zipTree}
                onToggleZipNode={handleToggleZipNode}
                onSelectAllSupported={handleSelectAllZipImages}
                onStartZipProcessing={handleStartZipProcessing}
                onLoadSampleZip={() => {
                  setZipTree(SAMPLE_ZIP_TREE);
                  setViewState('populated');
                }}
              />
            )}

            {activeScreen === 'queue' && (
              <ProcessingQueueScreen
                locale={locale}
                viewState={viewState}
                items={queueItems}
                isPaused={isQueuePaused}
                isRunning={isBatchRunning}
                hasRecoveryBanner={hasRecoveryBanner}
                onSimulateRun={() => {
                  if (isDesktopEnvironment()) {
                    void handleStartOptimization();
                  } else {
                    runQueueSimulation();
                  }
                }}
                onTogglePauseAll={handleTogglePauseAll}
                onCancelAll={() => {
                  if (simTimerRef.current) {
                    window.clearInterval(simTimerRef.current);
                    simTimerRef.current = null;
                  }
                  const abortedRealBatch = coordinatorRef.current?.cancel() ?? false;
                  if (
                    !abortedRealBatch &&
                    isDesktopEnvironment() &&
                    isBatchRunning &&
                    typeof window.mediashrinkAPI?.queue?.cancel === 'function'
                  ) {
                    void window.mediashrinkAPI.queue.cancel();
                  }
                  if (!abortedRealBatch) {
                    setQueueItems((prev) =>
                      prev.map((item) =>
                        item.status === 'processing' || item.status === 'pending' || item.status === 'analyzing'
                          ? { ...item, status: 'cancelled', progress: 0 }
                          : item
                      )
                    );
                  }
                  pushToast(
                    locale === 'ar'
                      ? 'تم إرسال طلب إلغاء الطابور وتنظيف المؤقتات (الأصل سليم)'
                      : 'Queue cancellation requested & temp files cleaned',
                    'warning'
                  );
                }}
                onCancelItem={(id) => {
                  if (
                    isDesktopEnvironment() &&
                    isBatchRunning &&
                    activeQueueBatchIdRef.current &&
                    window.mediashrinkAPI?.queue?.cancelItem
                  ) {
                    void window.mediashrinkAPI.queue.cancelItem(activeQueueBatchIdRef.current, id);
                    setQueueItems((prev) =>
                      prev.map((item) =>
                        item.id === id ? { ...item, status: 'cancelled', progress: 0 } : item
                      )
                    );
                    return;
                  }
                  setQueueItems((prev) => prev.filter((item) => item.id !== id));
                }}
                onRetryItem={(id) => {
                  if (isDesktopEnvironment()) {
                    const targetFile =
                      files.find((f) => f.id === id) ?? queueItems.find((q) => q.id === id);
                    if (targetFile?.realPath && !isBatchRunning) {
                      setFiles((prev) =>
                        prev.map((f) =>
                          f.id === id ? { ...f, status: 'pending', progress: 0 } : f
                        )
                      );
                      setActiveScreen('optimizer');
                      pushToast(
                        locale === 'ar'
                          ? 'أُعيد تجهيز الملف في قائمة التحسين — اضغط بدء المعالجة'
                          : 'File reset to pending in Optimizer — click Start Optimization',
                        'info'
                      );
                    } else {
                      pushToast(
                        locale === 'ar'
                          ? 'انتظر اكتمال الدفعة الحالية ثم أعد المحاولة'
                          : 'Wait for current batch to finish before retrying',
                        'warning'
                      );
                    }
                    return;
                  }
                  setQueueItems((prev) =>
                    prev.map((item) =>
                      item.id === id
                        ? { ...item, status: 'analyzing', progress: 25 }
                        : item
                    )
                  );
                }}
                onDismissRecovery={(resume) => {
                  setHasRecoveryBanner(false);
                  const pendingBatch = interruptedBatch;
                  setInterruptedBatch(null);

                  if (!isDesktopEnvironment() || !pendingBatch) {
                    if (resume && !isDesktopEnvironment()) runQueueSimulation();
                    return;
                  }

                  if (!resume) {
                    void window.mediashrinkAPI?.batches?.dismissInterrupted?.(pendingBatch.id);
                    return;
                  }

                  // Resume exact interrupted batchId without reprocessing done/skipped items
                  const mappedItems: SampleFileItem[] = pendingBatch.items.map((dbItem) => {
                    const extMatch = dbItem.fileName.includes('.')
                      ? '.' + dbItem.fileName.split('.').pop()!.toLowerCase()
                      : '';
                    const fmtUpper = dbItem.originalFormat.toUpperCase();
                    const detectedType: SampleFileItem['detectedType'] =
                      fmtUpper === 'PNG'
                        ? 'PNG'
                        : fmtUpper === 'JPEG' || fmtUpper === 'JPG'
                          ? 'JPEG'
                          : fmtUpper === 'WEBP'
                            ? 'WebP'
                            : fmtUpper === 'AVIF'
                              ? 'AVIF'
                              : ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'].includes(extMatch)
                                ? 'Video'
                                : 'Unknown';

                    return {
                      id: dbItem.id,
                      fileName: dbItem.fileName,
                      claimedExtension: extMatch,
                      detectedType,
                      realPath: dbItem.sourcePath,
                      outputPath: dbItem.outputPath ?? undefined,
                      mediaType: detectedType === 'Video' ? 'video' : 'image',
                      originalSizeLabel: formatBilingualBytes(dbItem.originalSize),
                      optimizedSizeLabel:
                        dbItem.outputSize !== null
                          ? formatBilingualBytes(dbItem.outputSize)
                          : { ar: '-', en: '-' },
                      savedDeltaLabel: { ar: '-', en: '-' },
                      qualityMetricLabel: { ar: '-', en: '-' },
                      targetFormatLabel: {
                        ar: (dbItem.outputFormat || pendingBatch.targetFormat).toUpperCase(),
                        en: (dbItem.outputFormat || pendingBatch.targetFormat).toUpperCase(),
                      },
                      dimensions:
                        dbItem.width && dbItem.height ? `${dbItem.width} × ${dbItem.height}` : '-',
                      status:
                        dbItem.status === 'analyzing' || dbItem.status === 'ready'
                          ? 'pending'
                          : (dbItem.status as SampleFileItem['status']),
                      progress: dbItem.status === 'done' || dbItem.status === 'skipped' ? 100 : 0,
                      category: { ar: 'استرداد جلسة', en: 'Recovered session' },
                      sourceBatch: pendingBatch.name,
                      decisionTitle: { ar: '', en: '' },
                      whyExplanation: { ar: dbItem.errorMessage || '', en: dbItem.errorMessage || '' },
                      originalBytes: dbItem.originalSize,
                      outputBytes: dbItem.outputSize ?? 0,
                    };
                  });

                  setQueueItems(mappedItems);
                  setFiles(mappedItems);
                  setIsBatchRunning(true);
                  setIsQueuePaused(false);
                  activeQueueBatchIdRef.current = pendingBatch.id;

                  const unsubscribe = window.mediashrinkAPI?.queue?.onStateChanged?.((snapshot) => {
                    if (snapshot.batchId && snapshot.batchId !== pendingBatch.id) return;
                    const upd = snapshot.lastItemUpdate;
                    if (upd) {
                      const applyRecoveryUpdate = (list: SampleFileItem[]) =>
                        list.map((q) => {
                          if (q.id !== upd.itemId) return q;
                          if (upd.status === 'done' && upd.originalBytes !== undefined && upd.outputBytes !== undefined) {
                            const { savedDelta } = formatBilingualSavings(upd.originalBytes, upd.outputBytes);
                            const fmtUpper = (upd.outputFormat || q.detectedType || 'MEDIA').toUpperCase();
                            return {
                              ...q,
                              status: upd.status,
                              progress: upd.progress,
                              outputPath: upd.outputPath ?? q.outputPath,
                              thumbnail: upd.outputPath ? toMediaProtocolUrl(upd.outputPath) : q.thumbnail,
                              originalBytes: upd.originalBytes,
                              outputBytes: upd.outputBytes,
                              originalSizeLabel: formatBilingualBytes(upd.originalBytes),
                              optimizedSizeLabel: formatBilingualBytes(upd.outputBytes),
                              savedDeltaLabel: savedDelta,
                              targetFormatLabel: { ar: fmtUpper, en: fmtUpper },
                              dimensions:
                                upd.width && upd.height ? `${upd.width} × ${upd.height}` : q.dimensions,
                              qualityMetricLabel:
                                upd.savingPercent !== undefined
                                  ? { ar: `وفر ${upd.savingPercent}%`, en: `Saved ${upd.savingPercent}%` }
                                  : q.qualityMetricLabel,
                              decisionTitle: {
                                ar: `تم التحسين إلى ${fmtUpper}`,
                                en: `Optimized to ${fmtUpper}`,
                              },
                            };
                          }
                          if (upd.status === 'skipped') {
                            return {
                              ...q,
                              status: upd.status,
                              progress: 100,
                              optimizedSizeLabel: formatBilingualBytes(
                                upd.originalBytes ?? q.originalBytes ?? 0
                              ),
                              savedDeltaLabel: { ar: '0%', en: '0%' },
                            };
                          }
                          return {
                            ...q,
                            status: upd.status,
                            progress: upd.progress,
                            outputPath: upd.outputPath ?? q.outputPath,
                            outputBytes: upd.outputBytes ?? q.outputBytes,
                          };
                        });

                      setQueueItems(applyRecoveryUpdate);
                      setFiles(applyRecoveryUpdate);
                    }
                    if (snapshot.runState === 'idle') {
                      unsubscribe?.();
                      setIsBatchRunning(false);
                      setIsQueuePaused(false);
                      activeQueueBatchIdRef.current = null;
                      pushToast(
                        locale === 'ar'
                          ? 'اكتمل استئناف الدفعة المستردة بنجاح'
                          : 'Recovered batch resumed and completed',
                        'success',
                        locale === 'ar' ? 'عرض النتائج' : 'View Results',
                        () => setActiveScreen('results')
                      );
                    }
                  });

                  void window.mediashrinkAPI?.queue?.resumeInterrupted?.(pendingBatch.id);
                }}
                onGoToResults={() => setActiveScreen('results')}
                onGoToOptimizer={() => setActiveScreen('optimizer')}
                onOpenExplorer={() => handleOpenExplorer()}
                onOpenItemFolder={handleShowItemInFolder}
                onDownloadSingle={handleDownloadSingle}
                onDownloadAll={handleDownloadAll}
                outputFolder={outputFolder}
                onGoToDownloads={() => setActiveScreen('downloads')}
                onUpdateItemSettings={handleUpdateItemSettings}
              />
            )}

            {activeScreen === 'results' && (
              <ResultsComparisonScreen
                locale={locale}
                viewState={viewState}
                files={files}
                outputFolder={outputFolder}
                onExportReport={handleExportReport}
                onDownloadSingle={handleDownloadSingle}
                onCopySnippet={(snippet) => {
                  if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(snippet).catch(() => {});
                  }
                  pushToast(
                    locale === 'ar'
                      ? 'تم نسخ مقتطف HTML المتجاوب'
                      : 'Copied responsive HTML snippet',
                    'success'
                  );
                }}
                onGoToDownloads={() => setActiveScreen('downloads')}
                onLoadSampleResults={() => {
                  if (isElectronShell) {
                    setActiveScreen('optimizer');
                    return;
                  }
                  setFiles(SAMPLE_FILES);
                  setViewState('populated');
                }}
                onOpenExplorer={() => handleOpenExplorer()}
                onOpenItemFolder={handleShowItemInFolder}
              />
            )}

            {activeScreen === 'downloads' && (
              <DownloadCenterScreen
                locale={locale}
                viewState={viewState}
                files={files}
                outputFolder={outputFolder}
                onChangeOutputFolder={setOutputFolder}
                onPickFolder={handlePickFolder}
                onDownloadSingle={handleDownloadSingle}
                onDownloadAll={handleDownloadAll}
                onExportZip={() => {
                  void handleOpenExplorer();
                }}
                onExportReport={handleExportReport}
                onOpenExplorer={() => handleOpenExplorer()}
                onOpenItemFolder={handleShowItemInFolder}
                onGoToResults={() => setActiveScreen('results')}
              />
            )}

            {activeScreen === 'settings' && (
              <SettingsScreen
                locale={locale}
                outputFolder={outputFolder}
                onChangeLocale={(newLoc) => {
                  setLocale(newLoc);
                  updateSettingField('language', newLoc);
                }}
                onChangeOutputFolder={(newDir) => {
                  setOutputFolder(newDir);
                  updateSettingField('outputDirectory', newDir);
                }}
                onOpenProModal={() => setProModalOpen(true)}
                onNotify={(msg) => pushToast(msg, 'success')}
              />
            )}
          </main>
        </div>
      </div>

      {/* SMH Welcome & Brand Modal */}
      <SmhWelcomeModal
        open={smhWelcomeOpen}
        locale={locale}
        showOnStartup={smhWelcomeStartup}
        onToggleStartup={(show) => {
          setSmhWelcomeStartup(show);
          try {
            localStorage.setItem('mediashrink_smh_welcome_startup', show ? 'true' : 'false');
          } catch {}
        }}
        onClose={() => setSmhWelcomeOpen(false)}
      />

      {/* Pro Version / License Modal */}
      <ProModal
        open={proModalOpen}
        locale={locale}
        onClose={() => setProModalOpen(false)}
        onActivatePreviewKey={(key) =>
          pushToast(
            locale === 'ar'
              ? `معاينة تفعيل المفتاح: ${key}`
              : `License key preview activated: ${key}`,
            'success'
          )
        }
      />

      {/* Toast Stack */}
      <div className="fixed bottom-4 end-4 z-50 flex flex-col gap-2 max-w-sm">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#1E293B] border border-slate-700/90 shadow-[var(--ms-shadow-overlay)] text-[13px] text-slate-100"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2
                className={`w-4 h-4 shrink-0 ${
                  toast.tone === 'warning'
                    ? 'text-amber-400'
                    : toast.tone === 'error'
                      ? 'text-red-400'
                      : toast.tone === 'success'
                        ? 'text-emerald-400'
                        : 'text-sky-400'
                }`}
              />
              <span className="truncate">{toast.message}</span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  onClick={toast.onAction}
                  className="text-[12px] font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap"
                >
                  {toast.actionLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setToasts((prev) => prev.filter((item) => item.id !== toast.id))
                }
                className="text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export const PrototypeApp: React.FC = () => {
  return (
    <SettingsProvider>
      <PrototypeAppContent />
    </SettingsProvider>
  );
};

export type ScreenId =
  | 'dashboard'
  | 'optimizer'
  | 'zip'
  | 'queue'
  | 'results'
  | 'downloads'
  | 'settings';

export type Locale = 'ar' | 'en';

export type ViewStateMode = 'populated' | 'empty' | 'loading' | 'failed';

export type FileStatus =
  | 'pending'
  | 'analyzing'
  | 'ready'
  | 'processing'
  | 'done'
  | 'skipped'
  | 'failed'
  | 'cancelled';

export type OptimizationMode =
  | 'smart_auto'
  | 'balanced'
  | 'best_quality'
  | 'smallest_size'
  | 'custom_target';

export type OutputFormat =
  | 'auto'
  | 'webp'
  | 'avif'
  | 'png'
  | 'jpeg'
  | 'website_ready'
  | 'webm'
  | 'mp4';

export type MetadataPolicy = 'strip_gps_keep_icc' | 'strip_all' | 'keep_all';

export interface BilingualText {
  ar: string;
  en: string;
}

export interface SampleFileItem {
  id: string;
  fileName: string;
  claimedExtension: string;
  detectedType: 'PNG' | 'JPEG' | 'WebP' | 'AVIF' | 'Video' | 'Unknown';
  extensionMismatch?: boolean;
  dimensions: string;
  originalSizeLabel: BilingualText;
  optimizedSizeLabel: BilingualText;
  savedDeltaLabel: BilingualText;
  qualityMetricLabel: BilingualText;
  targetFormatLabel: BilingualText;
  status: FileStatus;
  progress: number;
  thumbnail?: string;
  proxyThumbnail?: string;
  category: BilingualText;
  decisionTitle: BilingualText;
  whyExplanation: BilingualText;
  suggestedAction?: BilingualText;
  websiteReadyHints?: {
    widths: number[];
    warning?: BilingualText;
  };
  sourceBatch: string;
  realPath?: string;
  outputPath?: string;
  originalBytes?: number;
  outputBytes?: number;
  mediaType?: 'image' | 'video';
  relativePath?: string;
  customSettings?: {
    quality?: number;
    targetFormat?: OutputFormat;
    maxWidth?: number;
    maxHeight?: number;
  };
}

export interface ZipTreeNode {
  id: string;
  name: string;
  path: string;
  nodeType: 'folder' | 'image' | 'unsupported' | 'encrypted' | 'corrupt' | 'security_blocked';
  sizeLabel: BilingualText;
  detectedFormat?: BilingualText;
  selected: boolean;
  reason?: BilingualText;
  children?: ZipTreeNode[];
}

export interface SampleBatchSummary {
  id: string;
  name: BilingualText;
  itemCountLabel: BilingualText;
  modeLabel: BilingualText;
  status: 'done' | 'partial';
  totalOriginalLabel: BilingualText;
  totalResultLabel: BilingualText;
  savedSummaryLabel: BilingualText;
  timestampLabel: BilingualText;
}

export interface ToastNotification {
  id: string;
  tone: 'success' | 'info' | 'warning' | 'error';
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

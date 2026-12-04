import armchairImg from '@/src/assets/images/sample_armchair_product_1794722516863.jpg';
import mountainLakeImg from '@/src/assets/images/sample_mountain_lake_1794722518074.jpg';
import ceramicVaseImg from '@/src/assets/images/sample_ceramic_vase_1794722517624.jpg';
import type { SampleBatchSummary, SampleFileItem, ZipTreeNode } from '../types';

export const SAMPLE_FILES: SampleFileItem[] = [
  {
    id: 'file-1',
    fileName: 'walnut-armchair-living.jpg',
    claimedExtension: '.jpg',
    detectedType: 'PNG',
    extensionMismatch: true,
    dimensions: '2400 × 1800 px',
    originalSizeLabel: { ar: 'عينة 4.20 MB', en: 'Sample 4.20 MB' },
    optimizedSizeLabel: { ar: 'عينة 1.18 MB', en: 'Sample 1.18 MB' },
    savedDeltaLabel: { ar: 'عينة −71.9%', en: 'Sample −71.9%' },
    qualityMetricLabel: { ar: 'عينة SSIM 0.986', en: 'Sample SSIM 0.986' },
    targetFormatLabel: { ar: 'WebP (جودة 82)', en: 'WebP (Q 82)' },
    status: 'done',
    progress: 100,
    thumbnail: armchairImg,
    category: {
      ar: 'صورة منتج (أثاث داخلي)',
      en: 'Product Photography (Interior)',
    },
    decisionTitle: {
      ar: 'تم التحويل إلى WebP (رغم امتداد .jpg الخاطئ)',
      en: 'Converted to WebP (corrected from disguised PNG)',
    },
    whyExplanation: {
      ar: 'كشف فحص Magic Bytes أن الملف PNG حقيقي بامتداد .jpg، وبدون قناة شفافية فعّالة. جُرّب AVIF وWebP واختير WebP بجودة 82 لتحقيق التوازن الأسرع والأصغر لصفحة المتجر.',
      en: 'Magic Bytes revealed true PNG content inside a .jpg extension with no active alpha channel. WebP Q82 delivered the best quality-to-weight balance for storefront product cards.',
    },
    websiteReadyHints: {
      widths: [480, 960, 1440],
      warning: {
        ar: 'فرصة متبقية: العرض الأصلي (2400px) أكبر من حاجة بطاقة المنتج؛ يُنصح باستخدام العرض المتجاوب 960px.',
        en: 'Opportunity: Original 2400px width exceeds standard product card container; use the 960px responsive variant.',
      },
    },
    sourceBatch: 'Furniture-Catalog-Sample',
  },
  {
    id: 'file-2',
    fileName: 'alpine-sunrise-hero.jpg',
    claimedExtension: '.jpg',
    detectedType: 'JPEG',
    dimensions: '3840 × 2160 px',
    originalSizeLabel: { ar: 'عينة 5.60 MB', en: 'Sample 5.60 MB' },
    optimizedSizeLabel: { ar: 'عينة 1.42 MB', en: 'Sample 1.42 MB' },
    savedDeltaLabel: { ar: 'عينة −74.6%', en: 'Sample −74.6%' },
    qualityMetricLabel: { ar: 'عينة SSIM 0.981', en: 'Sample SSIM 0.981' },
    targetFormatLabel: { ar: 'AVIF / WebP', en: 'AVIF / WebP' },
    status: 'done',
    progress: 100,
    thumbnail: mountainLakeImg,
    category: {
      ar: 'صورة بانر رئيسية غنية بالتفاصيل',
      en: 'High-Detail Hero Landscape',
    },
    decisionTitle: {
      ar: 'تم اختيار WebP مع نسخة احتياطية متجاوبة',
      en: 'Selected WebP with responsive Website Ready srcset',
    },
    whyExplanation: {
      ar: 'الصورة فوتوغرافية غنية بتفاصيل الأشجار وانعكاس الماء. حافظ المحرك على ملف الألوان ICC وأزال بيانات الموقع GPS مع توليد 3 عروض لصفحة الهبوط.',
      en: 'Photographic scene with fine foliage and water reflections. Preserved ICC color profile, stripped GPS EXIF, and generated 3 responsive breakpoints.',
    },
    websiteReadyHints: {
      widths: [640, 1280, 1920],
    },
    sourceBatch: 'Furniture-Catalog-Sample',
  },
  {
    id: 'file-3',
    fileName: 'terracotta-vases-studio.png',
    claimedExtension: '.png',
    detectedType: 'PNG',
    dimensions: '2000 × 1500 px',
    originalSizeLabel: { ar: 'عينة 3.10 MB', en: 'Sample 3.10 MB' },
    optimizedSizeLabel: { ar: 'عينة 0.94 MB', en: 'Sample 0.94 MB' },
    savedDeltaLabel: { ar: 'عينة −69.7%', en: 'Sample −69.7%' },
    qualityMetricLabel: { ar: 'عينة SSIM 0.991', en: 'Sample SSIM 0.991' },
    targetFormatLabel: { ar: 'WebP (ضغط ذكي)', en: 'WebP Lossy' },
    status: 'done',
    progress: 100,
    thumbnail: ceramicVaseImg,
    category: {
      ar: 'صورة استوديو بملمس سطحي دقيق',
      en: 'Studio Texture Photography',
    },
    decisionTitle: {
      ar: 'تحويل متوازن يحافظ على حبوب السيراميك والحجر',
      en: 'Balanced conversion preserving stone and clay grain',
    },
    whyExplanation: {
      ar: 'اختير حد جودة أعلى قليلًا لتجنب تنعيم ملمس الترافرتين والفخار، مع خفض واضح للحجم مناسب للمعرض.',
      en: 'Applied a higher quality floor to prevent smoothing travertine stone pores and matte clay grain while reducing payload.',
    },
    websiteReadyHints: {
      widths: [480, 960],
    },
    sourceBatch: 'Furniture-Catalog-Sample',
  },
  {
    id: 'file-4',
    fileName: 'minimal-badge-already-tight.png',
    claimedExtension: '.png',
    detectedType: 'PNG',
    dimensions: '512 × 512 px',
    originalSizeLabel: { ar: 'عينة 42 KB', en: 'Sample 42 KB' },
    optimizedSizeLabel: { ar: 'عينة 42 KB', en: 'Sample 42 KB' },
    savedDeltaLabel: { ar: '0% (أُبقي الأصل)', en: '0% (Kept Original)' },
    qualityMetricLabel: { ar: 'مطابق للأصل 100%', en: 'Exact Original' },
    targetFormatLabel: { ar: 'PNG الأصلي', en: 'Original PNG' },
    status: 'skipped',
    progress: 100,
    thumbnail: ceramicVaseImg,
    category: {
      ar: 'عنصر واجهة مضغوط مسبقًا',
      en: 'Pre-Optimized Graphic Asset',
    },
    decisionTitle: {
      ar: 'أُبقي الملف الأصلي: الناتج كان أكبر بنسبة طفيفة',
      en: 'Kept Original: Re-encoded output was slightly larger',
    },
    whyExplanation: {
      ar: 'بعد تجربة المرشحين، نتج ملف أكبر أو بتوفير أقل من الحد المبرّر. التزامًا بمبدأ الصدق والأصل مقدّس، أبقينا نسختك الأصلية دون أي تعديل.',
      en: 'Candidate re-encoding produced a larger payload or negligible gain below threshold. Per our honesty rule, your original file was kept untouched.',
    },
    suggestedAction: {
      ar: 'لا يلزم أي إجراء — الملف بأفضل حجم ممكن حاليًا.',
      en: 'No action needed — asset is already optimal.',
    },
    sourceBatch: 'Furniture-Catalog-Sample',
  },
  {
    id: 'file-5',
    fileName: 'corrupted-supplier-photo.jpg',
    claimedExtension: '.jpg',
    detectedType: 'Unknown',
    dimensions: '—',
    originalSizeLabel: { ar: 'عينة 1.85 MB', en: 'Sample 1.85 MB' },
    optimizedSizeLabel: { ar: '—', en: '—' },
    savedDeltaLabel: { ar: '—', en: '—' },
    qualityMetricLabel: { ar: '—', en: '—' },
    targetFormatLabel: { ar: '—', en: '—' },
    status: 'failed',
    progress: 0,
    category: {
      ar: 'ملف غير صالح / ترويسة مقطوعة',
      en: 'Truncated / Invalid Header',
    },
    decisionTitle: {
      ar: 'تعذّرت قراءة الصورة بأمان',
      en: 'Failed safe header verification',
    },
    whyExplanation: {
      ar: 'توقفت القراءة في طبقة العزل قبل فك البكسلات لأن ترويسة الملف تالفة أو مقطوعة، وبقي الأصل محفوظًا دون انهيار للتطبيق.',
      en: 'Isolated decoder halted before pixel allocation because the file header is truncated. Original remains untouched.',
    },
    suggestedAction: {
      ar: 'تحقق من تنزيل الملف من المورد بشكل كامل ثم أعد إضافته.',
      en: 'Re-download the complete file from your source and retry.',
    },
    sourceBatch: 'Furniture-Catalog-Sample',
  },
];

export const SAMPLE_ZIP_TREE: ZipTreeNode[] = [
  {
    id: 'z-dir-1',
    name: 'living-room',
    path: 'catalog-2026/living-room/',
    nodeType: 'folder',
    sizeLabel: { ar: 'عينة 9.80 MB', en: 'Sample 9.80 MB' },
    selected: true,
    children: [
      {
        id: 'z-1',
        name: 'walnut-armchair-living.jpg',
        path: 'catalog-2026/living-room/walnut-armchair-living.jpg',
        nodeType: 'image',
        detectedFormat: { ar: 'PNG (مموّه كـ .jpg)', en: 'PNG (Disguised .jpg)' },
        sizeLabel: { ar: 'عينة 4.20 MB', en: 'Sample 4.20 MB' },
        selected: true,
      },
      {
        id: 'z-2',
        name: 'alpine-sunrise-hero.jpg',
        path: 'catalog-2026/living-room/alpine-sunrise-hero.jpg',
        nodeType: 'image',
        detectedFormat: { ar: 'JPEG', en: 'JPEG' },
        sizeLabel: { ar: 'عينة 5.60 MB', en: 'Sample 5.60 MB' },
        selected: true,
      },
    ],
  },
  {
    id: 'z-dir-2',
    name: 'studio-ceramics',
    path: 'catalog-2026/studio-ceramics/',
    nodeType: 'folder',
    sizeLabel: { ar: 'عينة 3.14 MB', en: 'Sample 3.14 MB' },
    selected: true,
    children: [
      {
        id: 'z-3',
        name: 'terracotta-vases-studio.png',
        path: 'catalog-2026/studio-ceramics/terracotta-vases-studio.png',
        nodeType: 'image',
        detectedFormat: { ar: 'PNG', en: 'PNG' },
        sizeLabel: { ar: 'عينة 3.10 MB', en: 'Sample 3.10 MB' },
        selected: true,
      },
      {
        id: 'z-4',
        name: 'product-clip-demo.mp4',
        path: 'catalog-2026/studio-ceramics/product-clip-demo.mp4',
        nodeType: 'unsupported',
        sizeLabel: { ar: 'عينة 14.2 MB', en: 'Sample 14.2 MB' },
        selected: false,
        reason: {
          ar: 'تم التخطي في MVP-1: معالجة الفيديو مؤجلة إلى MVP-2 (يُنسخ كما هو عند التغليف).',
          en: 'Skipped in MVP-1: Video optimization is deferred to MVP-2 (copied unchanged if selected).',
        },
      },
    ],
  },
  {
    id: 'z-5',
    name: 'price-list-2026.pdf',
    path: 'catalog-2026/price-list-2026.pdf',
    nodeType: 'unsupported',
    sizeLabel: { ar: 'عينة 620 KB', en: 'Sample 620 KB' },
    selected: false,
    reason: {
      ar: 'مستند غير وسائطي — يُحفظ دون تغيير داخل الهيكل الأصلي.',
      en: 'Non-media document — preserved unchanged inside original folder tree.',
    },
  },
  {
    id: 'z-6',
    name: '..\\..\\system-override.png',
    path: '../../system-override.png',
    nodeType: 'security_blocked',
    sizeLabel: { ar: 'عينة 120 KB', en: 'Sample 120 KB' },
    selected: false,
    reason: {
      ar: 'مرفوض أمنيًا (Zip Slip): مسار نسبي يحاول الخروج من مجلد الإخراج الآمن.',
      en: 'Blocked (Zip Slip): Path traversal entry attempting to write outside safe output directory.',
    },
  },
];

export const SAMPLE_BATCHES: SampleBatchSummary[] = [
  {
    id: 'batch-1',
    name: {
      ar: 'كتالوج الأثاث — عينة المعرض',
      en: 'Furniture Catalog — Store Sample',
    },
    itemCountLabel: { ar: '5 عناصر (عينة)', en: '5 items (Sample)' },
    modeLabel: { ar: 'Smart Auto · جاهز للويب', en: 'Smart Auto · Website Ready' },
    status: 'partial',
    totalOriginalLabel: { ar: 'عينة 14.8 MB', en: 'Sample 14.8 MB' },
    totalResultLabel: { ar: 'عينة 3.58 MB', en: 'Sample 3.58 MB' },
    savedSummaryLabel: { ar: 'توفير توضيحي (عينة)', en: 'Sample Illustrative' },
    timestampLabel: {
      ar: 'نموذج جاهز للمراجعة',
      en: 'Ready for review',
    },
  },
  {
    id: 'batch-2',
    name: {
      ar: 'أرشيف الموردين catalog-raw.zip',
      en: 'Supplier Archive catalog-raw.zip',
    },
    itemCountLabel: { ar: '6 عناصر (عينة)', en: '6 entries (Sample)' },
    modeLabel: { ar: 'إعادة تغليف ZIP · Smart Auto', en: 'ZIP Repackage · Smart Auto' },
    status: 'done',
    totalOriginalLabel: { ar: 'عينة 12.9 MB', en: 'Sample 12.9 MB' },
    totalResultLabel: { ar: 'عينة 3.54 MB', en: 'Sample 3.54 MB' },
    savedSummaryLabel: { ar: 'توفير توضيحي (عينة)', en: 'Sample Illustrative' },
    timestampLabel: {
      ar: 'تم التغليف بالهيكل الأصلي',
      en: 'Structure preserved',
    },
  },
];

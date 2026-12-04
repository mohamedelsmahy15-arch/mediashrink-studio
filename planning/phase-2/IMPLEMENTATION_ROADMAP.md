# MediaShrink Studio — Step-by-Step Implementation Roadmap (MVP-1)

> **توجيه عام للمطور:**  
> صُمّمت هذه الخارطة بمراحل متدرجة تبدأ بـ **تحقق تقني سريع (Spikes)** لتفادي المفاجآت على نظام Windows، ثم بناء العمود الفقري للتطبيق، ثم إغلاق شريحة عمودية واحدة كاملة للصور قبل التوسع للطابور و الـ ZIP والتغليف التجاري.

---

## المرحلة 0: التجارب الاستكشافية الحاسمة (Technical Spikes — قبل كتابة كود الإنتاج)

> **لماذا Spikes أولًا؟**  
> المكتبات الأصلية في Node (`sharp`, `better-sqlite3`) قد تشتغل بسلاسة في وضع التطوير ثم تفشل عند التغليف في Electron على Windows بسبب ABI أو `app.asar`. حل هذه المشكلة في اليوم الأول يوفر أسابيع من التخبط لاحقًا.

| المعرّف | المهمة الاستكشافية | معيار الخروج (Pass Criteria) |
|---|---|---|
| **S-01** *(مكتمل)* | **تهيئة هيكل Electron + Vite + TypeScript:** بناء نافذة Electron تجريبية تحمل واجهة React الحالية مع `contextIsolation: true` و `sandbox: true` وإعدادات CSP مبدئية. | تفتح نافذة Windows المخصصة بالواجهة الحالية في وضع التطوير وفي وضع `dist/` المبني (`base: './'`) دون شاشة بيضاء أو أخطاء Console. |
| **S-02** *(مكتمل ومثبت عملياً)* | **التحقق من `better-sqlite3` داخل Electron على Windows:** تثبيت `better-sqlite3` وتشغيل `@electron/rebuild`، وإنشاء جدول تجريبي في `userData` بوضع WAL. | اجتياز كامل ومثبت عملياً داخل `electron.exe` على Windows مع وضع WAL واستقرار إعادة الفتح (انظر `planning/phase-3/S02_WINDOWS_EXECUTION_REPORT.md`). |
| **S-03** *(مكتمل ومثبت عملياً)* | **التحقق من `sharp` + `utilityProcess` + التراخيص:** تشغيل ضغط صورة `JPEG/PNG` إلى `WebP` و `AVIF` داخل `utilityProcess` مع فحص `THIRD_PARTY_NOTICES` في `@img/sharp-win32-x64`. | اجتياز كامل ومثبت عملياً داخل `utilityProcess` على Windows بنسب توفير تفوق 86%، وتأكيد عزل الانهيار كود 42، وتدقيق رخص LGPL-3.0 (انظر `planning/phase-3/S03_SPIKE_REPORT.md`). |
| **S-04** | **التحقق من البروتوكول المحلي الآمن + السحب والإفلات:** عرض صورتين من القرص في الواجهة عبر `mediashrink-file://` واستخراج مسار ملف مسحوب via `webUtils.getPathForFile`. | ظهور الصورة الحقيقية في `<img />` مع إبقاء `webSecurity: true`، والحصول على مسار Windows الكامل عند إفلات ملف. |
| **S-05** | **التحقق من مكتبة ZIP (`yauzl` + `yazl`/`archiver`):** فحص أرشيف يحوي `+500` صورة دون فكه وإعادة تغليفه مع الحفاظ على المسارات. | مقارنة `yazl` و `archiver` واختيار الأفضل، والتأكد من فتح الناتج في Windows Explorer و 7-Zip بسلاسة. |

---

## المرحلة 1: تنظيف الأساس وتجهيز البنية التحتية (Foundation)

1. **تنظيف الحزم والخطوط:**
   - إزالة `@google/genai` و `express` و `@types/express` غير المستخدمة.
   - تثبيت وتضمين خطوط `IBM Plex Sans Arabic`, `Inter`, `JetBrains Mono` محليًا (`.woff2`) داخل المشروع وإزالة روابط Google CDN من `index.html`.
2. **تأسيس طبقة العقود و `SQLite`:**
   - إنشاء `shared/contracts.ts` (نماذج بيانات حقيقية تعتمد الأرقام بالبايت بدل النصوص المنسقة).
   - إنشاء نظام Migrations وجداول SQLite (`settings`, `batches`, `job_items`) خلف `Repositories`.
   - ربط شاشة `Settings` و `WindowsTitlebar` (أزرار النافذة الحقيقية + حفظ اللغة + اختيار مجلد الإخراج عبر `dialog.showOpenDialog`).

---

## المرحلة 2: الشريحة العمودية الأولى — محرك الصور الكامل (Image Vertical Slice)

*(تفاصيلها الكاملة في `IMAGE_VERTICAL_SLICE_PLAN.md`)*
1. بناء `fileInspector.ts` (فحص الحجم، الصيغة، Magic Bytes، الامتدادات المموهة).
2. بناء `mediaWorker.ts` (`utilityProcess` مع `sharp` وحد `limitInputPixels`).
3. بناء `imageOptimizer.ts` (الأوضاع الأساسية + `Smart Auto` + شرط التوفير الحقيقي للإبقاء على الأصل + سياسة `EXIF/GPS/ICC`).
4. بناء `storageManager.ts` (مجلد Temp + الكتابة الذرية + حماية الأصل).
5. ربط شاشات `Dashboard` و `ImageOptimizer` و `ResultsComparison` و `BeforeAfterViewer` و `DownloadCenter` بالبيانات الحقيقية وإزالة `SAMPLE_FILES` من المسار التشغيلي.
6. اجتياز **بوابة القبول 1** بالكامل.

---

## المرحلة 3: طابور المعالجة المتوازي، الاسترداد، والمزايا المتقدمة للصور

1. بناء `queueManager.ts` (تحكم بالتوازي حسب CPU/RAM، إيقاف مؤقت، استئناف، إلغاء فوري مع تنظيف Temp).
2. ربط كل تغيّر حالة بـ SQLite لتفعيل **استرداد الجلسة المنقطعة** بشكل حقيقي فقط عند وجود مهام لم تكتمل.
3. إضافة الأوضاع الإضافية للصور:
   - `Website Ready` (توليد المقاسات المتعددة + مقتطف `<picture>` الحقيقي المبني على المخرجات الفعلية).
   - `Custom Target KB` (بحث ثنائي ذكي عن الجودة المناسبة أو تنبيه شفاف إذا تعذر الوصول للحجم المطلوب دون تشويه).
4. بناء مولّد التقارير الحقيقي (`CSV` و `HTML` مستقل بدون إنترنت).
5. اجتياز **بوابة القبول 2**.

---

## المرحلة 4: مسار معالجة ZIP الكامل والأمان

*(تفاصيله الكاملة في `ZIP_IMPLEMENTATION_PLAN.md`)*
1. بناء `zipInspector.ts` (قراءة الفهرس المركزي عبر `yauzl` + كشف `Zip Slip` و `Symlinks` والتشفير وحدود الحجم).
2. بناء `zipProcessor.ts` (البث الآمن مع عداد بايتات حي ضد `Zip Bomb` + ربطه بـ `queueManager`).
3. بناء إعادة التغليف (`Repackage ZIP` بالهيكل الأصلي والملفات غير الوسائطية) ووضع الاستخراج.
4. ربط شاشة `ZipProcessorScreen` بالمحرك الحقيقي وإزالة `SAMPLE_ZIP_TREE`.
5. اجتياز **بوابة القبول 3**.

---

## المرحلة 5: جاهزية المنتج التجاري والتغليف لـ Windows (Commercial Release Prep)

1. إكمال حزمة اختبارات `Vitest` و `Playwright Electron E2E` على مجموعة ملفات الاختبار (`fixtures/`).
2. إعداد `electron-builder` لإنتاج مثبت Windows (`NSIS .exe`) مع:
   - أيقونة التطبيق المخصصة المعتمدة.
   - قواعد `asarUnpack` المؤكدة للمكتبات الأصلية.
   - شاشة "عن التطبيق والتراخيص" (`THIRD_PARTY_NOTICES`).
3. الاختبار على جهاز Windows نظيف (بدون Node/أدوات تطوير).
4. **قرارات تجارية خارج نطاق الكود تُحسم مع مالك المشروع:**
   - **شهادة التوقيع الرقمي لـ Windows (Code Signing Certificate):** بدونها سيعرض نظام `Windows SmartScreen` تحذير "ناشر غير معروف" للمستخدمين التجاريين.
   - **آلية التحديث التلقائي (`electron-updater`) وتفعيل مفاتيح Pro:** يقرران قبل الإطلاق التجاري العام؛ ولا يبدآن الآن حتى لا يعطّلا نضوج النواة المحلية.
   - **مرحلة MVP-2 (لاحقًا):** إضافة محرك `FFmpeg` لضغط الفيديو عبر نفس طبقة `utilityProcess` و `QueueManager`.

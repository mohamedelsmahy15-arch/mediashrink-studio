# MediaShrink Studio — Prototype Reality Map

> **الهدف:** فصل الانطباع البصري عن الحقيقة البرمجية عبر فحص كل شاشة ودالة في `prototype/` سطرًا بسطر.  
> **مقياس التصنيف المعتمد:**
> - **Fully Implemented:** منفّذة فعليًا على النظام/البيانات الحقيقية ومجربة.
> - **Partially Implemented:** جزء حقيقي من السلوك موجود لكنه ناقص أو غير موصول بالنظام.
> - **Simulated:** تفاعل مؤقت/حسابي داخل الذاكرة يعطي انطباعًا بالتشغيل دون تنفيذ حقيقي.
> - **UI Only:** عناصر واجهة وأزرار وتنبيهات Toast أو تبديل نصوص فقط دون منطق حقيقي.
> - **Not Implemented:** غير موجودة في الكود نهائيًا.
> - **Not Verified:** غير مختبرة أو لم يُتحقق من أدائها على ملفات حقيقية.

---

## 1. مصفوفة واقع الوظائف (Feature Reality Matrix)

| الوظيفة | الحالة الفعلية | الدليل المباشر من الكود المصدري | ما ينقص لتصبح حقيقية في Windows Desktop |
|---|---|---|---|
| **File Selection (اختيار الملفات/المجلدات)** | **UI Only** | أزرار `Pick Images` / `Pick Folder` / `Add Images` في `DashboardScreen.tsx` و `ImageOptimizerScreen.tsx` تستدعي `onDropSampleImages` أو `onLoadSamples` التي تعيد `SAMPLE_FILES`. لا يوجد `<input type="file">` ولا `dialog.showOpenDialog`. | ربط زر الاختيار بـ `IPC` يستدعي `dialog.showOpenDialog` في Electron Main Process مع فلاتر الامتدادات ودعم المجلدات المتكررة. |
| **Drag & Drop (السحب والإفلات)** | **UI Only** | منطقة الإسقاط في `DashboardScreen.tsx` (السطور 78-82) تنفّذ `e.preventDefault()` ثم تستدعي `onDropSampleImages()` مباشرة **دون قراءة `e.dataTransfer.files`** مطلقًا. | قراءة المسارات الفعلية عبر Electron `webUtils.getPathForFile(file)` في Preload وإرسالها عبر IPC للفحص الآمن (لأن المتصفح العادي لا يكشف المسار الكامل لأسباب أمنية). |
| **File Type Detection (كشف نوع الملف الحقيقي)** | **UI Only** | الحقل `detectedType` و `extensionMismatch` (مثل إظهار `walnut-armchair-living.jpg` كـ PNG مقنّع) مخزّن كنص ثابت في `prototype/data/sampleData.ts` (السطور 9-12). لا يوجد أي فحص Bytes. | قراءة أول Bytes في Main Process (Magic Bytes / `file-type` أو ترويسة `sharp().metadata()`) لمطابقة الامتداد مع البصمة الحقيقية للملف. |
| **Image Analysis (تحليل الصورة والأبعاد والبيانات)** | **UI Only** | الأبعاد `2400 × 1800 px`، التصنيف، التوصيات، وحالة التلف (`corrupted-supplier-photo.jpg`) كلها نصوص ثابتة في `sampleData.ts`. | فحص الصورة في عامل معزول عبر `sharp(filePath).metadata()` لقراءة العرض، الارتفاع، القنوات (`hasAlpha`)، ملف `ICC`، وجود `EXIF/GPS`، واكتشاف الترويسات التالفة أو الضخمة (Decompression Bomb). |
| **Image Compression (ضغط الصور والتحويل الفعلي)** | **Not Implemented** | لا توجد أي مكتبة معالجة (`sharp` أو غيرها). اختيار `Smart Auto` أو `WebP` أو `Custom Target` يحدّث `useState` فقط، بل إن حقل `customTarget` و `resizeOption` في `ImageOptimizerScreen.tsx` (السطور 58-59) لا يُمرَّران أصلًا عند الضغط على "بدء التحسين". | تنفيذ محرك ضغط حقيقي في Main/Utility Process مع استراتيجية مرشحين، وحساب SSIM أو حد جودة مضمون، ومقارنة الحجم الفعلي لإبقاء الأصل إذا لم يتحقق وفر حقيقي. |
| **Before/After Comparison (المقارنة البصرية والمقاييس)** | **Partially Implemented (UI/Geometry) / Simulated (Image & Metrics)** | `BeforeAfterViewer.tsx` يحتوي شريط سحب حقيقي في الواجهة (Split Slider + Side-by-Side + Hold-to-Toggle + Zoom)؛ **لكن** كلا الطبقتين "قبل" و"بعد" تعرضان **نفس رابط الصورة الأصلية (`file.thumbnail`)** تمامًا (السطور 256 و 269)! ومقياس `SSIM 0.986` ونسب التوفير نصوص ثابتة. | تمرير مسارين أو صورتين مختلفتين فعليًا (الأصلية مقابل المخرجة عبر بروتوكول آمن أو temp file) مع قراءة الأوزان الحقيقية ومقياس SSIM المحسوب فعليًا. |
| **ZIP Extraction (قراءة واستخراج أرشيف ZIP)** | **UI Only** | `ZipProcessorScreen.tsx` يعرض شجرة ثابتة `SAMPLE_ZIP_TREE` باسم ثابت `catalog-2026-raw-shoot.zip` (السطر 203). زر `Pick ZIP` يعيد تحميل العيّنة، ومربعات الاختيار تعدّل فقط مصفوفة React ولا تُستخدم عند التشغيل. | فحص الأرشيف بـ `yauzl` (قراءة Central Directory دون استخراج كامل) ثم استخراج العناصر المختارة فقط بشكل متدفق إلى مجلد عمل مؤقت معزول. |
| **ZIP Security (الحماية من Zip Slip و Zip Bomb والتشفير)** | **UI Only** | يوجد عنصر تمثيلي `..\..\system-override.png` في `sampleData.ts` (السطر 244) وزر `Test Encrypted` يبدّل `useState` محليًا (`encryptedDemo`). لا يوجد أي فحص مسارات أو نسب ضغط أو أعلام تشفير فعلي. | كتابة طبقة تحقق صارمة تفحص: `entry.fileName` (رفض `..` والمسارات المطلقة)، روابط `symlink`، التشفير (`generalPurposeBitFlag & 0x1`)، سقف الحجم المفكوك ونسبة التضخم، وعمق الأرشيف المتداخل. |
| **ZIP Repackaging (إعادة التغليف مع حفظ الهيكل)** | **Not Implemented** | زر `Start ZIP` في `ZipProcessorScreen.tsx` يستدعي `runQueueSimulation(SAMPLE_FILES)` فقط؛ ولا ينشئ أي ملف `.zip` ولا ينسخ الملفات غير الوسائطية. | بناء حزمة ZIP جديدة باستخدام `archiver` أو `yazl` بالاعتماد على هيكل المسارات النسبي المُطهر (Sanitized relative paths) مع خيار تضمين الملفات غير الوسائطية كما هي. |
| **Download / Save (الحفظ والتصدير وفتح المجلد)** | **UI Only** | أزرار `Download Single` و `Download All` و `Export ZIP` و `Export CSV/HTML` و `Open Explorer` في `DownloadCenterScreen.tsx` و `ResultsComparisonScreen.tsx` تعرض رسائل Toast فقط. زر تغيير المجلد يدور بين 3 مسارات نصية ثابتة (السطور 50-60). *(الاستثناء الوحيد هو زر نسخ مقتطف HTML الذي يستدعي `navigator.clipboard.writeText` الحقيقي).* | كتابة ذرية (Atomic Write: كتابة لملف `.tmp` ثم `rename`) لمجلد يختاره المستخدم عبر نظام التشغيل، وعدم المساس بالملف الأصلي أبدًا، واستخدام `shell.openPath` لفتح مستكشف Windows، وتوليد تقارير CSV/HTML حقيقية. |
| **Processing Queue (طابور المعالجة المتوازي)** | **Simulated** | `runQueueSimulation` في `PrototypeApp.tsx` (السطور 105-148) يشغّل `window.setInterval` كل `420ms` لزيادة `progress` بمقدار `+22` ثم مطابقة الحالة النهائية مع `SAMPLE_FILES`. | بناء Queue Manager حقيقي في Main/Utility Process يضبط التوازي (Worker pool حسب أنوية CPU والذاكرة)، ويدير الأولويات وحالات `pending/analyzing/processing/done/skipped/failed`. |
| **Cancel / Pause / Crash Recovery (الإيقاف المؤقت والإلغاء والاسترداد)** | **Simulated / UI Only** | الإيقاف المؤقت يوقف مؤقت `setInterval`؛ الإلغاء يفرغ المصفوفة في الذاكرة؛ وبانر "استرداد الجلسة" (`hasRecoveryBanner`) مضبوط على `true` افتراضيًا عند كل فتح للواجهة! | دعم `AbortController` لإلغاء المهام الجارية وتنظيف ملفاتها المؤقتة، وتخزين نقاط التقدم في SQLite لتفعيل استرداد حقيقي فقط عند وجود جلسة مقطوعة (`interrupted`). |
| **SQLite (قاعدة البيانات المحلية)** | **Not Implemented** | لا توجد قاعدة بيانات أو SQL أو مكتبة `better-sqlite3` في المشروع. | إنشاء طبقة SQLite محلية في `userData` مع Migrations وجداول `settings`, `batches`, `jobs`, `job_items`, `results` مع وضع WAL. |
| **Local Persistence (حفظ الإعدادات والنتائج بين الجلسات)** | **Not Implemented** | كل الحالات (اللغة، مجلد الإخراج، اللاحقة، حدود الأمان، المهام) تضيع بمجرد إعادة تحميل الصفحة (`F5`). | قراءة الإعدادات والدفعات عند إقلاع Electron من SQLite عبر IPC وعرضها في الواجهة. |
| **Windows Native Shell (إطار النافذة والتكامل مع النظام)** | **UI Only** | أزرار التصغير والإغلاق في `WindowsTitlebar.tsx` تطلق Toast فقط، وزر التكبير يبدّل فئة CSS. لا توجد قائمة سياق، ولا شريط مهام Windows، ولا Auto-updater. | ربط أزرار النافذة المخصصة بـ `BrowserWindow.minimize()` و `maximize()/unmaximize()` و `close()` عبر IPC آمن. |

---

## 2. تفاصيل دقيقة قد تغيب في العرض البصري

1. **التحقق من التضليل البصري المحتمل:** النموذج الحالي التزم بوضوح بوضع عبارة `Sample` على الأرقام وإظهار شريط تنبيه علوي يوضح أنه نموذج مرئي؛ هذا أمر إيجابي مهنيًا، لكنه يعني عمليًا أن **المشروع لم ينتج بايتًا واحدًا مضغوطًا حتى الآن**.
2. **فجوة في دقة الترجمة والتصميم أمام الإدخال الحقيقي:** بعض المكونات تفترض أن بيانات `SampleFileItem` جاهزة (مثل `originalSizeLabel` كنص منسق مسبقًا). في التطبيق الفعلي يجب أن تتبادل الطبقة الخلفية والواجهة **أرقامًا خامًا بالبايت (`bytes: number`)**، وتتولى الواجهة تنسيقها (`KB`/`MB`) وحساب النسب بدقة رياضية.
3. **الاختبار غير المتحقق منه (`Not Verified`):** لم تُختبر بعد أي صورة حقيقية أو ملف PNG بألفا أو صورة CMYK أو صورة WebP متحركة أو أرشيف ZIP بحجم كبير على بيئة Node/Electron في هذا المشروع.

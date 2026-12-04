# وثيقة تسليم المشروع للمطور / وكيل الذكاء الاصطناعي (Codex Handover Document)
**اسم المشروع:** MediaShrink Studio  
**الإصدار الحالي:** v1.0.0 (Production-Ready Installer Generated)  
**تاريخ التسليم:** 24 نوفمبر 2026  
**نظام التشغيل المستهدف:** Windows 11 x64  
**حالة الاختبارات الآلية:** اجتياز 259 من 259 اختباراً بنسبة نجاح 100% (22 ملف اختبار)

---

## 1. نظرة عامة على المشروع (Project Overview)
**MediaShrink Studio** هو تطبيق سطح مكتب احترافي لنظام ويندوز مبني باستخدام:
- **Electron v45.3.3** (محرك سطح المكتب).
- **React v19.0.1 + Vite v8.3.8 + Tailwind CSS v4** (واجهة المستخدم ثنائية اللغة AR/EN).
- **TypeScript v7** مع فحص نمطي صارم (Strict Type-Checking).
- **Sharp v0.35.5 + libvips v8.18.7** (محرك C++ لمعالجة وتحسين الصور فائق السرعة).
- **Better-SQLite3 v13.2.0** (قاعدة بيانات محلية تعمل بنمط WAL لحفظ الإعدادات وسجل الدفعات).
- **Yauzl & Yazl v3.x** (محرك معالجة وفك وضغط ملفات الـ ZIP المعزول).
- **FFmpeg v9.0.1** (محرك معالجة وضغط الفيديو عبر مسار معزول وتسريع كارت الشاشة GPU).

---

## 2. ما تم إنجازه بنجاح ويعمل بنسبة 100% (Completed Features)

### أ. محرك تحسين الصور (Image Optimization Engine)
- **المسار:** `electron/services/imageOptimizer.ts`
- **الصيغ المدعومة:** `JPEG`, `PNG`, `WebP`, `AVIF`, `TIFF`, `GIF`, `SVG`.
- **مبدأ الأمانة الرياضية (Mathematical Honesty):** إذا كان الناتج لا يوفر بايتات إضافية، يتم تخطي الملف (`skipped`) والاحتفاظ بالأصل فوراً دون تخريب جودته.
- **مبدأ العمليات غير الإتلافية (Non-Destructive):** المعالجة تتم داخل ملفات مؤقتة، ثم تنقل ذرياً (`Atomic Rename`) إلى مجلد الإخراج مع إضافة لاحقة `_optimized` أو ترقيم تلقائي في حال تشابه الأسماء.

### ب. محرك معالجة الفيديو المعزول (Video Optimization Pipeline)
- **المسار:** `electron/services/videoOptimizer.ts`
- **الصيغ المدعومة:** `MP4`, `WebM`, `MOV`, `MKV`, `AVI`.
- **تسريع العتاد:** يكتشف تلقائياً توفر NVIDIA NVENC و AMD AMF ويستخدمها لضغط الفيديو دون إجهاد المعالج.
- **التحكم بمعدل الجودة (CRF):** حساب تلقائي لقيم الـ CRF بناءً على النمط المختار (`smart_auto`, `balanced`, `smallest_size`, `best_quality`).

### ج. إسقاط المجلدات التفرعي (Recursive Folder Drop)
- **المسار:** `electron/services/directoryTraverser.ts`
- دعم إسقاط مجلد رئيسي يحتوي على مجلدات متفرعة وعميقة (حتى عمق 15 مستوى و2000 ملف).
- الحفاظ التام على المسار النسبي (`relativePath`)، بحيث يُنشئ البرنامج نفس هيكل المجلدات الأصلي داخل مجلد الإخراج عند التصدير.

### د. المعاينات الذكية للصور فائقة الدقة (Low-Memory Proxy Previews)
- **المسار:** `electron/services/proxyService.ts`
- للصور الكبيرة جداً (صور 8K، أو أحجام 50MB+): يتم توليد صورة مصغرة (Proxy Preview) خفيفة الوزن (~100KB) في مجلد الكاش المؤقت وتُستخدم داخل عارض المقارنة [BeforeAfterViewer.tsx](file:///e:/Mediashrink%20Studio/prototype/components/BeforeAfterViewer.tsx) لمنع امتلاء رامات المتصفح.

### هـ. تخصيص إعدادات مستقلة لكل ملف في الدفعة (Per-Image Custom Settings)
- **المسار:** `prototype/screens/ProcessingQueueScreen.tsx`
- إمكانية الضغط على زر التخصيص بجانب أي ملف في الطابور لتحديد صيغة مستقلة، جودة مخصصة (20%-100%)، وأبعاد محددة (Max Width / Height) قبل بدء المعالجة.

### و. حزمة التثبيت المستقلة (Production NSIS Setup Installer)
- **المسار:** `release/MediaShrink-Setup-1.0.0.exe` (بحجم 157 ميجابايت).
- تم إعداده عبر `electron-builder.yml` وتفريغ الحزم الأصلية (`better-sqlite3`, `sharp`, `libvips`) خارج `app.asar` ليعمل مستقلاً على أي جهاز ويندوز دون الحاجة إلى Node.js.

---

## 3. معايير الأمان والهندسة الصارمة التي يجب عدم كسرها (Strict Invariants)
أي تعديل يجريه Codex يجب أن يحافظ على القواعد الصارمة التالية:
1. **أمان الـ Electron:**
   - `contextIsolation: true`
   - `sandbox: true`
   - `nodeIntegration: false`
   - عدم تمرير `ipcRenderer` أو مكتبات Node للواجهة، والاعتماد حصرياً على جسر `window.mediashrinkAPI`.
   - سياسة أمان المحتوى (Strict CSP): استخدام خطوط محلية فقط، ومنع أي كود مضمن أو اتصالات بسيرفرات خارجية.
2. **عقود القنوات (IPC Whitelist):**
   - جميع القنوات مسموحة ومسجلة في `shared/contracts.ts` (العدد الحالي: 21 قناة). أي قناة جديدة يجب إضافتها للـ `ALLOWED_INVOKE_CHANNELS` وتحديث اختبارات `s01.test.ts` و `s06-main-preload.test.ts`.
3. **قاعدة حزم الـ Native Modules:**
   - الحزمتان `better-sqlite3` و `sharp` تستخدمان Prebuilds جاهزة للـ Windows x64.
   - في `electron-builder.yml` مضبوط `npmRebuild: false` لتفادي محاولة `node-gyp` إعادة بنائها دون بايثون.

---

## 4. خطة المهام المتبقية لـ Codex للوصول إلى هدف "الكمال والاحترافية 10/10" (Codex Action Items)

الهدف المطلوب من Codex هو تحسين معالجة "أي صور وأي فيديوهات بأعلى جودة وأقل حجم":

### المهمة 1: دعم صيغ الكاميرات الاحترافية (RAW Camera Formats)
- **المطلوب:** دعم قراءة ومعالجة صيغ مثل (`.cr2`, `.nef`, `.arw`, `.dng`).
- **كيفية التنفيذ المقترحة:** 
  - محرك Sharp يدعم قراءة صيغ TIFF وبعض الـ DNG المضمنة.
  - لدعم باقي صيغ RAW، يمكن استدعاء أداة مساعدة سريعة وخفيفة مثل `dcraw` أو فحص تحويل الـ RAW إلى TIFF غير مضغوط في الخلفية ثم ضغطه عبر Sharp إلى WebP/AVIF.

### المهمة 2: خيارات ترميز الفيديو المتقدمة (Advanced Video Codecs & Targets)
- **المطلوب:** إتاحة تحكم أكبر بالفيديو في `electron/services/videoOptimizer.ts`:
  1. دعم ترميز **H.265 (HEVC)** وترميز **AV1** للضغط فائق الكفاءة (يوفر 40% مساحة إضافية مقارنة بـ H.264 بنفس الجودة).
  2. ميزة **"الضغط لهدف محدد (Target Size Compression)"**: إمكانية إدخال حجم مستهدف (مثلاً: "اجعل الفيديو أقل من 25MB لرفعه على Discord أو إرساله بالإيميل") وحساب الـ Bitrate بنظام الـ 2-Pass Encoding تلقائياً.
  3. خفض معدل صوت الفيديو بذكاء (Opus / AAC Bitrate) دون التأثير على وضوح الصوت.

### المهمة 3: تحسين وتوسيع شاشة السجل التاريخي (History & Batch Analytics)
- **المطلوب:** توسيع `prototype/screens/DashboardScreen.tsx` لإتاحة:
  - البحث بالاسم في الدفعات السابقة المخزنة بـ SQLite.
  - إمكانية إعادة فتح مجلد مخرجات أي دفعة سابقة بنقرة زر.

### المهمة 4: تجهيز التوقيع الرقمي والتحديث التلقائي (Code Signing & Auto-Updater)
- **المطلوب:** 
  - في `electron-builder.yml`: تجهيز بلوك `certificateFile` و `certificatePassword` لربط شهادة التوقيع الرقمي عند توفرها.
  - إعداد `electron-updater` للتحقق من وجود إصدارات جديدة من التطبيق تلقائياً عبر GitHub Releases.

---

## 5. خريطة الملفات الرئيسية (Key File Map)

| الملف / المجلد | الدور والمسؤولية |
| :--- | :--- |
| `electron/main.ts` | دورة حياة تطبيق Electron، تأمين الجلسات، وقفل المثيل الأحادي (Single-Instance Lock). |
| `electron/preload.ts` | جسر الأمان المعزول للواجهة (`contextBridge.exposeInMainWorld`). |
| `shared/contracts.ts` | المصدر الوحيد للحقيقة (Single Source of Truth) لأنواع البيانات وقنوات الـ IPC. |
| `electron/services/imageOptimizer.ts` | محرك ضغط الصور عبر Sharp، الأمانة الرياضية، وفحص البايتات. |
| `electron/services/videoOptimizer.ts` | محرك ضغط الفيديو المعزول عبر FFmpeg مع تسريع الـ GPU. |
| `electron/services/directoryTraverser.ts` | خدمة الاستكشاف الشجري التكراري للمجلدات وحفظ المسارات النسبية. |
| `electron/services/proxyService.ts` | خدمة توليد صور المعاينة الخفيفة للصور الضخمة بدقة 8K+. |
| `electron/services/storageManager.ts` | الحفظ الذري للملفات (`Atomic Save`) ومنع تصادم الأسماء. |
| `src/services/optimizationService.ts` | منسق العمليات في الواجهة وربط معالجة الصور والفيديو بالـ UI. |
| `prototype/screens/ProcessingQueueScreen.tsx` | شاشة الطابور مع ميزة التخصيص الفردي لكل ملف. |
| `prototype/components/BeforeAfterViewer.tsx` | عارض المقارنة عالي الدقة وسريع الاستجابة. |
| `electron-builder.yml` | إعدادات بناء حزمة NSIS الرسمية للويندوز. |

---

## 6. أوامر التشغيل والبناء والاختبار (Essential Developer Commands)

```bash
# 1. تشغيل التطبيق في وضع التطوير (Dev Mode)
npm run dev           # تشغيل خادم Vite (في الطرفية الأولى)
npm run dev:electron  # تشغيل محرك Electron متصلاً بالخادم المحلي

# 2. تشغيل التطبيق محلياً مباشرة من الملفات المجمعة
npm start

# 3. فحص الأخطاء النمطية والتحقق من الأنواع (Linting & TypeScript)
npm run lint

# 4. تشغيل كامل جناح الاختبارات الآلية (259 اختباراً)
npx tsx --test tests/**/*.test.ts

# 5. تشغيل اختبارات التحسينات الجديدة فقط
npx tsx --test tests/s08-new-capabilities.test.ts

# 6. تجميع الواجهة ومحرك Electron (Production Build)
npm run build

# 7. بناء ملف التثبيت النهائي (NSIS Setup Executable)
npx electron-builder --win --x64
```

---
*تم إعداد هذا الملف بعناية فائقة لتوفير سياق برمجي كامل ودقيق يمكن لأي مطور أو نموذج ذكاء اصطناعي (Codex) الانطلاق منه فوراً دون أي لبس.*

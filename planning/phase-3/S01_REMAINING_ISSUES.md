# MediaShrink Studio — Phase 3 / S-01 Remaining Issues & Reconciled UX Plan

> تم تحديث هذه الوثيقة لمطابقة خريطة التنفيذ المعتمدة في `IMPLEMENTATION_ROADMAP.md` و`VISUAL_IMPROVEMENT_BACKLOG.md` و`DESIGN_PRESERVATION_GUIDE.md` و`EXECUTIVE_RECOMMENDATION.md`، مع التفريق الدقيق بين حالات التحقق والاعتماديات.

---

## 1. القيود البيئية والمشاكل الفنية المفتوحة بعد S-01

| المعرّف | الوصف والملف/السطر | التصنيف | ما المطلوب لإغلاقه |
|---|---|---|---|
| **ENV-01** | تعذّر إقلاع ثنائي `electron` في حاوية Linux لغياب `libgtk-3.so.0` (`exit 127`) | **Blocked by Environment** | تشغيل `npm run build && npx electron . --smoke-test` و`npm run dev:electron` و`npx electron .` على بيئة Windows Desktop (أو Linux مكتمل الاعتماديات الرسومية). |
| **WIN-DRAG-01** | شريط العنوان في `prototype/components/WindowsTitlebar.tsx:31` لا يحتوي `-webkit-app-region: drag` رغم تفعيل `frame: false` في `electron/main.ts:92` | **Requires Scope Decision** | يُحسم ضمن حزمة إصلاحات UI/Desktop (مع `UX-11`) بإضافة منطقة سحب `-webkit-app-region: drag` على `<header>` و`no-drag` على الأزرار في المرحلة الموالية. |
| **CSP-FONTS-01** | السماح المؤقت لنطاقي `https://fonts.googleapis.com` و`https://fonts.gstatic.com` في `electron/ipc/security.ts:88-100` و`index.html:12-17` | **Deferred by Approved Dependency** | يُغلق فور تضمين الخطوط الثلاثة محليًا بصيغة `.woff2` (`UX-05` في المرحلة 1: Foundation) ثم حذف النطاقين من CSP. |
| **BUNDLE-01** | تحذير Vite بوجود حزمة JS بحجم `613.61 kB` (> `500 kB`) أثناء `npm run build` | **Not Blocking** | تحذير تنظيمي فقط؛ يُعالج بتقسيم الشاشات (`React.lazy`) لاحقًا. |

---

## 2. التصحيح الرسمي لترتيب بنود UX (`UX-01 .. UX-07` و`UX-19`)

وفقًا للوثائق المعتمدة (`VISUAL_IMPROVEMENT_BACKLOG.md:7`, `EXECUTIVE_RECOMMENDATION.md:4,35-40`, `IMPLEMENTATION_ROADMAP.md:23-32`):
- **القاعدة الحاكمة المعتمدة:** `UX-01 .. UX-07` هي **إصلاحات إلزامية (Category A)** مصنفة *"قبل أو مع S-01 / MVP-1"* و*"بالتوازي مع المرحلة 1 (قبل إطلاق واجهة الشريحة العمودية الأولى للصور للمراجعة)"*؛ ولا يجوز ترحيلها تلقائيًا إلى `S-03` أو `المرحلة 2`.
- **سبب عدم تعديلها داخل S-01:** تجميد الواجهة والالتزام بصرامة نطاق **S-01 (Secure Electron Foundation فقط)** منعًا من تعديل مكونات `prototype/` قبل اعتماد المراجعة.

| البند | موقع الكود الحالي | التصنيف الدقيق بعد S-01 | التفصيل وخطة التنفيذ المقترحة |
|---|---|---|---|
| **UX-01** | `ImageOptimizerScreen`, `ZipProcessorScreen`, `ResultsComparisonScreen`, `DownloadCenterScreen` (`dir="ltr" text-start` لأسماء الملفات) | **Requires Scope Decision** (جاهز للتنفيذ الفوري قبل/مع المرحلة 1) | غير محجوب تقنيًا؛ يحتاج فقط موافقة بدء حزمة **UX-Hardening (قبل/مع المرحلة 1)** لتصحيح محاذاة أسماء الملفات في RTL دون تغيير الهوية. |
| **UX-02** | `PrototypeApp.tsx`, `Sidebar.tsx`, `ImageOptimizerScreen.tsx` (عدم طي الشريط تحت `1140px` وانضغاط الجدول عند `1024–1366px`) | **Requires Scope Decision** (جاهز للتنفيذ الفوري قبل/مع المرحلة 1) | غير محجوب تقنيًا؛ يحتاج موافقة فتح تعديلات CSS/ResizeObserver في الشاشات الثلاث كخطوة إصلاح موجهة قبل الشريحة الأولى. |
| **UX-03** | `prototype/data/sampleData.ts:113` (`savedDeltaLabel: '0% (أُبقي الأصل)'`) | **Requires Scope Decision** (جاهز للتنفيذ الفوري قبل/مع المرحلة 1) | نص عربي منفرد يظهر في الواجهة الإنجليزية؛ يُحوّل إلى `{ ar, en }` أو يُستبدل بالقيم الفعلية بالبايت في المرحلة 1/2. |
| **UX-04** | `prototype/PrototypeApp.tsx:257-264` (`min-h-screen` وهوامش `sm:p-3 lg:p-5` تقطع بطاقة `Pro` عند `768px`) | **Requires Scope Decision** (جاهز للتنفيذ الفوري قبل/مع المرحلة 1) | التحول إلى حاوية سطح المكتب `h-screen overflow-hidden` في وضع التكبير؛ غير محجوب على S-02. |
| **UX-05** | `index.html:12-17` و`electron/ipc/security.ts:88-100` (جلب الخطوط من Google Fonts CDN) | **Deferred by Approved Dependency** *(المرحلة 1 — Foundation)* | مُجدول صراحةً في `IMPLEMENTATION_ROADMAP.md:27` (تضمين `.woff2` محليًا بترخيص واضح، إزالة روابط CDN، ثم قفل CSP على `'self'` تمامًا). |
| **UX-06** | `prototype/screens/ImageOptimizerScreen.tsx` (ظهور `أُبقي الأصل` قبل التشغيل وعدم استبعاد التالف من العداد) | **Requires Scope Decision** (قبل مراجعة واجهة الشريحة العمودية الأولى) | تصحيح منطق حالات التحضير (`analyzing / ready / mismatch_warning / failed`)؛ غير محجوب على `S-03` وينبغي إنجازه ضمن حزمة الإصلاحات السبعة قبل إطلاق الشريحة الأولى للمراجعة. |
| **UX-07 (الجزء أ — العرض الافتراضي)** | `prototype/PrototypeApp.tsx:56` (`useState(true)` لـ `hasRecoveryBanner`) | **Requires Scope Decision** (غير محجوب بـ SQLite) | ضبط الافتراضي إلى `false` (مع إبقاء زر أو حالة معاينة اختيارية فقط إذا لزم) حتى لا يظهر تحذير تعطل كاذب عند كل فتح جديد؛ لا يعتمد على SQLite. |
| **UX-07 (الجزء ب — الاسترداد الفعلي)** | `ProcessingQueueScreen.tsx` + طبقة قاعدة البيانات المستقبلية | **Deferred by Approved Dependency** *(محجوب على `S-02` + المرحلة 1/3)* | كشف الجلسة المنقطعة واستردادها فعليًا من القرص يعتمد على `better-sqlite3` (`S-02`) وتخزين حالة الدفعات (`المرحلة 1 و3`). |
| **UX-19** | `electron/main.ts:16-17, 88-89` (`minWidth: 1080`, `minHeight: 680`) | **Verified (Config Level) / Not Verified (GUI Runtime)** | المرجع `UX-19` صحيح ومطابق لـ `VISUAL_IMPROVEMENT_BACKLOG.md:43` و`EXECUTIVE_RECOMMENDATION.md:37` (وليس خطأ ترقيم). الإعداد مُطبّق في `BrowserWindow` لكن اختباره التفاعلي ينتظر التشغيل على Windows. |

---

## 3. التوصية التنفيذية لما بعد اعتماد S-01

1. **قبل أي تعديل على الشاشات أو البدء في S-02:** التحقق من تشغيل `S-01` على Windows Desktop (`npm run build && npx electron . --smoke-test`).
2. **بعد ذلك وفق اعتمادك:**
   - إما إغلاق Spikes المتبقية (`S-02` ← `S-05`) ثم تنفيذ **`UX-01..UX-07(أ)` + `UX-05` + `WIN-DRAG-01`** بالكامل في **المرحلة 1 (Foundation)** قبل بناء الشريحة العمودية الأولى للصور؛
   - أو تنفيذ حزمة **`UX-01..UX-04, UX-06, UX-07(أ)`** فور اعتماد S-01 مباشرة إذا أردت تنظيف الواجهة قبل بدء Spikes، مع إبقاء `UX-05` و`UX-07(ب)` وفق اعتماداتهما في المرحلة 1 و`S-02`.

# MediaShrink Studio — Technical Architecture Recommendation (Windows-First, Local-First)

> **المبادئ الحاكمة للمعمارية:**  
> 1. **Windows First & Local-First:** يعمل التطبيق بالكامل على جهاز المستخدم دون رفع ملفات أو اعتماد على خوادم خارجية.  
> 2. **الأصل مقدّس (Originals Sacred):** لا يُكتب فوق الملف الأصلي أبدًا ما لم يطلب المستخدم ذلك صراحةً وبخطوة تأكيدية منفصلة في نسخة متقدمة؛ في MVP-1 يكون الحفظ دائمًا إلى مسار إخراج جديد أو بنسخة مسماة بلاحقة آمنة.  
> 3. **SQLite بدلًا من Realm:** استخدام `SQLite` المحلي خلف طبقة `Repository` معزولة.  
> 4. **نطاق MVP-1 واضح:** الصور (`JPEG`, `PNG`, `WebP`, `AVIF`) + أرشيفات `ZIP`. معالجة الفيديو (`FFmpeg`) **مؤجلة كليًا إلى MVP-2**.

---

## 1. نظرة عامة على البنية متعددة العمليات في Electron

في تطبيقات Electron الاحترافية على Windows، لا نضع منطق معالجة الملفات أو قاعدة البيانات داخل نافذة المتصفح (`Renderer`)؛ لأن أي عملية ثقيلة ستجمّد الواجهة، كما أن فتح صلاحيات Node.js للواجهة يشكل ثغرة أمنية خطيرة.

تُقسم المعمارية إلى **4 طبقات معزولة**:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. RENDERER PROCESS (React 19 + TypeScript + Tailwind + Vite)           │
│    • عرض الواجهة فقط (من prototype/ بعد تنظيفه من بيانات Sample)       │
│    • بدون صلاحيات Node.js أو fs أو SQLite مباشرة (nodeIntegration: false)│
└───────────────────────────────▲─────────────────────────────────────────┘
                                │ window.mediashrinkAPI (Typed Methods)
┌───────────────────────────────┴─────────────────────────────────────────┐
│ 2. PRELOAD SCRIPT (contextIsolation: true + contextBridge)              │
│    • البوابة الأمنية الوحيدة المسموح لها بتمرير رسائل IPC موثوقة        │
│    • استخراج مسارات السحب والإفلات الآمنة (webUtils.getPathForFile)      │
└───────────────────────────────▲─────────────────────────────────────────┘
                                │ ipcMain.handle / webContents.send
┌───────────────────────────────┴─────────────────────────────────────────┐
│ 3. ELECTRON MAIN PROCESS (Coordinator, Security, Window, Dialog, SQLite)│
│    • إدارة النوافذ، حوارات Windows الأصلية، فتح Explorer                │
│    • التحقق الأمني من كل مسار قادم من الواجهة (Path Validation)        │
│    • إدارة الطابور (Job Queue) وحفظ الحالة في SQLite (better-sqlite3)  │
└───────────────────────────────▲─────────────────────────────────────────┘
                                │ Electron utilityProcess (IPC Ports)
┌───────────────────────────────┴─────────────────────────────────────────┐
│ 4. WORKER / UTILITY PROCESS (Heavy CPU & Disk I/O Isolation)            │
│    • تحليل الصور وضغطها عبر sharp / libvips                            │
│    • قراءة وتغليف أرشيفات ZIP (yauzl + archiver/yazl)                  │
│    • معزول بحيث إذا تعطل فك صورة تالفة لا ينهار التطبيق بالكامل        │
└─────────────────────────────────────────────────────────────────────────┘
```

### لماذا `utilityProcess` مهم جدًا للمبتدئ والتطبيق التجاري؟
- لو عالجنا صورة تالفة أو ضخمة داخل `Main Process` مباشرة وحدث انهيار في مكتبة C++ (`libvips`)، سيُغلق التطبيق بالكامل في وجه المستخدم.
- تشغيل المعالجة داخل `Electron utilityProcess` (المتاح رسميًا في Electron) يعزل فك التشفير والضغط في عملية مستقلة: إذا فشل عامل المعالجة، يلتقط `Main Process` الحدث فورًا، يسجّل فشل الصورة بأمان في `SQLite`، ويعيد تشغيل العامل للصور التالية دون تجميد الواجهة أو ضياع الجلسة!

---

## 2. تفاصيل الطبقات ومكوّناتها التقنية

### أ) الطبقة الأمنية في Electron (Baseline Mandatory)
عند إنشاء `BrowserWindow` يجب فرض الإعدادات التالية بلا استثناء:
- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true` (مع Preload متوافق)
- `webSecurity: true`
- تفعيل `Content-Security-Policy` صارمة في الإنتاج (`default-src 'self'; img-src 'self' mediashrink-file: data:; font-src 'self'; script-src 'self';`).
- **بروتوكول محلي مخصص للصور (`mediashrink-file://`):** عبر `protocol.handle()` في Main Process لعرض الصور الأصلية والمحسّنة في شاشة المقارنة Before/After **بدلًا** من إضعاف `webSecurity` أو تمرير ملفات ضخمة كـ Base64 عبر IPC.

### ب) طبقة معالجة الصور (`Image Processing Service`)
- **المكتبة الموصى بها:** **`sharp`** (المبنية على `libvips` بلغة C++).
- **نتائج التحقق الأولي من الترخيص والتوافق على Windows:**
  - حزمة `sharp` مرخصة بـ **Apache-2.0**.
  - مكتبة `libvips` الأساسية مرخصة بـ **LGPL-3.0+** وتُربط ديناميكيًا عبر حزم النظام الجاهزة (`@img/sharp-libvips-win32-x64` التي تحوي `.node` و `.dll`).
  - تشمل الحزمة المجمّعة مكونات فرعية (مثل `libimagequant` بترخيص BSD-2-Clause و `libwebp` بترخيص BSD و `mozjpeg` بترخيص zlib/BSD-3-Clause).
  - **شرط التجاريّة:** في التطبيق التجاري المغلق المصدر، الربط الديناميكي لـ `libvips` مسموح به تحت LGPL-3.0 شريطة إرفاق إشعارات التراخيص وحق المستخدم في استبدال المكتبة الديناميكية؛ لذا يجب حفظ ملف `THIRD_PARTY_NOTICES.txt` في التطبيق والتحقق من تفاصيل الحزمة الفعلية خلال **Spike S-03**.
- **متطلب التغليف الحرج (`ASAR Unpack`):** Electron يضغط كود التطبيق داخل أرشيف `app.asar`، لكن Windows لا يستطيع تحميل ملفات `.node` و `.dll` من داخل أرشيف. لذلك **إجباري** استثناء `**/node_modules/sharp/**/*` و `**/node_modules/@img/**/*` عبر `asarUnpack` في إعدادات البناء.
- **الصيغ المدعومة في MVP-1:** الإدخال (`JPEG`, `PNG`, `WebP`, `AVIF`، بالإضافة لقراءة `GIF/TIFF` إذا تقرر لاحقًا — تُحسم في سياسة MVP-1)، والإخراج (`JPEG`, `PNG`, `WebP`, `AVIF`).

### ج) طبقة معالجة الأرشيفات (`ZIP Service`)
- **المكتبات المرشحة:**
  - **القراءة والفحص الانتقائي:** `yauzl` (ترخيص MIT) — يقرأ الفهرس المركزي (Central Directory) دون فك الأرشيف كاملًا في الذاكرة، ويدعم التدفق (Streaming).
  - **إعادة التغليف:** `archiver` أو `yazl` (كلاهما ترخيص MIT) — يدعم بناء أرشيف جديد بالبث المباشر (Streaming) إلى القرص دون استهلاك RAM مفرط. *(ملاحظة: يمكن تقييم `fflate` كبديل JS نقي إذا واجهنا قيودًا في التضمين، لكن `yauzl` + `archiver/yazl` أنضج في تدفق الملفات الكبيرة على القرص؛ يُحسم النهائي عبر **Spike S-05**).*
- **ضوابط الأمان المدمجة (Zip Slip & Zip Bomb):** تفصّل بالكامل في وثيقة `ZIP_IMPLEMENTATION_PLAN.md`.

### د) طبقة إدارة الملفات المؤقتة والمخرجات (`File System Management`)
- **عدم لمس الأصل:** المخرجات تُكتب دائمًا إلى مسار إخراج مستقل أو باسم جديد يحتوي لاحقة مثل `_optimized`.
- **الكتابة الذرية (Atomic Write):** لا يُكتب ملف الناتج باسمه النهائي مباشرة؛ بل يُكتب إلى `output.tmp` في مجلد العمل، وبعد التحقق من نجاح فكه وسلامة حجمه يُنقل بـ `fs.promises.rename` إلى المسار النهائي (مع معالجة حالة النقل بين أقراص مختلفة `EXDEV` عبر النسخ ثم الحذف).
- **مجلد العمل المؤقت:** مسار مخصص داخل `app.getPath('temp')/MediaShrinkStudio/<jobId>/` يُنظّف تلقائيًا عند انتهاء المهمة أو إلغائها أو عند إقلاع التطبيق لتنظيف بقايا الانهيارات.
- **حماية الأسماء الطويلة وأحرف Windows:** معالجة قيود Windows (`< > : " / \ | ? *`، الأسماء المحجوزة مثل `CON`, `PRN`, `AUX`، ومسارات > 260 حرفًا).

### هـ) طبقة التخزين المحلي (`SQLite Repository Layer`)
- **المحرك المعتمد:** `better-sqlite3` (ترخيص MIT) يعمل حصرًا داخل `Main Process`.
- **المتطلبات الهندسية للعمل في Electron على Windows:**
  1. إعادة بناء الموديول الأصلي ليتوافق مع نسخة V8 في Electron باستخدام `@electron/rebuild` (`electron-rebuild -f -w better-sqlite3`).
  2. تضمينه في `asarUnpack` (`**/node_modules/better-sqlite3/**`).
  3. تفعيل وضع `PRAGMA journal_mode = WAL;` لسرعة القراءة والكتابة بالتوازي ومنع تلف القاعدة عند انقطاع الكهرباء.
- **نمط التصميم (`Repository Pattern`):** الواجهة وبقية الخدمات لا تكتب استعلامات SQL مباشرة؛ بل تتعامل مع واجهات واضحة (`SettingsRepository`, `BatchRepository`, `JobItemRepository`, `ResultRepository`). هذا يبقي الكود نظيفًا ويسهل استبدال محرك التخزين مستقبلاً.

### و) طبقة طابور المهام (`Job Queue Manager`)
- **حالات المهمة المعيارية (State Machine):**  
  `pending` → `analyzing` → `ready` → `processing` → (`done` | `skipped` | `failed` | `cancelled`)
- **ضبط التوازي (Concurrency):** افتراضيًا `Math.max(1, Math.min(4, os.cpus().length - 1))` مع ضبط إضافي حسب الذاكرة المتاحة حتى لا يختنق جهاز مستخدم بذاكرة 8GB RAM عند ضغط صور 4K/8K.
- **التعافي من الانقطاع:** كل عنصر ينتهي يُحدّث سطره فورًا في SQLite. عند الإقلاع التالي، إذا وجد النظام عناصر في حالة `processing` أو `pending` من دفعة نشطة، يعرض للمستخدم بانر استكمال حقيقيًا (Resume / Discard).

---

## 3. بنية المجلدات المقترحة عند التنفيذ

```text
mediashrink-studio/
├── electron/
│   ├── main.ts                     # نقطة تشغيل Electron وإدارة النوافذ والأمن
│   ├── preload.ts                  # contextBridge وواجهات window.mediashrinkAPI
│   ├── ipc/
│   │   ├── channels.ts             # أسماء القنوات المشتركة (Single Source of Truth)
│   │   ├── handlers.ts             # معالجات IPC مع التحقق من صحة المدخلات (Zod/Validators)
│   │   └── protocol.ts             # بروتوكول mediashrink-file:// الآمن لعرض الصور
│   ├── db/
│   │   ├── sqlite.ts               # تهيئة better-sqlite3 و PRAGMA WAL و Migrations
│   │   └── repositories/           # SettingsRepo, BatchRepo, JobItemRepo
│   ├── services/
│   │   ├── fileInspector.ts        # فحص Magic Bytes والامتدادات والحدود الآمنة
│   │   ├── imageOptimizer.ts       # منطق التحسين (Smart Auto / Presets)
│   │   ├── zipInspector.ts         # فحص ZIP بدون استخراج كامل + فحص Zip Slip/Bomb
│   │   ├── zipProcessor.ts         # فك وتغليف ZIP مع الحفاظ على الشجرة
│   │   ├── queueManager.ts         # إدارة الطابور والتوازي والإيقاف والإلغاء
│   │   └── storageManager.ts       # المسارات، الكتابة الذرية، تنظيف Temp
│   └── workers/
│       └── mediaWorker.ts          # Electron utilityProcess لتنفيذ sharp و ZIP بعيدًا عن Main
├── shared/
│   └── contracts.ts                # أنواع TypeScript المشتركة بين Main و Preload و Renderer
├── src/                            # تطبيق React (نقل مكونات prototype النظيفة إليه)
│   ├── fonts/                      # الخطوط المحلية المضمنة (.woff2) للعمل بدون إنترنت
│   └── ...
└── electron-builder.yml            # إعدادات التغليف لـ Windows (NSIS + asarUnpack + Icon)
```

---

## 4. عقد الأمان في IPC (قواعد غير قابلة للتفاوض)

1. **لا ثقة في الواجهة (Zero Trust Renderer):** لا يقبل `Main Process` أي عملية كتابة أو حذف لمسار عشوائي دون التحقق من أنه مسار اختاره المستخدم صراحةً عبر حوار النظام أو السحب والإفلات المسجّل في الجلسة، أو أنه يقع داخل مجلد الإخراج المعتمد.
2. **لا قنوات عامة:** يُمنع إنشاء قناة مثل `ipc.invoke('fs:write', anyPath, data)` أو `ipc.invoke('shell:exec', cmd)`. كل قناة تنفذ إجراءً محددًا فقط (مثل `images:inspect`, `images:optimize`, `dialog:pickOutputFolder`).
3. **رسائل خطأ آمنة:** تُعرض أخطاء واضحة ومفيدة للمستخدم (مثل: "الملف تالف أو ترويسته غير مكتملة") دون تسريب تفاصيل حساسة للنظام في واجهة المستخدم، مع حفظ التفاصيل التقنية في سجل محلي اختياري للتشخيص.

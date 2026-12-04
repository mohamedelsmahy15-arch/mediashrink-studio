# A-01 Security Hardening: Path Traversal & Filesystem Boundary

**المرحلة:** A-01 (P0 Security Hardening)  
**التاريخ:** 25 نوفمبر 2026  
**الحالة العامة:** Implemented + Unit Tested + Integration Tested (لا يزال يحتاج Windows Runtime Verification داخل Electron الحي لفتح Explorer فعلياً)

---

## 1. وصف الثغرات التي ثبت وجودها (Confirmed Vulnerabilities)

1. **Path Traversal & Symlink Escape في `subfolderPath` و`outputDirectory` (`electron/services/storageManager.ts` و`electron/ipc/mediaHandlers.ts`):**
   - كان `resolveSafeDestinationPath` يركّب المسار مباشرة باستخدام `path.join(baseOutputDir, options.subfolderPath)` دون أي تحقق من `..` أو المسارات المطلقة أو UNC أو Drive-relative أو ADS أو Symlinks/Junctions.
   - لم يكن `media:optimizeFile` ولا `media:optimizeVideo` يتحققان من حدود `outputDirectory` أو `subfolderPath` قبل التنفيذ، كما أن `namingSuffix` لم يكن محصناً ضد فواصل المسارات.

2. **إنشاء مجلدات عشوائية وفتح مسارات غير مقيدة في `shell:openPath` (`electron/ipc/mediaHandlers.ts`):**
   - كان Handler قناة `shell:openPath` يكتفي بـ `path.normalize(targetPath.trim())` ثم ينفذ `fs.mkdirSync(normalized, { recursive: true })` لأي مسار غير موجود يرسله Renderer، ثم يمرره إلى `electron.shell.openPath()`.
   - كان يسمح نظرياً بإنشاء مجلدات عشوائية على النظام أو تمرير مسارات UNC / ملفات تنفيذية / مجلدات نظام حساسة مثل `C:\Windows` إلى `shell.openPath`.
   - قناة `shell:showItemInFolder` كانت تفتقد أيضاً التحقق من المسار قبل Fallback فتح المجلد الأب.

---

## 2. الملفات التي تم تعديلها أو إضافتها (Modified & Added Files)

| الملف | الإجراء | السبب |
|---|---|---|
| `electron/services/pathSecurity.ts` | **جديد** | أداة مركزية قابلة لإعادة الاستخدام للتحقق من حدود المسارات، منع Traversal وUNC وADS وSymlinks، وسياسة `shell:openPath`. |
| `electron/services/storageManager.ts` | **تعديل** | استخدام `resolveContainedSubdirectory` داخل `resolveSafeDestinationPath` وتحصين `namingSuffix` ضد فواصل المسارات وADS. |
| `electron/ipc/mediaHandlers.ts` | **تعديل** | تفعيل التحقق المسبق على `outputDirectory` و`subfolderPath` في `media:optimizeFile` و`media:optimizeVideo`، وإزالة `fs.mkdirSync` من `shell:openPath` وتطبيق `validateShellOpenPath` على قائمة المجلدات المصرح بها، وتحصين `shell:showItemInFolder`. |
| `tests/a01-path-security.test.ts` | **جديد** | جناح اختبارات أمنية مخصص يغطي 9 اختبارات لهجمات المسارات وSymlink/Junction و`shell:openPath` والـ IPC. |
| `planning/production-audit/A01_SECURITY_HARDENING.md` | **جديد** | توثيق أدلة التنفيذ والاختبار والنتائج للمرحلة A-01. |

*(ملاحظة: لم يتم تعديل `package.json` أو `bun.lock` أو `package-lock.json` أو `shared/contracts.ts` أو Migrations.)*

---

## 3. سبب كل تعديل (Rationale)

- **فصل `pathSecurity.ts`:** توحيد منطق الأمان في نقطة واحدة خالية من اعتماديات Electron حتى تعمل داخل `storageManager.ts` و`mediaHandlers.ts` والاختبارات بنفس السياسة الصارمة دون تكرار.
- **التحصين المزدوج (IPC + Storage):** التحقق في `mediaHandlers.ts` يرفض الطلب فوراً قبل استهلاك CPU/Sharp/FFmpeg، والتحقق داخل `resolveSafeDestinationPath` يحمي أي مستدعٍ داخلي آخر.
- **حذف `mkdirSync` من `shell:openPath`:** `shell:openPath` وظيفته فتح مجلد إخراج موجود فعلاً وليس إنشاء مجلدات على القرص.

---

## 4. آلية منع Path Traversal (`pathSecurity.ts`)

1. **`validateSafeOutputDirectory`:**
   - يرفض النصوص الفارغة وNull bytes (`\0`) ومسارات الشبكة `UNC` (`\\...` و`//...`) ومسارات Windows Drive-Relative (`C:foo`)، ويشترط مساراً محلياً مطلقاً (`^[a-zA-Z]:[\\/]`).
   - يرفض وجود `:` بعد حرف القرص لمنع `NTFS ADS`، ويرفض `..` و`.` وأسماء أجهزة DOS المحجوزة (`CON`, `NUL`, `AUX`, `COM1-9`, `LPT1-9`) والنقاط/المسافات اللاحقة.
2. **`resolveContainedSubdirectory`:**
   - يشترط أن يكون `subfolderPath` نسبياً صرفاً (يرفض `/` و`\` في البداية، ويرفض `:` بالكامل، و`..`، و`.`، وUNC، وأسماء DOS، والنقاط/المسافات اللاحقة).
   - يحسب `path.resolve(baseDir, ...segments)` ويتحقق عبر `isPathInsideBase` باستخدام `path.relative` مع مراعاة عدم حساسية حالة الأحرف على Windows (`toLowerCase()`).
   - يفحص الحلقات الوسطية الموجودة فعلياً على القرص حلقةً بحلقة عبر `fs.lstatSync`: إذا كان أي جزء وسيط Symlink أو Junction يتحقق عبر `fs.realpathSync.native` من بقاء الهدف الحقيقي داخل `canonicalBase`، ويرفض أي Symlink مكسور أو خارج عن الحدود حتى لو كانت المجلدات الأعمق غير منشأة بعد.

---

## 5. سياسة المسارات المسموح بها لـ `shell:openPath`

- **لا ينشئ مجلدات نهائياً:** أي مسار غير موجود يُرفض فوراً بكود `NOT_FOUND`.
- **المجلدات الموجودة فقط:** يرفض الملفات العادية (مثل `.exe` أو `.txt`) ويسمح بالمجلدات الموجودة فقط (`stat.isDirectory()`).
- **حظر مجلدات النظام:** يرفض جذور الأقراص (`C:\`) و`C:\Windows` و`C:\Program Files` و`C:\Program Files (x86)` و`C:\ProgramData`.
- **حظر الهجمات النصية والروابط:** يرفض UNC، Drive-Relative، ADS، أسماء DOS، والروابط الرمزية الخارجة عن النطاق.
- **نطاق الصلاحية (`authorizedOpenDirs`):** يُسمح فقط بالمجلدات الواقعة داخل مجلدات المستخدم المعتمدة من Electron (`pictures`, `videos`, `documents`, `downloads`, `desktop`, `userData`)، ومجلد `os.tmpdir()`، وأي مجلد غير نظامي تم اختياره صراحةً عبر `dialog:openFolder` أو تمريره كـ `outputDirectory` صالح في `media:optimizeFile` / `media:optimizeVideo`.

---

## 6. جدول الاختبارات والنتائج

| الاختبار | النتيجة | التصنيف |
|---|---|---|
| `A-01: Rejects ../../outside and ..\..\outside traversal in subfolderPath` | PASS | Unit Tested |
| `A-01: Rejects Windows absolute paths, UNC paths, drive-relative paths, and ADS in subfolderPath` | PASS | Unit Tested |
| `A-01: Rejects UNC, drive-relative, ADS, and traversal in outputDirectory` | PASS | Unit Tested |
| `A-01: Rejects normalized escape and enforces Windows case-insensitive containment` | PASS | Unit Tested |
| `A-01: Rejects symlink / junction pointing outside outputDirectory (even with non-existent child)` | PASS | Unit Tested (Junction على Windows) |
| `A-01: Legitimate subfolderPath (including non-existent nested directories) succeeds and saves atomically` | PASS | Integration Tested |
| `A-01: shell:openPath rejects unauthorized paths, system dirs, and NEVER creates arbitrary directories` | PASS | Integration Tested |
| `A-01: validateShellOpenPath rejects directory outside allowedRoots` | PASS | Unit Tested |
| `A-01: media:optimizeFile and media:optimizeVideo IPC reject traversal subfolderPath before processing` | PASS | Integration Tested |
| `tests/s07-media-ipc.test.ts` (4 اختبارات) | PASS (4/4) | Integration Tested |
| `tests/s07-image-optimizer.test.ts` + `tests/s08-new-capabilities.test.ts` (18 اختباراً) | PASS (18/18) | Unit + Integration Tested |
| `tests/s01.test.ts` + `s04.test.ts` + `s05-security.test.ts` + `s06-database-ipc.test.ts` (35 اختباراً) | PASS (35/35) | Security Regression |

---

## 7. أوامر التنفيذ وExit Codes

1. `npx.cmd tsx --test tests/a01-path-security.test.ts` → **Exit Code: 0** (9 pass, 0 fail, 0 skipped)
2. `npx.cmd tsx --test tests/s07-media-ipc.test.ts` → **Exit Code: 0** (4 pass, 0 fail, 0 skipped)
3. `npx.cmd tsx --test tests/s07-image-optimizer.test.ts tests/s08-new-capabilities.test.ts` → **Exit Code: 0** (18 pass, 0 fail, 0 skipped)
4. `npx.cmd tsx --test tests/s01.test.ts tests/s04.test.ts tests/s05-security.test.ts tests/s06-database-ipc.test.ts` → **Exit Code: 0** (35 pass, 0 fail, 0 skipped)
5. `npm.cmd run lint` → **Exit Code: 0** (0 errors)
6. `npm.cmd run build` → **Exit Code: 0** (Vite + Electron CJS compiled cleanly)

---

## 8. الاختبارات المتخطاة وأسبابها
- **لا توجد اختبارات متخطاة (0 skipped)** في أي من الدفعات المنفذة؛ حتى اختبار `Symlink / Junction` تم تنفيذه فعلياً على Windows باستخدام `junction` واجتاز بنجاح.

---

## 9. المخاطر المتبقية (Remaining Risks)
1. **TOCTOU (Time-of-Check to Time-of-Use):** بين لحظة فحص `resolveContainedSubdirectory` ولحظة `fs.mkdirSync` / `fs.renameSync` في `saveOptimizedFileAtomic`، تبقى نافذة زمنية نظرية صغيرة جداً في حال استبدال مجلد محلي بـ Junction من عملية خارجية تملك صلاحيات الكتابة على نفس المجلد.
2. **حالة بدء التشغيل قبل تهيئة `authorizedOpenDirs` من `settings.outputDirectory`:** إذا أعدّ المستخدم مسبقاً `outputDirectory` مخصصاً خارج مجلدات Windows القياسية (مثلاً `D:\CustomWork`) وأعاد تشغيل التطبيق ثم ضغط فوراً على "فتح مجلد الإخراج" قبل أن يستدعي `dialog:openFolder` أو ينفذ عملية ضغط في الجلسة الحالية، فإن `D:\CustomWork` لن يكون في `authorizedOpenDirs` للجلسة الجديدة إلا بعد ربط قراءة `settings.outputDirectory` من SQLite عند الحاجة (أو حفظه عبر الجلسات).
3. **التشغيل الفعلي داخل Electron GUI على Windows:** لم يتم بعد تشغيل نافذة Electron الحية والنقر الفعلي لاختبار `electron.shell.openPath` مع مستكشف Windows بعد هذه التعديلات.

---

## 10. تصنيف البنود (Verification Status Matrix)

| البند | التصنيف |
|---|---|
| `electron/services/pathSecurity.ts` | Implemented, Unit Tested |
| `resolveSafeDestinationPath` (`subfolderPath` + `namingSuffix`) | Implemented, Unit Tested, Integration Tested |
| `media:optimizeFile` & `media:optimizeVideo` IPC Boundary | Implemented, Integration Tested |
| `shell:openPath` Non-Creation & Allowlist Policy | Implemented, Integration Tested |
| `shell:showItemInFolder` Path & Parent Validation | Implemented |
| Live Electron Window + Windows Explorer Execution | **Not Verified** (لم يتم تشغيل التطبيق الحقيقي بعد تعديلات A-01) |

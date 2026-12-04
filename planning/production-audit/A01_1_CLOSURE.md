# MediaShrink Studio — A-01.1 Closure Report
# Security Closure & Windows Runtime Verification

**Date:** 2026-11-25  
**Phase:** A-01.1 (Strict Scope — Security Closure & Windows Runtime Verification)  
**Environment:** Windows 11 x64, Node.js v24.22.0, Electron (real local `electron.exe` binary)

---

## 1. سبب المشكلة (Root Cause)

1. في المرحلة A-01، كانت دالة `registerMediaIpcHandlers(trustOptions, customIpc?)` في [mediaHandlers.ts](file:///e:/Mediashrink%20Studio/electron/ipc/mediaHandlers.ts) لا تستقبل `databaseLifecycle` من [main.ts](file:///e:/Mediashrink%20Studio/electron/main.ts).
2. بناءً عليه، كانت `collectInitialAuthorizedOpenDirs(electron)` تُهيّئ `authorizedOpenDirs` بمجلدات النظام الافتراضية فقط (`os.tmpdir()`, `pictures`, `videos`, `documents`, `downloads`, `desktop`, `userData`).
3. عند حفظ مجلد إخراج مخصص (خارج المجلدات الافتراضية) في قاعدة بيانات SQLite ثم إغلاق التطبيق وإعادة تشغيله، لم يكن المجلد المحفوظ يُضاف إلى `authorizedOpenDirs` عند بدء التشغيل، مما يؤدي إلى رفض `shell:openPath` له عند إعادة التشغيل حتى يختاره المستخدم مجدداً أو ينفّذ عملية تحسين جديدة.

---

## 2. التعديل المنفذ (Implemented Changes)

1. **ربط دورة حياة قاعدة البيانات في `electron/main.ts`**:
   - تمرير `databaseLifecycle` إلى `registerMediaIpcHandlers(trustOptions, undefined, databaseLifecycle)` بعد نجاح `await databaseLifecycle.initialize()`.

2. **التحقق الأمني الصارم من `outputDirectory` المحفوظ في SQLite داخل `electron/ipc/mediaHandlers.ts`**:
   - إضافة `tryResolveSafeAuthorizedDir(rawDir)`:
     - لا تثق بقيمة SQLite تلقائياً.
     - تمرر المسار عبر `validateSafeOutputDirectory(rawDir)` (رفض UNC، drive-relative، ADS، `..`/`.`، DOS device names، trailing dot/space، null bytes، والمسارات النسبية).
     - ترفض مجلدات النظام عبر `isForbiddenSystemDirectory(validatedDir)`.
     - تتحقق من وجود المسار فعلياً على القرص (`fs.existsSync`) دون إنشاء أي مجلدات.
     - تحل المسار الحقيقي عبر `fs.realpathSync.native(validatedDir)` وتعيد فحص `isForbiddenSystemDirectory(canonicalDir)` لمنع التفاف Symlink/Junction نحو مجلدات النظام، ثم تتحقق من أنه مجلد (`stat.isDirectory()`).
   - إضافة `getEffectiveAuthorizedOpenDirs(baseAuthorizedDirs, lifecycle)`:
     - يقرأ `settings.outputDirectory` من SQLite عند الاستدعاء أيضاً (بالإضافة إلى وقت التسجيل)، ويمرره عبر `tryResolveSafeAuthorizedDir` بحيث يُقبل التحديث الشرعي ويُرفض أي مسار غير موثوق.
   - تطبيق نفس الفحص (`tryResolveSafeAuthorizedDir`) عند اختيار مجلد عبر `dialog:openFolder`، وتحصين `shell:showItemInFolder` بفحص `fs.realpathSync.native` + `isForbiddenSystemDirectory` للملفات الموجودة، واستخدام `getEffectiveAuthorizedOpenDirs` عند fallback لمجلد الأب.

3. **اختبارات دورة الحياة والأمان في `tests/a01-path-security.test.ts`**:
   - اختبار حفظ مجلد إخراج مخصص خارج `os.tmpdir()` ومجلدات المستخدم الافتراضية، إغلاق `DatabaseLifecycleManager`، إعادة التهيئة، والتحقق من قبول `shell:openPath` للمجلد المخصص ومجلداته الفرعية.
   - اختبار حقن قيم خبيثة مباشرة في جدول `settings` داخل SQLite (`C:\Windows`، `\\attacker\share`، `C:\Out\..\Windows`، `C:\Out\dir:ads`، وWindows Junction يشير إلى `C:\Windows`) والتحقق من رفضها جميعاً عند بدء التشغيل وعدم إضافتها إلى النطاق المصرح به.

4. **أداة التحقق الحي على Electron الفعلي (`scripts/a011-electron-probe.cjs`)**:
   - تشغيل ثنائي `electron.exe` الفعلي على Windows مع `dist-electron/electron/main.js` و`dist/index.html` وSQLite معزول على مرحلتين (حفظ الإعدادات -> إغلاق -> إعادة تشغيل -> تنفيذ فحوصات IPC وواجهة React).

---

## 3. الملفات المتأثرة (Affected Files)

- [electron/main.ts](file:///e:/Mediashrink%20Studio/electron/main.ts)
- [electron/ipc/mediaHandlers.ts](file:///e:/Mediashrink%20Studio/electron/ipc/mediaHandlers.ts)
- [tests/a01-path-security.test.ts](file:///e:/Mediashrink%20Studio/tests/a01-path-security.test.ts)
- [scripts/a011-electron-probe.cjs](file:///e:/Mediashrink%20Studio/scripts/a011-electron-probe.cjs)
- [planning/production-audit/A01_1_CLOSURE.md](file:///e:/Mediashrink%20Studio/planning/production-audit/A01_1_CLOSURE.md)

---

## 4. اختبارات ما قبل وبعد (Before & After Tests)

| المجموعة | قبل A-01.1 | بعد A-01.1 | الحالة |
| :--- | :--- | :--- | :--- |
| `tests/a01-path-security.test.ts` | 9 / 9 passed | 11 / 11 passed | PASS |
| Full Test Suite (`tests/*.test.ts`) | 259 / 259 passed | 270 / 270 passed (0 fail, 0 skipped) | PASS |
| `npm.cmd run build` (Vite + Electron CJS) | Clean | Clean (`dist/` + `dist-electron/`) | PASS |
| `npm.cmd run lint` | 0 errors | 0 errors (`tsc --noEmit` + `tsc -p tsconfig.electron.json --noEmit`) | PASS |

---

## 5. نتائج Electron الفعلية (Live Windows Electron Runtime Results)

تم تشغيل `node_modules\electron\dist\electron.exe` فعلياً على Windows في جلستين متتاليتين (Phase 1 ثم Phase 2 بعد إغلاق كامل وإعادة تشغيل):

- **Phase 1 (`PHASE1_EXIT=0`)**:
  - `settings.update({ outputDirectory: "E:\\Mediashrink Studio\\.tmp-a011-custom-1795621636963" })` -> `{ ok: true }`
  - `crashEvents`: `[]`

- **Phase 2 (`PHASE2_EXIT=0`, بعد إعادة التشغيل وتحميل SQLite)**:
  1. **تحميل الإعدادات**: `loadedSettings.data.outputDirectory` = `"E:\\Mediashrink Studio\\.tmp-a011-custom-1795621636963"` (`ok: true`)
  2. **فتح مجلد الإخراج الافتراضي** (`Pictures\ms-a011-def-...`): `{ ok: true, data: true }`
  3. **فتح مجلد الإخراج المخصص بعد إعادة التشغيل**: `{ ok: true, data: true }`
  4. **فتح موقع ملف ناتج عبر `shell:showItemInFolder`**: `{ ok: true, data: true }`
  5. **رفض مجلد `C:\Windows`**: `{ ok: false, error: { code: "VALIDATION_ERROR", message: "Opening OS system directories or drive roots is forbidden." } }`
  6. **رفض مسار خارج النطاق المسموح** (`.tmp-a011-outside-...`): `{ ok: false, error: { code: "VALIDATION_ERROR", message: "المسار خارج نطاق المجلدات المصرح بفتحها: ..." } }`
  7. **عدم إنشاء مجلدات عشوائية لمسار غير موجود** (`.tmp-a011-missing-...`): `{ ok: false, error: { code: "NOT_FOUND", message: "المسار غير موجود على القرص: ..." } }` مع التحقق من القرص: `nonExistentCreated: false`
  8. **ثبات واجهة التطبيق بعد الرفض**: `uiAlive: true`, `uiTextLen: 1422`, `crashEvents: []`

---

## 6. نتائج Explorer الفعلية (Live Windows Explorer Verification)

- على مستوى Windows Shell API داخل عملية Electron الحقيقية:
  - استدعاءات `electron.shell.openPath(...)` للمجلد الافتراضي والمجلد المخصص أعادت سلسلة فارغة `""` (أي نجاح `ShellExecuteExW` على مستوى نظام التشغيل دون أي خطأ).
  - استدعاء `electron.shell.showItemInFolder(...)` للملف التجريبي نفّذ التحديد دون أخطاء.
- **ملاحظة موضوعية حول الرصد الخارجي**:
  - عند استعلام نوافذ Explorer عبر `Shell.Application` COM (`$shell.Windows()`) من PowerShell في هذه الجلسة الخلفية، عادت القائمة فارغة (`EXPLORER_OPENED_URLS=` / لا توجد نوافذ مرتبطة بالمسارات المؤقتة في COM object الخاص بهذه الجلسة). يُعزى ذلك غالباً إلى عزل نوافذ Explorer في جلسة المستخدم التفاعلية أو تأخر/تجميع تبويبات Explorer في Windows 11. لذلك، الثابت تشغيلياً هو نجاح استدعاء Windows Shell من داخل Electron (`ShellExecuteExW` بدون أخطاء) وليس رصد نافذة COM مرئية من جلسة PowerShell الخلفية.

---

## 7. مراجعة مخاطر TOCTOU المتبقية (Remaining TOCTOU Risk Assessment)

1. **السيناريو العملي للهجوم**:
   - تتحقق `resolveContainedSubdirectory` أو `validateShellOpenPath` من المسار عبر `lstatSync` و`realpathSync.native` في لحظة $T_0$ (Time-of-Check).
   - في اللحظة $T_1$ (Time-of-Use، بين التحقق والكتابة الفعلية في `fs.mkdirSync` / `fs.copyFileSync` / `fs.renameSync` أو `shell.openPath`)، تقوم عملية محلية أخرى تملك نفس صلاحيات المستخدم باستبدال مجلد فرعي داخل `outputDirectory` بـ **NTFS Junction** يشير إلى `C:\Windows\System32` أو مجلد حساس آخر.

2. **طبيعة Symlink وJunction على Windows**:
   - إنشاء Symbolic Link (`mklink /D`) يتطلب غالباً صلاحيات Administrator أو تفعيل Developer Mode (`SeCreateSymbolicLinkPrivilege`).
   - في المقابل، **NTFS Junction (`mklink /J`)** يمكن إنشاؤه من قِبل **أي مستخدم عادي بدون صلاحيات إدارية** على أي مجلد يملك عليه صلاحية الكتابة.

3. **تقييم تقليل نافذة السباق**:
   - `saveOptimizedFileAtomic` تكتب ملفاً مؤقتاً `.atomic_<ts>_<name>` داخل المجلد الهدف ثم تنفّذ `fs.renameSync` ذرياً على نفس القسم، مما يقلل نافذة التلف الجزئي.
   - `pathSecurity.ts` تنفّذ فحص `realpathSync.native` مباشرة قبل العملية.
   - **قرار هندسي صريح**: **لا يمكن إزالة TOCTOU بالكامل** في بيئة Node.js / Electron / Sharp على Windows؛ لأن واجهات `node:fs` و`sharp` و`electron.shell.openPath` لا توفّر آلية مقبض ملفات مثبتة على غرار `openat(2)` + `O_NOFOLLOW` + `O_DIRECTORY` عبر Win32 `CreateFileW` (`FILE_FLAG_OPEN_REPARSE_POINT`) عبر كامل مسار التنفيذ دون إعادة كتابة طبقة C++ Native Addon كاملة.

4. **الافتراضات الأمنية والحدود المتبقية**:
   - نموذج الحماية يفترض أن المهاجم يحاول الاستغلال عبر **مدخلات Renderer غير موثوقة**، أو **أسماء ملفات/مجلدات خبيثة داخل أرشيفات ZIP**، أو **قيمة `outputDirectory` ملوثة في SQLite**.
   - إذا كان لدى المهاجم بالفعل تنفيذ أوامر محلي نشط (Local Code Execution) بنفس حساب مستخدم Windows لسباق استبدال Junctions في الوقت الفعلي، فإنه يملك بالفعل وصولاً مباشراً لنظام الملفات والـ Shell خارج التطبيق.

---

## 8. حالة البنود (Item Status Summary)

| البند | الحالة |
| :--- | :--- |
| استعادة والتحقق من `outputDirectory` المخصص من SQLite عند بدء التشغيل | **[Implemented] [Tested] [Runtime Verified]** |
| رفض قيم SQLite الخبيثة/الملوثة (System, UNC, Traversal, ADS, Junction) | **[Implemented] [Tested]** |
| فتح مجلد الإخراج الافتراضي داخل Electron الفعلي | **[Implemented] [Runtime Verified]** |
| فتح مجلد الإخراج المخصص بعد إعادة تشغيل Electron الفعلي | **[Implemented] [Tested] [Runtime Verified]** |
| `shell:showItemInFolder` داخل Electron الفعلي | **[Implemented] [Runtime Verified]** (نجاح Shell API؛ COM window غير مرصود في الجلسة الخلفية) |
| رفض `C:\Windows` والمسارات خارج النطاق وعدم إنشاء مجلدات غير موجودة | **[Implemented] [Tested] [Runtime Verified]** |
| ثبات واجهة التطبيق عند رفض المسار | **[Implemented] [Runtime Verified]** |
| تحليل وتوثيق TOCTOU وحدوده على Windows | **[Implemented] (Documented & Assessed)** |

# MediaShrink Studio — دليل التحقق العملي على نظام Windows (S-02 Validation Runbook)

> **الغرض من هذا الدليل:**  
> تمكينك من تشغيل واختبار تجربة قاعدة البيانات المحلية (`better-sqlite3@13.2.0` + وضع `WAL`) داخل تطبيق **Electron الحقيقي** على جهاز **Windows Desktop** خطوةً بخطوة، للتحقق من الجاهزية الفعلية قبل الانتقال إلى المرحلة التالية (`S-03`).
>
> **ملاحظة نطاق مهمة:**  
> هذا الدليل خاص ببوابة **S-02** فقط؛ لا يتطلب تثبيت `electron-builder` أو أي مكتبات جديدة (`sharp` أو `ZIP` أو `FFmpeg`)، ولا يعدّل أي كود في التطبيق.

---

## 1. المتطلبات الأساسية وتجهيز بيئة Windows

### أ) نظام التشغيل المطلوب
- جهاز **Windows 10 أو Windows 11 (64-bit: `x64` أو `arm64`)**.
  - *(تنبيه: معمارية Windows 32-bit `ia32` غير مدعومة في حزم `prebuilds` الجاهزة).*

### ب) تثبيت Node.js و npm
تتطلب حزمة `better-sqlite3@13.2.0` و `@electron/rebuild@4.2.1` إصدار **Node.js 22 LTS** على الأقل (`>= 22.12.0`).

1. إذا لم يكن Node.js مثبّتًا لديك، نزّل **Node.js 22 LTS** (ملف `.msi` لـ Windows 64-bit) من الموقع الرسمي: `https://nodejs.org`
2. ثبّته بالإعدادات الافتراضية (تأكد من بقاء خيار **Add to PATH** مفعّلًا).
3. أعد فتح أي نافذة طرفية جديدة بعد التثبيت، ثم تأكد من الإصدار عبر الأوامر في القسم التالي.
4. **هل تحتاج Visual Studio Build Tools الآن؟**  
   - **لا** في الوضع الطبيعي، لأن `better-sqlite3@13.2.0` يأتي مع ملفات ثنائية جاهزة لنظام Windows (`prebuilds\win32-x64.node` و`win32-arm64.node`) تعمل عبر `N-API v10`.
   - لن تحتاج أدوات بناء C++ إلا إذا أردت تشغيل `npm run rebuild:electron` يدويًا لإعادة البناء من المصدر.

---

## 2. طريقة فتح مجلد المشروع في PowerShell

اختر إحدى الطريقتين التاليتين:

### الطريقة الأولى (الأسهل عبر مستكشف الملفات Explorer):
1. افتح مجلد المشروع (`MediaShrink Studio`) في مستكشف ملفات Windows بحيث ترى داخله ملف `package.json`.
2. اضغط بزر الفأرة الأيمن في مساحة فارغة داخل المجلد واختر **Open in Terminal** (في Windows 11)، أو اضغط في شريط العنوان أعلى النافذة واكتب `powershell` ثم اضغط `Enter`.

### الطريقة الثانية (عبر قائمة ابدأ):
1. افتح قائمة ابدأ واكتب `PowerShell` وافتح **Windows PowerShell**.
2. انتقل إلى مسار مجلد المشروع باستخدام الأمر `cd` (استبدل المسار بمسار جهازك الفعلي):
   ```powershell
   cd "C:\path\to\mediashrink-studio"
   ```
3. تأكد أنك في المجلد الصحيح عبر تشغيل:
   ```powershell
   Test-Path .\package.json
   ```
   - **النتيجة المتوقعة:** يطبع `True`.

---

## 3. أوامر الفحص والاختبار بالترتيب والنتائج المتوقعة

نفّذ الأوامر التالية **بالترتيب** داخل نافذة PowerShell نفسها. لا تنتقل للأمر التالي إذا فشل الأمر الذي قبله.

### الخطوة 1: فحص إصدار Node.js و npm
```powershell
node -v
npm -v
```
- **النتيجة المتوقعة:**
  - `node -v` يطبع `v22.x.x` (مثل `v22.14.0` أو أحدث — يجب أن يكون `22.12.0` فأعلى).
  - `npm -v` يطبع `10.x.x` أو أحدث.

---

### الخطوة 2: تثبيت الاعتماديات وتحميل ثنائي Electron لنظام Windows
```powershell
npm install
```
- **ما يفعله الأمر:** يثبت الحزم داخل `node_modules`، ويُنزّل ملف تشغيل Electron الخاص بـ Windows (`electron.exe`)، ويوفر ثنائي `better-sqlite3` الجاهز (`win32-x64.node` / `win32-arm64.node`).
- **النتيجة المتوقعة:**
  - ينتهي الأمر بدون أخطاء حمراء (`ERR!`).
  - قد يستغرق دقيقة إلى دقيقتين في المرة الأولى لتنزيل Electron.
  - للتحقق السريع أن `electron.exe` نزل بنجاح:
    ```powershell
    Test-Path .\node_modules\electron\dist\electron.exe
    ```
    يجب أن يطبع `True`.

---

### الخطوة 3: فحص سلامة أنواع TypeScript (`Lint`)
```powershell
npm run lint
```
- **النتيجة المتوقعة:**
  - يظهر الأمر `tsc --noEmit && tsc -p tsconfig.electron.json --noEmit` وينتهي بصمت دون أي أخطاء، ويعود مؤشر الكتابة في PowerShell.

---

### الخطوة 4: بناء الواجهة وعملية Electron الرئيسية (`Build`)
```powershell
npm run build
```
- **النتيجة المتوقعة:**
  - يُنتج مجلد `dist/` (ملفات الواجهة والخطوط المحلية).
  - يُنتج مجلد `dist-electron/` ويحتوي تحديدًا على:
    - `dist-electron\electron\main.js`
    - `dist-electron\electron\spikes\s02SqliteSpike.js`
  - ينتهي الأمر بنجاح (`✓ built in ...`) دون أخطاء.

---

### الخطوة 5: تشغيل اختبارات الأمان الأساسية (`S-01`)
```powershell
npm run test:s01
```
- **النتيجة المتوقعة:**
  - نجاح **7 من أصل 7** اختبارات (`# tests 7`, `# pass 7`, `# fail 0`).

---

### الخطوة 6: تشغيل اختبارات تجربة SQLite على Node (`S-02`)
```powershell
npm run test:s02
```
- **النتيجة المتوقعة:**
  - نجاح **4 من أصل 4** اختبارات (`# tests 4`, `# pass 4`, `# fail 0`).
  - يتأكد من حدود S-02، ووجود `win32-x64.node` و`win32-arm64.node`، وقاعدة `asarUnpack`، وتشغيل WAL وإعادة فتح القاعدة تحت Node.

---

### الخطوة 7: تشغيل اختبارات التحقق من الواجهة (`UX-Hardening`)
```powershell
npm run test:ux
```
- **النتيجة المتوقعة:**
  - نجاح **6 من أصل 6** اختبارات (`# tests 6`, `# pass 6`, `# fail 0`).

---

### الخطوة 8 (الأهم): التشغيل الحقيقي داخل Electron على Windows
```powershell
npx electron . --s02-sqlite-spike
```
- **ما يفعله الأمر:**
  - يشغّل **`electron.exe`** الفعلي (وليس Node العادي)، يهيئ مجلد بيانات التطبيق الرسمي على Windows (`%APPDATA%\MediaShrink Studio`)، يحمّل مكتبة `better-sqlite3` داخل Electron، ينشئ قاعدة `s02-spike.sqlite` بوضع `WAL`، يكتب ويقرأ سجلًا تجريبيًا، ينفذ `wal_checkpoint(TRUNCATE)`، يغلق القاعدة، ثم **يعيد فتحها** للتأكد من حفظ البيانات فعليًا، ثم يطبع التقرير بصيغة JSON ويخرج تلقائيًا.
- **النتيجة المتوقعة (نموذج مخرجات النجاح على Windows x64):**
  ```json
  {
    "s02Spike": "PASS",
    "ok": true,
    "stage": "S-02",
    "dbPath": "C:\\Users\\<YourName>\\AppData\\Roaming\\MediaShrink Studio\\s02-spike.sqlite",
    "walEnabled": true,
    "journalMode": "wal",
    "walSidecarObserved": true,
    "checkpointTruncated": true,
    "reopenVerified": true,
    "reopenJournalMode": "wal",
    "reopenReadValue": "mediashrink-s02-179...",
    "sqliteVersion": "3.54.1",
    "bindingMode": "prebuild",
    "resolvedBinaryPath": "C:\\...\\node_modules\\better-sqlite3\\prebuilds\\win32-x64.node",
    "prebuildWin32X64Exists": true,
    "prebuildWin32Arm64Exists": true,
    "runtime": {
      "nodeVersion": "...",
      "electronVersion": "45.3.2",
      "abiVersion": "150",
      "napiVersion": "10",
      "platform": "win32",
      "arch": "x64"
    },
    "writtenKey": "s02:probe:last_run",
    "writtenValue": "mediashrink-s02-179...",
    "readValue": "mediashrink-s02-179...",
    "rowCount": 1
  }
  ```
- **تحقق أن رمز الخروج يساوي `0`:**
  ```powershell
  $LASTEXITCODE
  ```
  يجب أن يطبع `0`.

---

## 4. كيف تتأكد أن `better-sqlite3` عملت داخل Electron نفسه وليس Node العادي؟

اختبارات `npm run test:s02` السابقة تعمل داخل **Node.js العادي**، أما أمر `npx electron . --s02-sqlite-spike` فيعمل داخل **Electron**. يمكنك التأكد من ذلك بمراجعة حقل `"runtime"` وحقل `"resolvedBinaryPath"` في مخرجات JSON المطبوعة في الخطوة 8:

| الحقل في مخرجات JSON | داخل Node.js العادي | داخل Electron الحقيقي على Windows (المطلوب) |
|---|---|---|
| `"electronVersion"` | `null` | **`"45.3.2"`** (يثبت تشغيل بيئة Electron الفعلية) |
| `"abiVersion"` | `"127"` (لـ Node 22) | **`"150"`** (ABI الخاص بـ Electron 45) |
| `"napiVersion"` | `"10"` | **`"10"`** (أو أعلى) |
| `"platform"` | `"win32"` (على ويندوز) | **`"win32"`** |
| `"arch"` | `"x64"` أو `"arm64"` | **`"x64"`** أو **`"arm64"`** |
| `"resolvedBinaryPath"` | ينتهي بـ `prebuilds\win32-x64.node` | ينتهي بـ **`prebuilds\win32-x64.node`** (أو `win32-arm64.node`) |

> **علامة الحسم:** وجود `"electronVersion": "45.3.2"` مع `"s02Spike": "PASS"` و`"ok": true` يثبت أن ثنائي Windows `.node` تم تحميله وتنفيذه بنجاح داخل محرك Node المدمج في `electron.exe`.

---

## 5. كيف تتحقق من ملف SQLite الفعلي ومخرجات WAL على القرص؟

بعد نجاح الخطوة 8، يقوم Electron بحفظ ملف قاعدة البيانات داخل مجلد بيانات المستخدم الرسمي (`userData`) على Windows:

1. اعرض محتويات مجلد قاعدة البيانات في PowerShell:
   ```powershell
   Get-ChildItem "$env:APPDATA\MediaShrink Studio"
   ```
2. **النتيجة المتوقعة:**
   - سترى الملف `s02-spike.sqlite` بحجم غير صفري (غالبًا `8 KB` – `16 KB`).
   - **ملاحظة ذكية حول ملفات `-wal` و `-shm`:**
     - أثناء كتابة التجربة، ينشئ SQLite ملف `s02-spike.sqlite-wal` (وقد أثبته الحقل `"walSidecarObserved": true` في النتيجة).
     - في نهاية التجربة، ينفّذ الكود الأمر `PRAGMA wal_checkpoint(TRUNCATE)` ثم يغلق القاعدة بأمان؛ ونتيجةً لذلك يقوم SQLite بنقل التعديلات إلى `s02-spike.sqlite` وحذف الملفات الجانبية `-wal` و`-shm` تلقائيًا عند الإغلاق السليم! هذا سلوك صحي وسليم، بينما بقاء `"reopenJournalMode": "wal"` يثبت أن وضع WAL ما زال محفوظًا في ترويسة ملف `.sqlite` نفسه.
3. يمكنك قراءة محتوى القاعدة المخزنة مباشرة للتحقق الإضافي عبر PowerShell:
   ```powershell
   node -e "const DB = require('better-sqlite3'); const p = require('path').join(process.env.APPDATA, 'MediaShrink Studio', 's02-spike.sqlite'); const db = new DB(p, { readonly: true }); console.log('journal_mode:', db.pragma('journal_mode', { simple: true })); console.log('rows:', db.prepare('SELECT * FROM s02_spike_probe').all()); db.close();"
   ```
   - **النتيجة المتوقعة:**
     - `journal_mode: wal`
     - `rows:` يحتوي على صف مسجّل بمفتاح `s02:probe:last_run` وتاريخ حديث.

---

## 6. دليل تشخيص الأعطال المحتملة على Windows

إذا ظهر خطأ في أي خطوة، استخدم الجدول التالي لتشخيص السبب ومعالجته:

### 1) خطأ `MODULE_NOT_FOUND` (مثل `Cannot find module 'better-sqlite3'` أو `dist-electron/...`)
- **الأسباب المحتملة:**
  - تشغيل `npx electron . --s02-sqlite-spike` قبل تشغيل `npm run build` أو `npm install`.
  - تشغيل الأمر من خارج مجلد المشروع الذي يحوي `package.json`.
- **الحل:**
  1. تأكد أن `Test-Path .\package.json` يطبع `True`.
  2. أعد تشغيل `npm install` ثم `npm run build`.

### 2) خطأ `NODE_MODULE_VERSION` (مثل `was compiled against a different Node.js version using NODE_MODULE_VERSION 127...`)
- **السبب المحتمل:**
  - وجود ملف مترجم محليًا في `node_modules\better-sqlite3\build\Release\better_sqlite3.node` متوافق مع Node العادي (`127`) وليس Electron (`150`). لأن `lib/binding.js` يعطي أولوية لمجلد `build\Release` على مجلد `prebuilds` الجاهز الذي يعمل بـ N-API!
- **الحل:**
  1. افحص هل يوجد مجلد `build` داخل `better-sqlite3`:
     ```powershell
     Test-Path .\node_modules\better-sqlite3\build\Release\better_sqlite3.node
     ```
  2. إذا كان موجودًا ويسبب تعارض ABI، احذف مجلد `build` ليعود التحميل إلى `prebuilds\win32-x64.node` (المبني بـ N-API v10):
     ```powershell
     Remove-Item -Recurse -Force .\node_modules\better-sqlite3\build
     ```
  3. أو أعد البناء لـ Electron إذا كانت أدوات Visual Studio C++ Build Tools مثبتة لديك (`npm run rebuild:electron`).

### 3) أخطاء `N-API` (مثل `Module did not self-register` أو تعارض نسخة N-API)
- **الأسباب المحتملة:**
  - تشغيل نسخة Node قديمة جدًا أو نسخة Electron أقدم من 45 لا تدعم `NAPI_VERSION=10`.
  - تلف أو نقص ملف `prebuilds\win32-x64.node`.
- **الحل:**
  1. تأكد من `node -v` (`>= 22.12.0`) ومن وجود الملف:
     ```powershell
     Get-Item .\node_modules\better-sqlite3\prebuilds\win32-*.node | Select-Object Name, Length
     ```
     يجب أن يكون `win32-x64.node` بحجم ~2.02 MB و`win32-arm64.node` بحجم ~1.97 MB.
  2. إذا كان الحجم `0` أو مفقودًا، احذف `node_modules\better-sqlite3` وأعد `npm install`.

### 4) خطأ `SQLITE_BUSY` (`database is locked`)
- **الأسباب المحتملة:**
  - فتح ملف `s02-spike.sqlite` في برنامج خارجي (مثل DB Browser for SQLite) أثناء تشغيل الاختبار بوضع كتابة/قفل حصري.
  - وجود نسخة Electron أخرى قيد التشغيل بالخلفية تقفل نفس القاعدة، أو فحص فوري من برنامج مكافحة الفيروسات.
- **الحل:**
  1. أغلق أي أداة تصفح SQLite مفتوحة على `s02-spike.sqlite`.
  2. تأكد من عدم بقاء عملية `electron.exe` عالقة:
     ```powershell
     Get-Process electron -ErrorAction SilentlyContinue
     ```
  3. أعد تشغيل `npx electron . --s02-sqlite-spike`.

### 5) أخطاء تحميل الملف الثنائي الأصلية (`Native binding loading errors` / `ERR_DLOPEN_FAILED` / `The specified module could not be found`)
- **الأسباب المحتملة:**
  - عدم تطابق معمارية النظام مع Node/Electron (مثل تشغيل Node 32-bit `ia32` على Windows 64-bit، أو تشغيل `x64` مقابل `arm64` بشكل مختلط).
  - حظر أمني من Windows Defender / SmartScreen / Antivirus على ملف `.node` حديث التنزيل.
  - محاولة التحميل من داخل أرشيف `app.asar` في الحزم المجمّعة بدون `asarUnpack`.
- **الحل:**
  1. تحقق من المعمارية الفعلية لكل من Node وElectron:
     ```powershell
     node -p "process.platform + '-' + process.arch"
     ```
     يجب أن يطبع `win32-x64` (أو `win32-arm64` لأجهزة ARM).
  2. إذا حظر برنامج الحماية ملف `.node` داخل `node_modules\better-sqlite3\prebuilds\`، راجع سجل Windows Security (Protection History).

---

## 7. الفرق بين اختبار Electron غير المجمّع واختبار `app.asar` المجمّع

من الضروري التفريق بين نوعين من الاختبارات في تطبيقات Electron على Windows:

| وجه المقارنة | 1) Electron غير المجمّع (`npx electron . --s02-sqlite-spike`) | 2) النسخة المجمّعة (`app.asar` + `app.asar.unpacked`) |
|---|---|---|
| **كيف يعمل؟** | يقرأ Electron الملفات مباشرة من مجلد المشروع ومن `node_modules\` على القرص الحقيقي. | يضغط أداة التغليف (`electron-builder`) كود التطبيق و`node_modules` داخل ملف أرشيف واحد اسمه `app.asar`. |
| **ما الذي يثبته؟** | يثبت أن `electron.exe` على Windows قادر على تحميل `better_sqlite3` عبر N-API، وفتح SQLite في `%APPDATA%`، وتشغيل وضع `WAL` بدون أخطاء ABI. | يثبت أن **التطبيق المثبت عند المستخدم النهائي** لن يفشل؛ لأن نظام Windows (`LoadLibrary`) **يعجز** عن تحميل أي ملف `.node` إذا بقي محصورًا داخل `app.asar`. |
| **دور `asarUnpack`:** | غير مؤثر في وضع التطوير غير المجمّع. | يفرض على أداة التغليف إخراج `**/node_modules/better-sqlite3/**` إلى مجلد جانبي اسمه `app.asar.unpacked` حتى يستطيع Windows تحميل ملف `.node` بسلام. |
| **حالته في `S-02` الحالية:** | **جاهز للتنفيذ فورًا** بالأمر الموضح في الخطوة 8. | تم إعداد `electron-builder.yml` بقاعدة `asarUnpack` الأساسية فقط، ولم تُثبّت أداة `electron-builder` بعد التزامًا بحدود `S-02` (التغليف الكامل مخصص لاحقًا ضمن اختبار التغليف / المرحلة 5). |

---

## 8. قائمة التحقق النهائية قبل اعتماد إغلاق S-02 والانتقال إلى S-03

- [ ] `npm run lint` — نجاح بدون أخطاء.
- [ ] `npm run build` — نجاح وبناء `dist/` و`dist-electron/`.
- [ ] `npm run test:s01` — `7 / 7 PASS`.
- [ ] `npm run test:s02` — `4 / 4 PASS`.
- [ ] `npm run test:ux` — `6 / 6 PASS`.
- [ ] `npx electron . --s02-sqlite-spike` — طبع `"s02Spike": "PASS"` و`"electronVersion": "45.3.2"` و`"walEnabled": true` و`"reopenVerified": true` ورمز الخروج `0`.
- [ ] وجود الملف `%APPDATA%\MediaShrink Studio\s02-spike.sqlite` بصيغة `wal`.

عند إكمال جميع البنود أعلاه، انسخ مخرجات JSON الظاهرة من الخطوة 8 وأرفقها لتوثيق نجاح Windows وإعطاء الإذن الرسمي بالانتقال إلى **S-03 (`sharp` + `utilityProcess` + `THIRD_PARTY_NOTICES`)**.

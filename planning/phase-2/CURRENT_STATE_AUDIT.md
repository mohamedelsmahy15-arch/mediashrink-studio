# MediaShrink Studio — Phase 2: Current State Engineering Audit

> **تاريخ التدقيق:** المرحلة الثانية (Phase 2 — Engineering Readiness Audit)  
> **النطاق:** فحص تقني محايد لبنية المستودع الفعلية دون تعديل أي ملفات برمجية أو تثبيت حزم.  
> **القاعدة المرجعية:** لا يُعد وجود شريط عنوان مخصص أو نصوص مسارات Windows دليلاً على وجود تطبيق سطح مكتب فعلي.

---

## 1. الحكم التنفيذي المباشر (Project Classification)

بناءً على الفحص المباشر لجميع ملفات المستودع (`package.json`، `tsconfig.json`، `vite.config.ts`، `src/`، `prototype/`)، فإن المشروع حاليًا هو:

> **1. نموذج ويب مرئي فقط (Web Prototype Only) — بنسبة 100%**

المشروع **ليس** تطبيق Electron فعليًا، **وليس** حتى بنية هجينة غير مكتملة (Incomplete Hybrid Structure)؛ إذ لا توجد أي تهيئة أو تبعية أو عملية خلفية تربطه بنظام التشغيل Windows أو بنظام الملفات أو ببيئة Electron حتى الآن.

### ملخص الأدلة الحاسمة
| المعيار الهندسي | الحالة الفعلية في المستودع | الدليل المباشر |
|---|---|---|
| **Electron Runtime** | غير موجود نهائيًا | لا توجد حزمة `electron` في `package.json` |
| **Main Process** | غير موجود | لا يوجد مجلد `electron/` أو ملف `main.ts` |
| **Preload Script & `contextBridge`** | غير موجود | لا يوجد `preload.ts` أو تعريف IPC |
| **Native Packaging (`electron-builder` / `forge`)** | غير موجود | سكربت `build` ينفّذ `vite build` فقط |
| **Image Compression Engine (`sharp` / `libvips`)** | غير موجود | لا توجد أي مكتبة معالجة صور |
| **ZIP Engine (`yauzl` / `archiver` / `fflate`)** | غير موجود | لا توجد أي مكتبة قراءة أو كتابة أرشيفات |
| **Database (`better-sqlite3` / SQLite)** | غير موجود | لا توجد قاعدة بيانات أو طبقة Repository |
| **Windows Caption Controls** | محاكاة CSS/Toast فقط | `WindowsTitlebar.tsx` يبدّل حالة CSS في المتصفح أو يعرض Toast |

---

## 2. فحص ملف `package.json` والتبعيات المثبتة

ملف `/package.json` يحمل الاسم الافتراضي `"name": "react-example"` والإصدار `"0.0.0"` بنوع `"module"`.

### أ) السكربتات الحالية (`scripts`)
- `"dev": "vite --port=3000 --host=0.0.0.0"` — خادم تطوير ويب قياسي على المنفذ `3000`.
- `"build": "vite build"` — بناء حزمة ويب ثابتة داخل `dist/`.
- `"preview": "vite preview"` — معاينة حزمة الويب.
- `"lint": "tsc --noEmit"` — فحص الأنواع في TypeScript فقط (دون ESLint فعلي).
- `"clean": "rm -rf dist server.js"` — يحتوي بقايا قالب (أمر `rm -rf` قد لا يعمل في موجه أوامر Windows التقليدي دون Git Bash/WSL).

### ب) التبعيات المثبتة (`dependencies` و `devDependencies`)
| الحزمة | الإصدار | الغرض الفعلي في المشروع الآن | ملاحظة معمارية مهمة |
|---|---|---|---|
| `react`, `react-dom` | `^19.0.1` | تشغيل واجهة النموذج المرئي | صالحة وجاهزة للبقاء في طبقة Renderer |
| `lucide-react` | `^0.546.0` | الأيقونات داخل النموذج | صالحة للاستمرار في واجهة المنتج |
| `@tailwindcss/vite`, `tailwindcss` | `^4.3.3` | نظام التنسيق والهوية البصرية | صالحة للاستمرار مع التصميم المعتمد |
| `vite`, `@vitejs/plugin-react` | `^8.3.0`, `^6.1.1` | أداة التجميع والخادم التطويري | ممتازة للواجهة، وتحتاج تهيئة مسارات Electron لاحقًا |
| `typescript` | `^7.0.2` | التحقق من الأنواع | يُفضّل ضبطها عند دمج Electron لتوافق أدوات البناء |
| `@google/genai` | `^2.4.0` | **غير مستخدم** (بقايا قالب AI Studio) | يجب إزالته عند التهيئة الفعلية حتى لا ينتهك مبدأ الخصوصية والعمل المحلي (Local-first) |
| `express`, `@types/express` | `^4.21.2` | **غير مستخدم** (بقايا قالب ويب خادمي) | التطبيق المحلي Windows Desktop لا يحتاج خادم Express |
| `dotenv` | `^17.2.3` | **غير مستخدم** حاليًا | غير مطلوب للنموذج المحلي إلا عند إدارة إعدادات بناء محددة |
| `motion` | `^12.23.24` | **غير مستخدم** في ملفات `prototype/` | يمكن إزالته أو تقييده بحركة خفيفة متوافقة مع `prefers-reduced-motion` |
| `tsx`, `esbuild`, `autoprefixer` | متنوعة | أدوات مساعدة من القالب الابتدائي | يُعاد تقييمها عند إعداد مسار بناء Electron |

**ملاحظة مدير الحزم:** يوجد ملف `bun.lock` في الجذر، بينما السكربتات تستهدف بيئة Node/npm. عند الانتقال لتثبيت مكتبات C++ أصلية على Windows (`sharp` و `better-sqlite3`)، يجب توحيد مدير الحزم (نوصي بـ `npm` القياسي مع `package-lock.json` لثباته الأعلى مع `@electron/rebuild` و `electron-builder` على Windows).

---

## 3. جرد بنية المجلدات والملفات الحالية

```text
/
├── index.html                  ← نقطة دخول الويب؛ تجلب خطوط Google من الإنترنت!
├── metadata.json               ← بيانات تعريف منصة AI Studio
├── package.json                ← حزم ويب فقط ("react-example")
├── tsconfig.json               ← إعدادات TypeScript لبيئة المتصفح (DOM) فقط
├── vite.config.ts              ← إعدادات Vite للويب (بدون base: './' وبدون Electron)
├── bun.lock                    ← ملف قفل Bun
├── favicon.ico / public/       ← أيقونة المتصفح وأصول مرجعية أصلية
├── planning/
│   ├── design/                 ← 5 وثائق هوية ونظام تصميم ومواصفات شاشات (مكتملة)
│   └── phase-2/                ← وثائق التدقيق الهندسي الحالية
├── prototype/                  ← النموذج المرئي التفاعلي الكامل (7 شاشات + مكونات + بيانات Sample)
│   ├── PrototypeApp.tsx        ← يدير جميع الحالات عبر React useState ومؤقت setInterval وهمي
│   ├── types.ts                ← أنواع بيانات العيّنة (SampleFileItem, ZipTreeNode...)
│   ├── data/sampleData.ts      ← بيانات وصور تجريبية ثابتة (3 صور أصول + 5 عناصر عيّنة)
│   ├── i18n/translations.ts    ← قاموس ثنائي اللغة AR/EN
│   ├── components/             ← WindowsTitlebar, Sidebar, BeforeAfterViewer, StatusIndicator, LogoMark, ProModal
│   └── screens/                ← 7 شاشات تفاعلية مرئيًا فقط
└── src/
    ├── main.tsx                ← نقطة تشغيل React
    ├── App.tsx                 ← يعرض <PrototypeApp /> فقط
    ├── index.css               ← متغيرات التصميم (--ms-*) ودعم RTL/LTR
    └── assets/images/          ← 3 صور تجريبية ثابتة مستوردة في sampleData.ts
```

---

## 4. فحص إعدادات `Vite` و `TypeScript` و `index.html`

### أ) `vite.config.ts`
- يستخدم `plugins: [react(), tailwindcss()]` ويعرّف الاختصار `@` ليشير إلى جذر المشروع.
- **نقص حرج لـ Electron:** لا يحدد `base: './'` (ضروري عند تحميل `dist/index.html` عبر بروتوكول `file://` في النسخة المجمّعة لـ Windows، وإلا ستفشل مسارات `/assets/...` وتظهر شاشة بيضاء).
- **نقص حرج لـ Electron:** لا يوجد فصل بين بناء كود الواجهة (`Renderer`) وبناء كود النظام (`Main` و `Preload`).

### ب) `tsconfig.json`
- الإعدادات الحالية مخصصة لبيئة المتصفح فقط: `"lib": ["ES2022", "DOM", "DOM.Iterable"]` و `"types": ["vite/client"]` و `"noEmit": true`.
- لا توجد إعدادات منفصلة (`tsconfig.main.json` / `tsconfig.preload.json`) موجهة لبيئة Node.js في Electron (حيث يجب استبعاد `DOM` وتفعيل أنواع Node والتصدير بصيغة متوافقة مع Electron).

### ج) `index.html` — تعارض مع مبدأ العمل المحلي (Local-First)
- السطر `14-17` يجلب الخطوط (`IBM Plex Sans Arabic`, `Inter`, `JetBrains Mono`) من خوادم `https://fonts.googleapis.com`.
- **المشكلة الهندسية:** تطبيق سطح مكتب تجاري يعمل **بدون إنترنت (Offline / Local-first)** لا يجوز أن يعتمد على Google Fonts CDN؛ لأن الخطوط ستفشل عند انقطاع الإنترنت، كما أن الاتصال الخارجي غير المبرر يتعارض مع سياسة الخصوصية الصارمة وسيمنع تفعيل سياسة أمان محتوى (`Content-Security-Policy`) صارمة مثل `default-src 'self'`.
- **الحل المطلوب لاحقًا:** تضمين الخطوط محليًا بصيغة `.woff2` (عبر حزم `@fontsource/*` أو مجلد `assets/fonts/`).

---

## 5. تقييم قابلية الاستمرار بالبنية الحالية

### ما الذي يصح البناء عليه وإعادة استخدامه؟
1. **طبقة العرض (UI Layer في `prototype/` و `src/index.css`):** الهوية البصرية، متغيرات التصميم، دعم RTL/LTR الكامل، قاموس الترجمة، وهيكل الشاشات السبع تمثل أساسًا بصريًا ممتازًا للـ `Renderer` بعد فصلها عن بيانات `SAMPLE_*` الوهمية.
2. **وثائق التصميم في `planning/design/`:** مرجع واضح لتوحيد حالات الانتظار والفشل والنجاح والمقارنة دون الحاجة لإعادة تصميم الواجهة.

### ما الذي يجب إضافته أو تعديله قبل بدء التنفيذ التجاري؟
1. **فصل طبقة التطبيق عن النموذج:** تحويل `src/` ليكون هو التطبيق الحقيقي (أو إعادة هيكلة واضحة إلى `electron/` للخلفية و `src/` للواجهة)، وإبقاء أو إخراج بيانات العيّنة بعيدًا عن مسار الإنتاج.
2. **بناء طبقة Electron الكاملة من الصفر:** إنشاء `Main Process`، و`Preload Script` المعزول، وعقود `IPC` محددة الأنواع (Typed Contracts)، وإضافة تجميع تطبيق Windows.
3. **بناء نواة المعالجة والتخزين:** محرك الصور (`sharp`)، ومحرك الأرشيف (`yauzl`/`archiver` أو البديل المتحقق منه)، وطبقة قاعدة البيانات المحلية `SQLite` (`better-sqlite3`) خلف نمط `Repository`.
4. **إزالة التبعيات غير المستخدمة:** إزالة `@google/genai` و `express` لمنع تضخم الحزمة وتفادي أي إشارات شبكية أو تبعيات خادومية غير مبررة.

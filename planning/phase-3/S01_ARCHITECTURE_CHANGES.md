# MediaShrink Studio — Phase 3 / S-01 Architecture Changes (Reconciled)

> **نطاق التوثيق:** التغييرات البنيوية والأمنية المنفذة في **المرحلة 3 / S-01 (Secure Electron Foundation)** فقط دون إضافة محركات `sharp`, `better-sqlite3`, `yauzl`, `archiver`, أو `ffmpeg`.

---

## 1. هيكل الملفات المضاف والمعدل في S-01

```text
mediashrink-studio/
├── shared/
│   └── contracts.ts                # قنوات IPC المصرح بها، العقود، ومدققات التشغيل (isValidWindowAction / isValidWindowState)
├── electron/
│   ├── main.ts                     # نافذة BrowserWindow المعزولة، Single Instance، حقن CSP عبر Session، وتحميل Dev/Prod
│   ├── preload.ts                  # جسر contextBridge الآمن (window.mediashrinkAPI فقط، دون ipcRenderer أو IpcRendererEvent)
│   └── ipc/
│       ├── security.ts             # حراس المرسل والأصول (حظر SMB/UNC، تقييد dev URL، وبناء CSP متطابق للإنتاج)
│       └── handlers.ts             # معالجات IPC بالتحقق الصارم من senderFrame === mainFrame وقيم الإدخال
├── src/
│   └── vite-env.d.ts               # تصريح النوع الاختياري window.mediashrinkAPI
├── prototype/
│   └── PrototypeApp.tsx            # تمرير أزرار النافذة إلى mediashrinkAPI عند توفره دون كسر متصفح الويب
├── tests/
│   └── s01.test.ts                 # اختبارات الوحدة والأمان وبناء dist/dist-electron وتشغيل الوحدات المجمّعة (CJS)
├── tsconfig.electron.json          # ترجمة electron/ و shared/ إلى dist-electron/ بصيغة CommonJS
├── vite.config.ts                  # base: './' + إضافة mediashrink-prod-csp لحقن <meta CSP> عند build فقط
└── package.json                    # إضافة main وdevDependency (electron ^45.3.2) وسكربتات S-01
```

---

## 2. حدود الصلاحيات وتدفق الاتصال

1. **Renderer (`nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`):**
   - يتصل فقط عبر `window.mediashrinkAPI` الاختياري في Electron، ويعمل كمعاينة ويب عادية عند غيابه.
   - يحمل حماية مزدوجة للـ CSP في الإنتاج عبر `<meta http-equiv="Content-Security-Policy">` في `dist/index.html` وعبر `session.defaultSession.webRequest.onHeadersReceived` (بما يشمل `frame-ancestors 'none'`).
2. **Preload (`dist-electron/electron/preload.js`):**
   - يعمل بصيغة `CommonJS` عبر `dist-electron/package.json` (`{"type":"commonjs"}`) ليتوافق مع `sandbox: true` رغم وجود `"type": "module"` في الجذر.
   - يفحص الإدخال قبل استدعاء `ipcRenderer.invoke` ويجرّد `IpcRendererEvent` من مستمعي الأحداث.
3. **Main (`dist-electron/electron/main.js`):**
   - يتحقق من `event.senderFrame` ومساواته لـ `event.sender.mainFrame` في كل معالج (`assertTrustedIpcSender`) ويرفض الأطر الفارغة أو الفرعية.
   - يحمّل `dist/index.html` عبر `loadFile()` عند غياب `VITE_DEV_SERVER_URL` الصالح (`localhost` / `127.0.0.1` فقط).

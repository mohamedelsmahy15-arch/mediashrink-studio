# MediaShrink Studio — A-02.1 Report
# Video Engine Audit & Core Fixes

**Date:** 2026-11-25  
**Phase:** A-02.1 (Strict Scope — Video Engine Core Fixes & Real FFmpeg Verification)  
**Environment:** Windows 11 x64, Node.js v24.22.0, FFmpeg `9.0.1-essentials_build-www.gyan.dev`, FFprobe `9.0.1`

---

## 1. الملفات المفحوصة (Inspected Files)

- [videoOptimizer.ts](file:///e:/Mediashrink%20Studio/electron/services/videoOptimizer.ts)
- [mediaHandlers.ts](file:///e:/Mediashrink%20Studio/electron/ipc/mediaHandlers.ts)
- [contracts.ts](file:///e:/Mediashrink%20Studio/shared/contracts.ts)
- [preload.ts](file:///e:/Mediashrink%20Studio/electron/preload.ts)
- [package.json](file:///e:/Mediashrink%20Studio/package.json)
- [optimizationService.ts](file:///e:/Mediashrink%20Studio/src/services/optimizationService.ts)
- [s08-new-capabilities.test.ts](file:///e:/Mediashrink%20Studio/tests/s08-new-capabilities.test.ts)
- [a01-path-security.test.ts](file:///e:/Mediashrink%20Studio/tests/a01-path-security.test.ts)

---

## 2. الملفات المعدلة والجديدة (Modified & Created Files)

- **Modified:** [electron/services/videoOptimizer.ts](file:///e:/Mediashrink%20Studio/electron/services/videoOptimizer.ts)
- **Created:** [tests/a02-1-video-core.test.ts](file:///e:/Mediashrink%20Studio/tests/a02-1-video-core.test.ts)
- **Created:** [planning/production-audit/A02_1_VIDEO_CORE_FIXES.md](file:///e:/Mediashrink%20Studio/planning/production-audit/A02_1_VIDEO_CORE_FIXES.md)

---

## 3. السبب الجذري للمشاكل (Root Cause Analysis)

1. **خطأ بناء فلتر `scale` في FFmpeg**:
   - كان السطر القديم يبني:
     ``scale='min(${w},iw)':min'(${h},ih)':force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2``
   - وجود علامة تنصيص خاطئة `min'(${h},ih)'` بدلاً من `'min(${h},ih)'`.
   - استبدال البعد غير المحدد بـ `-2` داخل `min(-2,ih)` مما ينتج قيمة سالبة (`-2`) غير صالحة مع `force_original_aspect_ratio=decrease`.
   - غياب `pad=ceil(iw/2)*2:ceil(ih/2)*2` عند عدم طلب Resize، مما يؤدي لفشل `libx264` مع فيديوهات ذات أبعاد فردية (مثل `641x361`).
2. **امتداد الملف المؤقت الخاطئ (`createTempFilePath(targetFormat)`)**:
   - دالة `createTempFilePath(prefix, extension)` في `storageManager.ts` تأخذ `prefix` كمعامل أول و`extension` كمعامل ثانٍ. تمرير `targetFormat` كمعامل أول أنتج ملفاً باسم `mp4<timestamp>.tmp` مما يجعل FFmpeg يفشل في تحديد صيغة الحاوية (`Unable to choose an output format`).
3. **غياب التحقق من صحة المدخلات الرقمية**:
   - عدم رفض `0` أو القيم السالبة أو `NaN` أو `Infinity` أو الكسور في `maxWidth`/`maxHeight`/`crf`/`audioBitrateKbps`.
   - استخدام `if (!crf)` مما كان يستبدل `crf: 0` (lossless) بالقيمة `26`.
4. **افتراض توفر NVENC من أعلام البناء فقط**:
   - على جهاز Windows لا يحتوي GPU متوافق مع CUDA (`Cannot load nvcuda.dll`, Exit Code `-1`)، كان `ffmpeg -version` يحتوي `--enable-nvenc` مما يدفع `optimizeVideo` لاختيار `h264_nvenc` والفشل الفوري. تم إبقاء الترميز الافتراضي في A-02.1 على `libx264` (لـ MP4) و`libvpx-vp9` (لـ WebM) ريثما يُضاف GPU Runtime Probe + Fallback في A-02.2.

---

## 4. منطق إصلاح Scale والأوامر (Scale Logic & Argument Safety — محدّث في A-02.1.1)

تمت إضافة الدوال النقية والمختبرة في [videoOptimizer.ts](file:///e:/Mediashrink%20Studio/electron/services/videoOptimizer.ts):
- `validateVideoDimension(value, fieldName)`: يرفض أي قيمة غير `undefined/null` ليست عدداً صحيحاً منتهياً بين `2` و`16384`.
- `floorEvenBound(bound)`: يقرّب الحد الفردي المطلوب إلى أقرب عدد زوجي أدنى (`Math.floor(bound / 2) * 2`) بحيث لا تتجاوز الأبعاد النهائية حدود المستخدم أبداً (مثلاً `641 -> 640`، `361 -> 360`).
- `buildVideoScaleFilter(maxWidth, maxHeight)`:
  - **عرض وارتفاع محددان (`W`, `H`)**: `scale='min(iw,evenW)':'min(ih,evenH)':force_original_aspect_ratio=decrease:force_divisible_by=2`
  - **عرض فقط (`W`)**: `scale='min(trunc(iw/2)*2,evenW)':-2`
  - **ارتفاع فقط (`H`)**: `scale=-2:'min(trunc(ih/2)*2,evenH)'`
  - **بدون Resize**: `pad=ceil(iw/2)*2:ceil(ih/2)*2` (يسمح بجعل أبعاد المصدر الفردية زوجية بالزيادة لعدم وجود حد أقصى مطلوب).
- `buildFfmpegArgs(...)`: يبني مصفوفة معاملات منضبطة (`string[]`) تُمرر إلى `spawn(ffmpegBin, args, { shell: false, windowsHide: true })` دون أي Shell أو `exec`, مع `-pix_fmt yuv420p` لضمان توافق MP4 H.264.

### أمثلة Arguments قبل الإصلاح وبعده

**قبل الإصلاح (`maxWidth: 1280`, `maxHeight: undefined`):**
```text
[
  '-y', '-i', 'C:\\in.mp4', '-c:v', 'h264_nvenc', '-cq', '26', '-preset', 'p4',
  '-vf', "scale='min(1280,iw)':min'(-2,ih)':force_original_aspect_ratio=decrease,pad=ceil(iw/2)*2:ceil(ih/2)*2",
  '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
  'C:\\Users\\...\\Temp\\mediashrink-studio-temp\\mp41795621.tmp'
]
```

**بعد الإصلاح في A-02.1.1 (`maxWidth: 641`, `maxHeight: 361`):**
```text
[
  '-y', '-i', 'C:\\in.mp4', '-c:v', 'libx264', '-crf', '26', '-preset', 'medium', '-pix_fmt', 'yuv420p',
  '-vf', "scale='min(iw,640)':'min(ih,360)':force_original_aspect_ratio=decrease:force_divisible_by=2",
  '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
  'C:\\Users\\...\\Temp\\mediashrink-studio-temp\\ms_vid_1795621.mp4'
]
```

---

## 5. نتائج ملفات الفيديو التجريبية و`ffprobe` (FFmpeg Runtime Results)

تم تنفيذ `npx.cmd tsx --test tests/a02-1-video-core.test.ts` (Exit Code: `0`) ضد `ffmpeg.exe` و`ffprobe.exe` الفعليين:

| السيناريو المختبر | أبعاد الإدخال (`ffprobe`) | المطلوب (`maxW`×`maxH`) | فلتر FFmpeg الفعلي | أبعاد `ffprobe` الفعلية | تكبير؟ | تجاوز الحد؟ | زوجية؟ | Exit Code |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| MP4 1080p No Resize | `1920x1080` | بدون | `pad=ceil(iw/2)*2:ceil(ih/2)*2` | `1920x1080` (`h264`) | لا | غير منطبق | نعم | `0` |
| MP4 720p No Resize | `1280x720` | بدون | `pad=ceil(iw/2)*2:ceil(ih/2)*2` | `1280x720` (`h264`) | لا | غير منطبق | نعم | `0` |
| إدخال فردي بدون Resize | `641x361` | بدون | `pad=ceil(iw/2)*2:ceil(ih/2)*2` | `642x362` (`h264`) | +1px (مسموح لعدم وجود حد) | غير منطبق | نعم | `0` |
| إدخال فردي ثانٍ بدون Resize | `853x481` | بدون | `pad=ceil(iw/2)*2:ceil(ih/2)*2` | `854x482` (`h264`) | +1px (مسموح لعدم وجود حد) | غير منطبق | نعم | `0` |
| Width + Height | `1920x1080` | `800x800` | `scale='min(iw,800)':'min(ih,800)':force_original_aspect_ratio=decrease:force_divisible_by=2` | `800x450` (`h264`) | لا | لا | نعم | `0` |
| Width + Height (1280×720) | `1920x1080` | `1280x720` | `scale='min(iw,1280)':'min(ih,720)':force_original_aspect_ratio=decrease:force_divisible_by=2` | `1280x720` (`h264`) | لا | لا | نعم | `0` |
| Width only | `1920x1080` | `640`×تلقائي | `scale='min(trunc(iw/2)*2,640)':-2` | `640x360` (`h264`) | لا | لا | نعم | `0` |
| Height only | `1920x1080` | تلقائي×`480` | `scale=-2:'min(trunc(ih/2)*2,480)'` | `854x480` (`h264`) | لا | لا | نعم | `0` |
| إدخال أصغر من المطلوب | `640x360` | `1920x1080` | `scale='min(iw,1920)':'min(ih,1080)':force_original_aspect_ratio=decrease:force_divisible_by=2` | `640x360` (`h264`) | لا | لا | نعم | `0` |
| **A-02.1.1: حدود فردية Width+Height** | `1920x1080` | `641x361` | `scale='min(iw,640)':'min(ih,360)':force_original_aspect_ratio=decrease:force_divisible_by=2` | `640x360` (`h264`) | لا | **لا (مُصلح)** | نعم | `0` |
| **A-02.1.1: حد فردي Width only** | `1920x1080` | `641`×تلقائي | `scale='min(trunc(iw/2)*2,640)':-2` | `640x360` (`h264`) | لا | **لا** | نعم | `0` |
| **A-02.1.1: حد فردي Height only** | `1920x1080` | تلقائي×`361` | `scale=-2:'min(trunc(ih/2)*2,360)'` | `640x360` (`h264`) | لا | **لا** | نعم | `0` |
| **A-02.1.1: Portrait مع حدود فردية** | `1080x1920` | `641x641` | `scale='min(iw,640)':'min(ih,640)':force_original_aspect_ratio=decrease:force_divisible_by=2` | `360x640` (`h264`) | لا | **لا** | نعم | `0` |
| أبعاد غير صالحة | `640x360` | `maxWidth=-2` | مرفوض قبل بناء الفلتر | — | — | — | — | `status=failed` |
| ملف تالف / غير مدعوم | `corrupt_video.mp4` | بدون | فشل منضبط (`ok: false, status: 'failed'`) | — | — | — | — | `FFmpeg != 0` |

**Raw Output (`tests/a02-1-video-core.test.ts`, Exit Code `0`):**
```text
✔ A-02.1 Unit: buildVideoScaleFilter generates valid FFmpeg syntax without min(-2,ih) or quote typos (1.1184ms)
✔ A-02.1 Unit: validateVideoDimension rejects zero, negative, NaN, Infinity, floats, and injected strings (0.6758ms)
✔ A-02.1 Unit: buildFfmpegArgs returns safe arguments array and rejects invalid CRF, bitrate, or null bytes (0.4158ms)
✔ A-02.1 Runtime: Real FFmpeg + ffprobe verification across resolutions, resize modes, odd dimensions, and error paths (3413.782ms)
ℹ tests 4
ℹ pass 4
ℹ fail 0
ℹ skipped 0
```

**نتائج الاختبارات الشاملة والبناء (`Exit Code: 0`):**
- `npx.cmd tsx --test tests/*.test.ts`: **274 / 274 passed** (`0 fail`, `0 skipped`, `13302.6ms`)
- `npm.cmd run lint`: **0 errors**
- `npm.cmd run build`: **PASS** (`dist/` + `dist-electron/`)

---

## 6. القيود والمخاطر المتبقية (Remaining Limitations & Risks)

1. **سياسة تقريب الحدود الفردية (مُغلقة في A-02.1.1)**:
   - عند طلب حدود قصوى فردية (مثل `641x361`)، يتطلب ترميز `libx264`/`yuv420p` أبعاداً زوجية؛ لذلك يقرّب المحرك الحد للأسفل (`640x360`) بفرق `-1px` عن الحد المطلوب لضمان عدم تجاوز الحد الأقصى أبداً.
   - عند عدم تحديد أي Resize (`No resize`) على مصدر فردي (مثل `641x361`)، يتم رفع الأبعاد بـ `+1px` إلى `642x362` لأن المستخدم لم يحدد حداً أقصى.
2. **تسريع العتاد (GPU Encoding / Fallback)**: معطّل مؤقتاً في `optimizeVideo` خارج نطاق A-02.1 (سيتم بناؤه في A-02.2 مع فحص تشغيل حقيقي `Runtime Probe` + fallback آمن لـ `libx264` عند فشل `nvcuda.dll`/NVENC/AMF/QSV).
2. **التقدم الحقيقي والإلغاء (Progress IPC & Cancellation)**: غير مفعل عبر IPC في A-02.1 (مؤجل للمرحلة اللاحقة).
3. **مصدر `detectFfmpeg()`**: يبحث في `PATH` ومسار WinGet الافتراضي؛ إذا كان FFmpeg غير مثبت على جهاز المستخدم النهائي ستعود الرسالة بأن FFmpeg غير متوفر (تضمين FFmpeg أو إرشاد التثبيت يتبع لاحقاً).

---

## 7. حالة التحقق لكل مستوى (Verification Status Matrix)

| البند | الحالة |
| :--- | :--- |
| إصلاح `buildVideoScaleFilter` و`buildFfmpegArgs` وامتداد الملف المؤقت وإزالة افتراض NVENC غير المختبر | **Implemented** |
| اختبارات الوحدة (`validateVideoDimension`, `buildVideoScaleFilter`, `buildFfmpegArgs`) | **Unit Tested** (PASS) |
| اختبارات FFmpeg + ffprobe الحقيقية على Windows | **FFmpeg Runtime Tested** (PASS) |
| التحقق داخل Electron UI تفاعلياً لتشغيل الفيديو | **Not Run in A-02.1** (خارج نطاق الخطوة) |
| حزمة التثبيت النهائية (`Setup.exe`) | **Not Run in A-02.1** (خارج نطاق الخطوة) |

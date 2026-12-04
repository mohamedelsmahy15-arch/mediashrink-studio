# MediaShrink Studio — A-02.2 Report
# GPU Runtime Detection & CPU Fallback

**Date:** 2026-11-25  
**Phase:** A-02.2 (Strict Scope — GPU Runtime Probing, Selection Policy & CPU Fallback)  
**Environment:** Windows 11 x64, Node.js v24.22.0, FFmpeg `9.0.1-essentials_build-www.gyan.dev`, FFprobe `9.0.1`  
**Git State:** Non-git workspace (`NO_GIT_REPO: .git directory not present`; respected constraint not to initialize Git).

---

## 1. الملفات المعدلة والجديدة وأسبابها

- **Created:** [electron/services/videoEncoderCapabilities.ts](file:///e:/Mediashrink%20Studio/electron/services/videoEncoderCapabilities.ts)  
  - تنفيذ اكتشاف القدرات وقت التشغيل (`probeEncoderCapabilities`), اختبار الدخان الحقيقي (`smokeTestGpuEncoder`) عبر ترميز اصطناعي `lavfi` + تحقق `ffprobe`, سياسة الاختيار (`selectVideoEncoder`), وتنقية رسائل الخطأ (`sanitizeEncoderFailureReason`).
- **Modified:** [electron/services/videoOptimizer.ts](file:///e:/Mediashrink%20Studio/electron/services/videoOptimizer.ts)  
  - دمج `detectVideoCapabilities()` و`selectVideoEncoder()`, دعم معاملات `h264_nvenc` / `h264_qsv` / `h264_amf` / `libx264` / `libvpx-vp9` مع فحص توافق الترميز والحاوية في `buildFfmpegArgs`, وتنفيذ `executeVideoOptimization()` مع تنظيف ملفات GPU المؤقتة والرجوع التلقائي إلى CPU (`libx264`/`libvpx-vp9`) عند فشل GPU وقت التنفيذ.
- **Created:** [tests/a02-2-gpu-detection.test.ts](file:///e:/Mediashrink%20Studio/tests/a02-2-gpu-detection.test.ts)  
  - اختبارات الوحدة والاختبارات الحية لـ FFmpeg و`ffprobe` (9/9 PASS).
- **Created:** [planning/production-audit/A02_2_GPU_RUNTIME_DETECTION.md](file:///e:/Mediashrink%20Studio/planning/production-audit/A02_2_GPU_RUNTIME_DETECTION.md)

---

## 2. سياسة اكتشاف GPU والفرق بين حالات Encoder

1. **القاعدة الحاكمة:** لا يُعتمد أي GPU Encoder بناءً على أعلام البناء (`--enable-nvenc`) أو اسم كرت الشاشة أو `-encoders` وحدها.
2. **تمييز الحالات الست بوضوح:**
   - **Encoder listed by FFmpeg:** ظهر اسم الترميز في مخرجات `ffmpeg -hide_banner -encoders` (`listed: true`).
   - **Encoder detected:** رُصد الترميز كمرشح معروف من قائمة `CANDIDATE_GPU_ENCODERS` (`h264_nvenc`, `hevc_nvenc`, `h264_qsv`, `hevc_qsv`, `h264_amf`, `hevc_amf`).
   - **Encoder smoke-tested successfully:** اجتاز ترميزاً اصطناعياً مستقلاً (`color=c=black:s=128x128:d=0.2:r=10`) مع `exitCode === 0` + ملف موجود > 0 بايت + تحقق `ffprobe` (`width > 0`, `height > 0`, `codec_name`, `duration/nb_frames > 0`) (`smokeTested: true, usable: true, probeVerified: true`).
   - **Encoder selected:** اختير وفق توافق الحاوية (`mp4` -> `h264_nvenc | h264_qsv | h264_amf` المجتاز فقط، وإلا `libx264`؛ `webm` -> `libvpx-vp9`).
   - **Encoder failed at runtime:** فشل أثناء ترميز حقيقي رغم اجتياز الاكتشاف -> يُزال من الذاكرة المؤقتة (`markGpuEncoderUnusableInCache`) ويُنظف ملفه المؤقت فوراً.
   - **CPU fallback executed:** إعادة المحاولة من الصفر بـ `libx264` (أو `libvpx-vp9`) مع إرجاع `fallbackExecuted: true` و`fallbackReason`.

---

## 3. نتائج اكتشاف FFmpeg وSmoke Tests الفعلية على Windows

المرشحات التي ظهرت في `ffmpeg -hide_banner -encoders` (`listed: true`):  
`libx264`, `libvpx-vp9`, `h264_nvenc`, `hevc_nvenc`, `h264_qsv`, `hevc_qsv`, `h264_amf`, `hevc_amf` (بالإضافة إلى `av1_*`, `vp9_qsv`, إلخ).

نتائج `detectVideoCapabilities()` الفعلية على الجهاز:

| Encoder | Listed | Smoke Tested | Exit Code | `ffprobe` Verified | Usable | سبب القبول / الرفض |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `h264_nvenc` | Yes | Yes | `4294967295` (`-1`) | No | **No** | فشل التهيئة (`Cannot load nvcuda.dll` / `-22 Invalid argument`) |
| `hevc_nvenc` | Yes | Yes | `4294967295` (`-1`) | No | **No** | فشل التهيئة (`-22 Invalid argument`) |
| `h264_qsv` | Yes | Yes | `2981409195` | No | **No** | فشل التهيئة (`-22 Invalid argument`) |
| `hevc_qsv` | Yes | Yes | `2981409195` | No | **No** | فشل التهيئة (`-22 Invalid argument`) |
| **`h264_amf`** | Yes | Yes | **`0`** | **Yes** | **Yes** | اجتاز ترميز `128x128` + فحص `ffprobe` بنجاح |
| `hevc_amf` | Yes | Yes | `null` (Timeout) | No | **No** | انتهت مهلة الاختبار (`Process timed out after 8000ms`) |

- **Encoder المختار لـ MP4 H.264 على هذا الجهاز:** `h264_amf` (لأنه الوحيد المتوافق مع MP4/H.264 الذي اجتاز اختبار التشغيل الفعلي و`ffprobe`).
- **Encoder المختار لـ WebM:** `libvpx-vp9` (CPU).

---

## 4. نتائج التشغيل الفعلي (`ffprobe` + CPU Fallback)

في [a02-2-gpu-detection.test.ts](file:///e:/Mediashrink%20Studio/tests/a02-2-gpu-detection.test.ts):
1. **MP4 (`optimizeVideo`)**: أنتج ملفاً صالحاً، وتحقق `ffprobe` من `codec_name: "h264"`, `width: 640`, `height: 360`.
2. **WebM (`optimizeVideo`)**: أنتج ملفاً صالحاً عبر `libvpx-vp9`, وتحقق `ffprobe` من `codec_name: "vp9"`, `width: 640`, `height: 360`.
3. **محاكاة فشل GPU + تنفيذ CPU Fallback الحقيقي**: فشل محاولة GPU (`h264_nvenc`) -> تنظيف الملف المؤقت -> إعادة التشغيل عبر `ffmpeg` الحقيقي بـ `libx264` -> نجاح (`codecUsed: "libx264"`, `fallbackExecuted: true`) -> تحقق `ffprobe` من `codec_name: "h264"`, `width: 640`, `height: 360`.

---

## 5. Raw Output وExit Codes

- **`tests/a02-2-gpu-detection.test.ts`** (`npx.cmd tsx --test tests/a02-2-gpu-detection.test.ts` — **Exit Code: `0`**):
```text
✔ A-02.2 Unit: Handles FFmpeg unavailable cleanly without assuming GPU support (4.3724ms)
✔ A-02.2 Unit: Handles FFmpeg without any GPU encoders listed and selects CPU (0.8693ms)
✔ A-02.2 Unit: Rejects listed GPU encoder when smoke test or ffprobe fails, falling back to CPU (1.0728ms)
✔ A-02.2 Unit: Accepts GPU encoder only after passing smoke test & ffprobe, respecting container format (0.8385ms)
✔ A-02.2 Unit: Rejects incompatible codec/container combinations in buildFfmpegArgs (1.0302ms)
✔ A-02.2 Unit: Runtime GPU failure cleans up partial temp file and succeeds via CPU fallback (4.7361ms)
✔ A-02.2 Unit: Reports both GPU error and CPU fallback error when both fail, cleaning all temp files (4.0185ms)
✔ A-02.2 Runtime: Real Windows GPU capability probe, MP4/WebM CPU encoding, and real FFmpeg CPU fallback (18263.4599ms)
✔ A-02.2 Unit: parseFfmpegEncodersList extracts encoder identifiers accurately (0.8606ms)
ℹ tests 9 | pass 9 | fail 0 | skipped 0
A022_TEST_EXIT=0
```

- **كامل اختبارات المشروع (شاملة المجلدات الفرعية عبر `Get-ChildItem -Path tests -Recurse -Filter *.test.ts`)** (**Exit Code: `0`**):
```text
ℹ tests 283
ℹ pass 283
ℹ fail 0
ℹ skipped 0
ALL_TESTS_EXIT=0
```

- **Lint & Build:**
  - `npm.cmd run lint`: **Exit Code: `0`** (`0 errors`)
  - `npm.cmd run build`: **Exit Code: `0`** (`dist/` + `dist-electron/` clean)

---

## 6. تصنيف مستويات التحقق

| البند | التصنيف |
| :--- | :--- |
| آلية اكتشاف قدرات GPU وقت التشغيل وسياسة الاختيار وCPU Fallback | **Implemented** |
| اختبارات الوحدة لاكتشاف القدرات والسياسة وتنظيف المؤقتات والفشل المزدوج | **Unit Tested** (PASS) |
| اختبار FFmpeg + ffprobe الفعلي لـ MP4 وWebM | **Runtime Verified** (PASS) |
| اختبار GPU Encoder الفعلي على الجهاز (`h264_amf` PASS؛ رفض `nvenc`/`qsv`/`hevc_amf`) | **GPU Runtime Verified** (PASS) |
| تنفيذ CPU Fallback الفعلي بعد فشل GPU مع تحقق `ffprobe` | **CPU Fallback Verified** (PASS) |
| التحقق داخل Electron UI تفاعلياً | **Not Run in A-02.2** (خارج نطاق الخطوة) |
| حزمة التثبيت النهائية (`Setup.exe`) | **Not Run in A-02.2** (خارج نطاق الخطوة) |

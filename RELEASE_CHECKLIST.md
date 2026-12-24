# قائمة إصدار MediaShrink Studio v1.0.1 (نفّذها بالترتيب)

## 1) حماية الحساب (قبل أي حاجة)
- [ ] فعّل 2FA على حساب GitHub (Settings → Password and authentication) واحفظ أكواد الاسترجاع في مكان آمن.
- [ ] Settings → Developer settings: امسح أي Personal Access Token مش بتستخدمه.
- [ ] في الريبو: Settings → Rules → اعمل Ruleset يمنع حذف أو تعديل التاجات `v*`.
- [ ] Settings → Code security: فعّل Private vulnerability reporting.

## 2) تجهيز الملفات التنفيذية
- [ ] من **نفس** الحزمة اللي منها ffmpeg.exe (gyan.dev → `ffmpeg-9.0.1-essentials_build`)، انسخ `ffmpeg.exe` و `ffprobe.exe` إلى `build-resources/bin/`.
- [ ] `npm run verify:release` لازم يطلع: `Release gate passed.`

## 3) الاختبارات
- [ ] `npm run test:v101` (اختبارات fallback الجديدة + اختبارات GPU القديمة).
- [ ] `npx tsx --test tests/g04-release-readiness.test.ts`.

## 4) البناء
- [ ] `npm run dist:win` (السكريبت ده بيشغّل verify:release الأول، وبيوقف البناء لو فيه ملف ناقص).
- [ ] افتح `release/win-unpacked/resources/` واتأكد إن فيه `bin/ffmpeg.exe` و `bin/ffprobe.exe` وفولدر `licenses/`.

## 5) التجربة على جهاز نضيف (أهم خطوة)
- [ ] شغّل Windows Sandbox (أو جهاز تاني) **مش متسطّب عليه FFmpeg**.
- [ ] سطّب الـ Setup، واضغط فيديو 4K وفيديو صغير و10 صور فيها أسماء عربي.
- [ ] لو الجهاز فيه كارت NVIDIA/AMD/Intel: اتأكد إن البرنامج بيستخدم الكارت مش المعالج بس.
- [ ] جرّب نسخة الـ Portable من فلاشة.
- [ ] اتأكد إن الملفات الأصلية زي ما هي (نفس الحجم ونفس التاريخ).

## 6) النشر
- [ ] اعمل Release جديد بتاج `v1.0.1` وارفع الـ EXE والـ ZIP وملف `latest.yml` اللي طلعوا من البناء.
- [ ] الصفحة هتاخد الروابط والبصمات الجديدة لوحدها من GitHub. ومع ذلك حدّث `SHA256_TAG` و `SHA256_VALUES` وروابط v1.0.0 في `docs/index.html` (وفي اختبار g04) عشان الصفحة تكون صح حتى لو GitHub API مش متاح.
- [ ] لو حد مستخدم v1.0.0: البرنامج هيعرض عليه تحديث v1.0.1 في خلال 6 ثواني من فتحه.

## 7) بعد النشر
- [ ] افتح الصفحة من موبايل وكمبيوتر، ودوس على "موافق" و"رفض" و"الخصوصية".
- [ ] نزّل الملف من الصفحة وشغّل: `certutil -hashfile MediaShrink-Setup-1.0.1.exe SHA256` وقارن البصمة باللي في الصفحة.

# MediaShrink Studio — Launch Readiness Checklist (`MEDIASHRINK_LAUNCH_CHECKLIST.md`)

## Priority Implementation Checklist

### P1 — High Priority (Accuracy & Credibility)
- [x] **P1.1** Clarify `SAMPLES.lake` and `SAMPLES.video` in `docs/index.html` so visitors clearly distinguish **verified batch/clip benchmark results** (`92-File Batch: 8,221.7 MB → 417.9 MB`, `4K Clip: 1,553.9 MB → 32.6 MB`) from single-file interactive preview imagery.
- [x] **P1.2** Align `miniCompareStage` `PAIRS` original/optimized sizes with the actual files in `docs/assets/` (`demo-lake-orig.jpg` `435 KB → 226 KB`, `demo-product-orig.jpg` `254 KB → 93 KB`, `demo-vase-orig.jpg` `148 KB → 35 KB`).

### P2 — Medium Priority (Feature Truth, SEO, Product Positioning)
- [x] **P2.1** Update `setupSubnote` & `faqA3` (AR & EN) from `"1-click installer"` to accurate `"Standard Windows setup wizard (Next → Install → Finish)"` matching `electron-builder.yml` (`oneClick: false`).
- [x] **P2.2** Update `p2Desc`, `p2Greet`, and `w3Desc` (AR & EN) so `Website Ready` accurately describes WebP optimization + copyable `<picture>` HTML snippet (without claiming multi-width image generation).
- [x] **P2.3** Upgrade `<head>` SEO & Open Graph tags: absolute `og:image`, `og:url`, and `<link rel="canonical">`.
- [x] **P2.4** Soften `#navDealBtn` styling in the sticky navbar so MediaShrink Studio product positioning stays front-and-center while keeping SMH attribution intact.

### P3 — Low Priority (Usability)
- [x] **P3.1** Remove global `user-select: none` from `body` and restrict it to drag/interactive controls only.

## Verification Gates
- [x] `npm run lint` (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- [x] `npm run build` (`vite build` + Electron TypeScript build)
- [x] Existing unit/security tests (`test:s01` .. `test:s05`, `test:ux`)
- [x] Live download URL `HTTP 302` + `SHA256SUMS.txt` match check
- [x] Headless Edge responsive & interactive check (`360px`, `768px`, `1280px`, `1920px` in EN & AR, zero console/runtime errors)

# MediaShrink Studio — UX-Hardening Test Results
**Execution Date:** 2026-11-16  
**Environment:** Linux container (Node v22.23.2, Chromium Headless Shell 1247, Vite 8.3.0, TypeScript 7.0.2)

---

## 1. Automated Command Results Summary

| Check | Command | Outcome | Coverage |
|---|---|---|---|
| TypeScript Lint (Renderer + Electron) | `npm run lint` (`lint_applet`) | **PASS** | `tsc --noEmit` + `tsc -p tsconfig.electron.json --noEmit` — 0 errors |
| Production Build | `npm run build` (`compile_applet`) | **PASS** | `dist/` renderer bundle + local `.woff2`/`.woff` fonts + Meta CSP + `dist-electron/` CJS |
| S-01 Security & IPC Suite | `npm run test:s01` | **7 / 7 PASS** | Strict CSP without Google Fonts, bundled `.woff2` count check, IPC whitelist & sender checks |
| UX-Hardening Automated Suite | `npm run test:ux` | **6 / 6 PASS** | `UX-01` `<bdi>`, `UX-02` thresholds, `UX-03` AR/EN regex scan, `UX-04` layout classes, `UX-05` CSP/HTML, `UX-06` state helpers, `UX-07-A`, `WIN-DRAG-01` |
| Headless Chromium Live & Offline Audit | `node tests/ux-browser-audit.mjs` | **PASS** | `1080×680`, `1366×768`, `1440×900` AR/EN, `dist/` offline CSP route blocking, font verification, screenshot capture |

---

## 2. Live Browser Metrics Across Target Desktop Viewports

| Viewport & Screen | Locale | Sidebar Width (`px`) | Doc `scrollW / clientW` | Doc `scrollH / clientH` | Pro Card Bottom (`px`) | Optimizer Table `scrollW / clientW` | Console / Page / External Errors |
|---|---|---:|---:|---:|---:|---:|---:|
| `1080×680` Dashboard | `ar` (RTL) | `72` | `1080 / 1080` | `680 / 680` | `680` (Fits) | — | `0` |
| `1080×680` Image Optimizer | `ar` (RTL) | `72` | `1080 / 1080` | `680 / 680` | `680` (Fits) | `958 / 958` (0 overflow) | `0` |
| `1366×768` Image Optimizer | `ar` (RTL) | `240` | `1366 / 1366` | `768 / 768` | `768` (Fits) | `710 / 710` (0 overflow) | `0` |
| `1366×768` Image Optimizer | `en` (LTR) | `240` | `1366 / 1366` | `768 / 768` | `768` (Fits) | `710 / 710` (0 overflow) | `0` |
| `1440×900` ZIP Processor | `ar` (RTL) | `240` | `1440 / 1440` | `900 / 900` | `900` (Fits) | — | `0` |
| `1440×900` Processing Queue | `ar` (RTL) | `240` | `1440 / 1440` | `900 / 900` | `900` (Fits) | — | `0` |
| `1440×900` Results & Compare | `ar` (RTL) | `240` | `1440 / 1440` | `900 / 900` | `900` (Fits) | — | `0` |
| `1440×900` Download Center | `ar` (RTL) | `240` | `1440 / 1440` | `900 / 900` | `900` (Fits) | — | `0` |

---

## 3. Offline Font & Functional Assertions (`UX-05`, `UX-06`, `UX-07-A`)

- **Offline `dist/` Verification (`127.0.0.1` + route abort on all external URLs):**
  - Blocked external requests attempted: `0`
  - Loaded font faces via `document.fonts`: `IBM Plex Sans Arabic:400/500/600`, `JetBrains Mono:400/500` (and `Inter` verified loaded when switched to EN).
  - CSP violations / console errors: `0`
- **Image Optimizer Input State (`UX-06`):**
  - Pre-execution table contains zero `'أُبقي الأصل'` or `'Kept Original'` badges (`ready` shown on all 4 valid files, `failed` on corrupted sample).
  - Counters displayed cleanly: `مقبولة: 4`, `مرفوضة/تالفة: 1`; CTA displays `معاينة تحسين (4) صور صالحة`.
  - Removing all 4 valid files leaves only `corrupted-supplier-photo.jpg`, disabling the primary CTA (`disabled === true`).
- **Recovery Banner (`UX-07-A`):**
  - Navigating to `Processing Queue` on fresh startup shows zero interrupted-session recovery banner.

---

## 4. Captured Visual Verification Artifacts (`/planning/phase-3/assets/`)
- `01-dashboard-ar-1080x680.png`
- `02-optimizer-ar-1080x680.png`
- `03-optimizer-ar-1366x768.png`
- `04-optimizer-en-1366x768.png`
- `05-zip-ar-1440x900.png`
- `06-queue-ar-1440x900.png`
- `07-results-ar-1440x900.png`
- `08-downloads-ar-1440x900.png`

Visual comparison against `/planning/phase-2.5/assets/` confirms full preservation of Midnight Navy / Electric Blue / Electric Violet surfaces, typography hierarchy, comparison viewer geometry, and desktop shell framing while resolving all RTL filename jump, clipping, table overflow, and mixed-language leaks.

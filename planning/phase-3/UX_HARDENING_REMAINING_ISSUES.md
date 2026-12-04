# MediaShrink Studio — UX-Hardening Remaining Issues & Explicit Status Ledger
**Date:** 2026-11-16

---

## 1. Categorized Item Status

### Implemented & Verified
- **`UX-01`**: Arabic RTL filename & path isolation (`<bdi dir="ltr">` + `text-start` + `th`/`td` alignment parity) verified across Optimizer, ZIP Processor, Results, Downloads, and Queue.
- **`UX-02`**: Sidebar auto-collapse below `1140px` (`72px`) and responsive Image Optimizer grid/table verified at `1080×680`, `1366×768`, and `1440×900` with zero horizontal table overflow.
- **`UX-03`**: Bilingual AR/EN sample data & UI dictionary purity verified via unit tests and live EN/AR DOM scans.
- **`UX-04`**: Full-viewport `h-screen` layout lock, internal `<main>` scroll confinement, and non-clipped bottom `Pro` card verified at `680px`, `768px`, and `900px` heights.
- **`UX-05`**: Local OFL-1.1 Fontsource bundling + strict offline CSP verified with `dist/` static serving and external URL blocking.
- **`UX-06`**: Honest pre-execution Image Optimizer state separation (`ready` vs `failed`), valid count CTA gating, and transparent simulation labeling verified.
- **`UX-07-A`**: Interrupted-session recovery banner defaulted to `false` on initial startup verified.

### Implemented but Not Fully Verified
- **`WIN-DRAG-01`** *(Frameless Electron Window Dragging)*:
  - `.ms-app-drag` (`-webkit-app-region: drag`) and `.ms-app-no-drag` (`-webkit-app-region: no-drag`) classes and built CSS declarations are verified in `dist/assets/*.css` and active DOM/header/buttons.
  - **Gap:** Native Windows mouse-drag and caption-button interaction inside a frameless `BrowserWindow` cannot be executed inside vanilla headless Chromium or this headless Linux container (missing `libgtk-3.so.0` for Electron GUI). Must be verified interactively during native Windows Electron launch.

### Blocked (Container Runtime Limitation)
- **Live Native Windows Electron GUI Launch (`npm run dev:electron` / `electron . --smoke-test`)**:
  - **Cause:** Headless Linux container lacks `libgtk-3.so.0` and Windows desktop window manager (same container limitation recorded in `S01_REMAINING_ISSUES.md`).

### Deferred (Out of UX-Hardening Scope — Targeted for Subsequent Slices)
- **`UX-07-B`**: Real persistent SQLite queue state & interrupted-session recovery banner (deferred to SQLite/Queue integration slice).
- **Real Image & ZIP Processing (`S-02+`)**: Replacing interactive sample simulation with native `sharp` / `better-sqlite3` / streaming ZIP pipelines, actual file pickers via scoped Electron IPC dialogs, and Explorer reveal actions (`UX-08..UX-14` backlog items remain outside Pre-Vertical-Slice UX-Hardening scope).

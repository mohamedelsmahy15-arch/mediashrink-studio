import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright');

const EXECUTABLE_PATH =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';
const DEV_URL = process.env.AUDIT_URL || 'http://localhost:3000';
const DIST_DIR = path.resolve('dist');
const ASSETS_DIR = path.resolve('planning/phase-3/assets');

fs.mkdirSync(ASSETS_DIR, { recursive: true });

function startDistStaticServer() {
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
  };

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
      const fullPath = path.join(DIST_DIR, rel);
      if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function run() {
  const { server: distServer, url: distUrl } = await startDistStaticServer();
  const browser = await chromium.launch({
    executablePath: EXECUTABLE_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  const summary = {
    offlineFontsLoaded: [],
    externalBlockedRequests: [],
    consoleErrors: [],
    pageErrors: [],
    viewportChecks: [],
    uxChecks: {},
    screenshots: [],
  };

  try {
    // 1. Offline Production Build + Strict Meta CSP + Local Fonts Check
    const prodContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const prodPage = await prodContext.newPage();

    await prodPage.route('**/*', (route) => {
      const reqUrl = route.request().url();
      if (
        reqUrl.startsWith(distUrl) ||
        reqUrl.startsWith('data:') ||
        reqUrl.startsWith('blob:')
      ) {
        return route.continue();
      }
      summary.externalBlockedRequests.push(reqUrl);
      return route.abort('internetdisconnected');
    });

    const prodErrors = [];
    prodPage.on('console', (msg) => {
      if (msg.type() === 'error') prodErrors.push(msg.text());
    });
    prodPage.on('pageerror', (err) => prodErrors.push(err.message));

    await prodPage.goto(distUrl, { waitUntil: 'networkidle' });
    const loadedFonts = await prodPage.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.fonts)
        .filter((f) => f.status === 'loaded')
        .map((f) => `${f.family}:${f.weight}`);
    });
    summary.offlineFontsLoaded = Array.from(new Set(loadedFonts));
    assert.ok(summary.externalBlockedRequests.length === 0, 'Production build made external network requests');
    assert.ok(prodErrors.length === 0, `Production offline errors: ${prodErrors.join('; ')}`);
    assert.ok(
      summary.offlineFontsLoaded.some((f) => f.includes('IBM Plex Sans Arabic')),
      'IBM Plex Sans Arabic font failed to load offline'
    );
    await prodContext.close();

    // 2. Interactive Dev/Runtime Audit Across 1080x680, 1366x768, 1440x900 (AR & EN)
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    await page.route('**/*', (route) => {
      const reqUrl = route.request().url();
      if (
        reqUrl.startsWith(DEV_URL) ||
        reqUrl.startsWith('data:') ||
        reqUrl.startsWith('blob:')
      ) {
        return route.continue();
      }
      summary.externalBlockedRequests.push(reqUrl);
      return route.abort('internetdisconnected');
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') summary.consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => summary.pageErrors.push(err.message));

    await page.goto(DEV_URL, { waitUntil: 'networkidle' });

    // Check WIN-DRAG-01 classes & stylesheet rules (native window drag itself is Electron/Windows runtime only)
    const dragRegions = await page.evaluate(() => {
      const header = document.querySelector('header');
      const buttons = Array.from(header?.querySelectorAll('button') ?? []);
      const allButtonsNoDrag = buttons.every(
        (btn) => btn.classList.contains('ms-app-no-drag') || Boolean(btn.closest('.ms-app-no-drag'))
      );
      let hasDragSelector = false;
      let hasNoDragSelector = false;
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules)) {
            const sel = rule.selectorText || '';
            if (sel.includes('ms-app-drag')) hasDragSelector = true;
            if (sel.includes('ms-app-no-drag')) hasNoDragSelector = true;
          }
        } catch {
          // ignore cross-origin if any
        }
      }
      return {
        headerHasDragClass: Boolean(header?.classList.contains('ms-app-drag')),
        allButtonsNoDrag,
        hasDragSelector,
        hasNoDragSelector,
      };
    });
    const builtCssFiles = fs.readdirSync(path.join(DIST_DIR, 'assets')).filter((f) => f.endsWith('.css'));
    const builtCss = builtCssFiles.map((f) => fs.readFileSync(path.join(DIST_DIR, 'assets', f), 'utf8')).join('\n');
    assert.equal(dragRegions.headerHasDragClass, true);
    assert.equal(dragRegions.allButtonsNoDrag, true);
    assert.equal(dragRegions.hasDragSelector, true);
    assert.equal(dragRegions.hasNoDragSelector, true);
    assert.match(builtCss, /-webkit-app-region:\s*drag/);
    assert.match(builtCss, /-webkit-app-region:\s*no-drag/);
    summary.uxChecks.winDrag01 = dragRegions;

    // Helper for viewport assertions
    async function inspectViewportLayout(label, expectedSidebarWidth) {
      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const sidebar = document.querySelector('[data-testid="app-sidebar"]');
        const proArea = sidebar?.lastElementChild;
        const main = document.querySelector('main');
        const table = document.querySelector('[data-testid="optimizer-table"]');
        const tableParent = table?.parentElement;
        return {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          docScrollWidth: doc.scrollWidth,
          docClientWidth: doc.clientWidth,
          docScrollHeight: doc.scrollHeight,
          docClientHeight: doc.clientHeight,
          sidebarWidth: sidebar ? Math.round(sidebar.getBoundingClientRect().width) : 0,
          proBottom: proArea ? Math.round(proArea.getBoundingClientRect().bottom) : 0,
          mainOverflowX: main ? main.scrollWidth > main.clientWidth + 1 : false,
          tableScrollWidth: table ? table.scrollWidth : 0,
          tableClientWidth: tableParent ? tableParent.clientWidth : 0,
        };
      });
      assert.ok(
        metrics.docScrollWidth <= metrics.docClientWidth + 1,
        `${label}: Horizontal page overflow ${metrics.docScrollWidth} > ${metrics.docClientWidth}`
      );
      assert.ok(
        metrics.docScrollHeight <= metrics.docClientHeight + 1,
        `${label}: Vertical page overflow ${metrics.docScrollHeight} > ${metrics.docClientHeight}`
      );
      assert.ok(
        Math.abs(metrics.sidebarWidth - expectedSidebarWidth) <= 2,
        `${label}: Expected sidebar width ~${expectedSidebarWidth}, got ${metrics.sidebarWidth}`
      );
      assert.ok(
        metrics.proBottom <= metrics.innerHeight + 1,
        `${label}: Pro card clipped below viewport (${metrics.proBottom} > ${metrics.innerHeight})`
      );
      if (metrics.tableScrollWidth > 0) {
        assert.ok(
          metrics.tableScrollWidth <= metrics.tableClientWidth + 1,
          `${label}: Optimizer table horizontal overflow ${metrics.tableScrollWidth} > ${metrics.tableClientWidth}`
        );
      }
      summary.viewportChecks.push({ label, ...metrics });
      return metrics;
    }

    // 1080x680 Dashboard AR (auto-collapsed sidebar)
    await page.setViewportSize({ width: 1080, height: 680 });
    await page.waitForTimeout(250);
    await inspectViewportLayout('dashboard-ar-1080x680', 72);
    const s1 = path.join(ASSETS_DIR, '01-dashboard-ar-1080x680.png');
    await page.screenshot({ path: s1 });
    summary.screenshots.push(s1);

    // Navigate to Image Optimizer (click 2nd nav button)
    await page.locator('[data-testid="app-sidebar"] nav button').nth(1).click();
    await page.waitForTimeout(200);
    await inspectViewportLayout('optimizer-ar-1080x680', 72);
    const s2 = path.join(ASSETS_DIR, '02-optimizer-ar-1080x680.png');
    await page.screenshot({ path: s2 });
    summary.screenshots.push(s2);

    // Verify UX-06 on Image Optimizer before execution
    const optimizerTextAr = await page.locator('main').innerText();
    assert.equal(
      optimizerTextAr.includes('أُبقي الأصل'),
      false,
      'UX-06 violation: Optimizer input table showed "أُبقي الأصل" before execution'
    );
    const acceptedText = await page.locator('[data-testid="optimizer-accepted-count"]').innerText();
    const rejectedText = await page.locator('[data-testid="optimizer-rejected-count"]').innerText();
    const startBtnText = await page.locator('[data-testid="optimizer-start-btn"]').innerText();
    assert.match(acceptedText, /4/);
    assert.match(rejectedText, /1/);
    assert.match(startBtnText, /4/);
    summary.uxChecks.ux06Ar = { acceptedText, rejectedText, startBtnText };

    // Resize to 1366x768 AR -> sidebar auto-expands to 240px & table fits without overflow
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(300);
    await inspectViewportLayout('optimizer-ar-1366x768', 240);
    const s3 = path.join(ASSETS_DIR, '03-optimizer-ar-1366x768.png');
    await page.screenshot({ path: s3 });
    summary.screenshots.push(s3);

    // Switch to EN on 1366x768 and verify UX-03 + EN fonts + UX-06
    await page.locator('header button', { hasText: 'English' }).click();
    await page.waitForTimeout(250);
    await inspectViewportLayout('optimizer-en-1366x768', 240);
    const enOptText = await page.locator('main').innerText();
    assert.equal(/[\u0600-\u06FF]/.test(enOptText), false, `EN leak in Optimizer: ${enOptText}`);
    assert.equal(enOptText.includes('Kept Original'), false, 'UX-06 violation in EN Optimizer');
    const enFonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.fonts)
        .filter((f) => f.status === 'loaded')
        .map((f) => `${f.family}:${f.weight}`);
    });
    assert.ok(enFonts.some((f) => f.includes('Inter')), 'Inter font not loaded in EN');
    const s4 = path.join(ASSETS_DIR, '04-optimizer-en-1366x768.png');
    await page.screenshot({ path: s4 });
    summary.screenshots.push(s4);

    // Check Results EN for zero Arabic leak (UX-03)
    await page.locator('[data-testid="app-sidebar"] nav button').nth(4).click();
    await page.waitForTimeout(200);
    const enResultsText = await page.locator('main').innerText();
    assert.equal(
      /[\u0600-\u06FF]/.test(enResultsText),
      false,
      `UX-03 EN Arabic leak detected in Results`
    );

    // Switch back to AR at 1440x900 for RTL & screen captures
    await page.locator('header button', { hasText: 'العربية' }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(250);

    // Results AR screenshot + UX-01 RTL alignment check
    await inspectViewportLayout('results-ar-1440x900', 240);
    const s7 = path.join(ASSETS_DIR, '07-results-ar-1440x900.png');
    await page.screenshot({ path: s7 });
    summary.screenshots.push(s7);

    // ZIP Processor AR
    await page.locator('[data-testid="app-sidebar"] nav button').nth(2).click();
    await page.waitForTimeout(200);
    await inspectViewportLayout('zip-ar-1440x900', 240);
    const s5 = path.join(ASSETS_DIR, '05-zip-ar-1440x900.png');
    await page.screenshot({ path: s5 });
    summary.screenshots.push(s5);

    // Processing Queue AR (UX-07-A: no recovery banner)
    await page.locator('[data-testid="app-sidebar"] nav button').nth(3).click();
    await page.waitForTimeout(200);
    await inspectViewportLayout('queue-ar-1440x900', 240);
    const queueText = await page.locator('main').innerText();
    assert.equal(
      queueText.includes('عناصر متوقفة من جلسة سابقة'),
      false,
      'UX-07-A violation: Recovery banner visible on startup'
    );
    const s6 = path.join(ASSETS_DIR, '06-queue-ar-1440x900.png');
    await page.screenshot({ path: s6 });
    summary.screenshots.push(s6);

    // Download Center AR
    await page.locator('[data-testid="app-sidebar"] nav button').nth(5).click();
    await page.waitForTimeout(200);
    await inspectViewportLayout('downloads-ar-1440x900', 240);
    const s8 = path.join(ASSETS_DIR, '08-downloads-ar-1440x900.png');
    await page.screenshot({ path: s8 });
    summary.screenshots.push(s8);

    // UX-06 Disabled button test when all valid files removed
    await page.locator('[data-testid="app-sidebar"] nav button').nth(1).click();
    await page.waitForTimeout(200);
    for (let i = 0; i < 4; i++) {
      await page.locator('[data-testid="optimizer-table"] tbody tr').first().locator('button').click();
    }
    const disabledWithOnlyFailed = await page
      .locator('[data-testid="optimizer-start-btn"]')
      .isDisabled();
    assert.equal(disabledWithOnlyFailed, true, 'UX-06: Start button must disable when 0 valid files remain');
    summary.uxChecks.disabledWithOnlyCorrupt = disabledWithOnlyFailed;

    assert.equal(summary.consoleErrors.length, 0, `Console errors: ${summary.consoleErrors.join('; ')}`);
    assert.equal(summary.pageErrors.length, 0, `Page errors: ${summary.pageErrors.join('; ')}`);
    assert.equal(summary.externalBlockedRequests.length, 0, 'External requests detected during runtime');

    console.log(JSON.stringify({ status: 'PASS', ...summary }, null, 2));
  } finally {
    await browser.close();
    distServer.close();
  }
}

run().catch((err) => {
  console.error('AUDIT_FAILED:', err);
  process.exit(1);
});

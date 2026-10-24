import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const root = 'apps/miniprogram/';
const css = async file => (await readFile(root + file, 'utf8')).replace(/@import\s+[^;]+;/g, '')
  .replace(/\bpage\s*\{/g, ':root {').replace(/([\d.]+)rpx/g, (_, n) => `${Number(n) / 2}px`);
const base = await css('app.wxss');
const shared = await css('styles/order-state.wxss') + await css('styles/buttons.wxss');
const contexts = [
  ['store-component', 'components/order-center/index.wxss', 'state order-state order-state-pending'],
  ['supplier', 'pages/supplier/index.wxss', 'status order-state order-state-pending'],
  ['store-request', 'pages/store/index.wxss', 'status-label status-warn'],
  ['purchaser', 'pages/purchaser/index.wxss', 'status order-state order-state-pending'],
  ['region', 'pages/region/index.wxss', 'status order-state order-state-pending'],
  ['reports', 'pages/reports/index.wxss', 'status order-state order-state-pending'],
];
const output = '/tmp/procurex-list-style-evidence';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  for (const width of [320, 375, 430]) {
    let expected;
    for (const [name, file, className] of contexts) {
      const page = await browser.newPage({ viewport: { width, height: 700 } });
      try {
        await page.setContent(`<style>${base}${shared}${await css(file)}
          body {margin:0;padding:16px;background:#f4f5f5;font-family:Arial,sans-serif}
          section {padding:16px;background:white;margin-bottom:16px;border-radius:4px}
          h3 {margin:0 0 16px;font-size:16px} .fixture-row {display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:16px}
          .fixture-actions {display:flex;gap:12px} .fixture-actions button {flex:1;min-width:0;border:0}
        </style><section><h3>${name}</h3><div class="fixture-row"><span>供应商6</span><span id="badge" class="${className}">待门店确认异常</span></div>
          <div class="fixture-row"><span>待核对收货</span><span class="order-state order-state-progress">待收货</span></div>
          <div class="fixture-row"><span>异常处理</span><span class="order-state order-state-danger">待供应商处理</span></div>
          <div class="fixture-actions"><button class="secondary">查看详情</button><button class="primary">确认收货</button></div></section>`);
        const styles = await page.evaluate(() => {
          const badge = getComputedStyle(document.querySelector('#badge'));
          const button = getComputedStyle(document.querySelector('button.primary'));
          return { color: badge.color, background: badge.backgroundColor, padding: badge.padding, font: badge.fontSize, radius: badge.borderRadius,
            buttonHeight: button.height, buttonRadius: button.borderRadius, alignment: button.alignItems, justification: button.justifyContent };
        });
        expected ??= styles;
        assert.deepEqual(styles, expected, `${name} must match shared list styles at ${width}`);
        assert.notEqual(styles.background, 'rgba(0, 0, 0, 0)');
        assert.equal(styles.alignment, 'center');
        assert.equal(styles.justification, 'center');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.screenshot({ path: `${output}/${name}-${width}.png` });
      } finally { await page.close(); }
    }
  }
  console.log(`PASS: shared badge/button computed styles across six contexts at 320/375/430px. CSS fixtures, not native WeChat acceptance. Screenshots: ${output}`);
} finally { await browser.close(); }

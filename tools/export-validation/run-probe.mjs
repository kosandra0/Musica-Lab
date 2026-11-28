// usage: PLAYWRIGHT_CORE_DIR=<dir with node_modules/playwright-core> node run-probe.mjs <url.txt> <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
// PLAYWRIGHT_CORE_DIR: folder that contains node_modules/playwright-core (for example an npx cache entry). Nothing is installed.
const require = createRequire((process.env.PLAYWRIGHT_CORE_DIR ?? process.cwd()) + '/');
const { chromium } = require('playwright-core');
const url = readFileSync(process.argv[2], 'utf8');
let browser;
try { browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); }
catch (e) { console.error('msedge launch failed:', String(e).slice(0, 200)); browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); }
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
page.on('pageerror', e => console.error('PAGEERROR', e.message));
await page.goto(url, { waitUntil: 'load', timeout: 180000 });
await page.waitForFunction(() => window.__results !== undefined, null, { timeout: 180000 });
const r = await page.evaluate(() => window.__results);
writeFileSync(process.argv[3], JSON.stringify(r));
console.log(JSON.stringify({ ok: r.ok, error: r.error, limits: r.limits, probes: r.probes && Object.keys(r.probes).length, frames: r.samples && r.samples.length, probe60: r.probes?.[60] }));
await browser.close();

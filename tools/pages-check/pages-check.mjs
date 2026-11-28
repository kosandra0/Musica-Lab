// Local check of the GitHub Pages build WITHOUT deploying: serves apps/web/dist under a repository sub-path (like
// https://<owner>.github.io/<repo>/), opens it in headless Edge, waits for the service worker, then goes OFFLINE and reloads.
// Also imports a MIDI file through the page's file input and exports MIDI, offline.
// usage: PLAYWRIGHT_CORE_DIR=<folder containing node_modules/playwright-core> node tools/pages-check/pages-check.mjs [subpath] [midi]
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { createRequire } from 'node:module';

const SUB = (process.argv[2] ?? '/Musica-Lab/').replace(/\/?$/, '/');
const MIDI = resolve(process.argv[3] ?? 'tests/fixtures/scale.mid');
const DIST = resolve('apps/web/dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.sf3': 'application/octet-stream', '.md': 'text/markdown', '.csv': 'text/csv', '.wasm': 'application/wasm' };
const requests = [];
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x'); requests.push(url.pathname);
  if (!url.pathname.startsWith(SUB)) { res.writeHead(404); res.end('outside the site'); return; }
  let p = join(DIST, decodeURIComponent(url.pathname.slice(SUB.length)));
  if (!p.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!existsSync(p)) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(p)] ?? 'application/octet-stream' }); res.end(readFileSync(p));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}${SUB}`;
const require = createRequire((process.env.PLAYWRIGHT_CORE_DIR ?? process.cwd()) + '/');
const { chromium } = require('playwright-core');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const out = { base };
try {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const external = []; page.on('request', r => { const u = new URL(r.url()); if (u.host !== new URL(base).host && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) external.push(r.url()); });
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller !== null || document.readyState === 'complete', null, { timeout: 20000 });
  out.swReady = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; await new Promise(res => setTimeout(res, 1500)); return { scope: r.scope, active: !!r.active, caches: await caches.keys() }; });
  await page.reload({ waitUntil: 'load' }); // now controlled by the service worker
  out.title = await page.title();
  out.online = { text: (await page.locator('body').innerText()).slice(0, 160).replace(/\n/g, ' | ') };
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const body = await page.locator('body').innerText();
  out.offline = { reloaded: body.includes('Musica-Lab'), statusChip: /Offline/.test(body), text: body.slice(0, 160).replace(/\n/g, ' | ') };
  // import a MIDI file and export MIDI while offline
  await page.keyboard.press('Alt+6'); await page.waitForTimeout(600);
  const input = page.locator('input[type=file][accept*=".mid"]').first();
  await input.setInputFiles(MIDI); await page.waitForTimeout(1500);
  out.offline.afterImport = (await page.locator('body').innerText()).match(/(\d[\d,]*) notes?/)?.[0] ?? '(no note count shown)';
  const exportBtn = page.getByRole('button', { name: /^MIDI$|Export MIDI|Save MIDI/ }).first();
  if (await exportBtn.count()) { const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), exportBtn.click()]); out.offline.midiExport = { file: dl.suggestedFilename(), bytes: (await (await dl.createReadStream()).toArray()).reduce((s, b) => s + b.length, 0) }; }
  else out.offline.midiExport = 'export button not found on this page';
  out.externalRequests = [...new Set(external)];
  out.errors = errors.slice(0, 5);
} finally { await browser.close(); server.close(); }
out.served = requests.length; out.outsideSubpath = requests.filter(p => !p.startsWith(SUB));
console.log(JSON.stringify(out, null, 2));

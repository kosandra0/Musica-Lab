// Runs a list of exports through the REAL Video Renderer UI of the Tauri window and writes the used settings for validation.
// PROCEDURE (manual, Windows): 1) build a TEST app whose window has the DevTools port, e.g. create a JSON file
//   {"app":{"windows":[{"title":"Musica-Lab","width":1280,"height":800,"additionalBrowserArgs":"--remote-debugging-port=9223 --autoplay-policy=no-user-gesture-required"}]}}
//   and run `npx tauri build --debug --no-bundle --config <that file>` in apps/desktop (never ship that config);
//   2) start the exe with ffmpeg on PATH; 3) set VIDEOS to your Videos folder and run this script;
//   4) generate key positions with make-probe-url.mjs + run-probe.mjs (needs `npx vite` in apps/web running);
//   5) run: CASES_FILE=cases.json VIDEOS=... SCRATCH=... TEMP=... npx vitest run packages/render/tests/desktop-export.validate.test.ts
// The exports are written to Videos\Musica-Lab: delete them afterwards.
// usage: node tauri-run.mjs <midi> '<json list of {engine,res,fps,name,q3d?,shadows?,timeoutSec?,breakGl?,cancelAfterFrame?}>'
import { readFileSync, readdirSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const VIDEOS = join(process.env.VIDEOS, 'Musica-Lab');
const MID = readFileSync(process.argv[2]).toString('base64');
const RUNS = JSON.parse(process.argv[3].startsWith('@') ? readFileSync(process.argv[3].slice(1), 'utf8') : process.argv[3]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const list = () => (existsSync(VIDEOS) ? readdirSync(VIDEOS).sort().map(n => `${n} (${statSync(join(VIDEOS, n)).size} B)`) : []);
const page = (await (await fetch('http://127.0.0.1:9223/json')).json()).find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); const errors = [];
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 220) ?? 'exception'); };
const send = (method, params = {}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async x => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
const waitFor = async (x, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(x)) return true; await sleep(250); } return false; };
const clickBtn = t => ev(`(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(t)} && !x.disabled); if(!b) return false; b.click(); return true; })()`);
const setSelect = (label, value) => ev(`(() => { const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()===${JSON.stringify(label)}); const s=l&&document.getElementById(l.htmlFor); if(!s) return false; const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(s,${JSON.stringify(value)}); s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
const setName = v => ev(`(() => { const i=document.querySelector('.page input[type=text]'); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(i,${JSON.stringify(v)}); i.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
const jobText = () => ev(`document.querySelector('[role=status][aria-live=polite]')?.innerText ?? ''`);
await send('Runtime.enable');
const out = { before: list(), runs: [] };

await ev(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'6',altKey:true,bubbles:true}))`); await sleep(900);
out.imported = await ev(`(async () => { const bin=atob(${JSON.stringify(MID)}); const u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); const f=new File([u],'export-full.mid',{type:'audio/midi'}); const dt=new DataTransfer(); dt.items.add(f); const inp=document.querySelector('input[type=file]'); if(!inp) return 'no-file-input'; inp.files=dt.files; inp.dispatchEvent(new Event('change',{bubbles:true})); return !!inp; })()`);
if (out.imported === 'no-file-input') {
  // The desktop app opens files through the native Windows dialog: press "Import MIDI file" and fill that dialog (APP_PID = the validation app).
  if (!process.env.APP_PID) throw new Error('Set APP_PID (process id of the validation app) so the native Open dialog can be filled.');
  await clickBtn('Import MIDI file');
  const { execFileSync } = await import('node:child_process');
  const script = new URL('./fill-open-dialog.ps1', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  out.imported = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', decodeURIComponent(script), '-Path', resolve(process.argv[2]), '-ProcessId', process.env.APP_PID], { encoding: 'utf8' }).trim();
  await sleep(2500);
  out.notesAfterImport = await ev(`document.body.innerText.match(/(\\d[\\d,]*) notes?/)?.[0] ?? ''`);
}
await sleep(800);
await ev(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'5',altKey:true,bubbles:true}))`); await sleep(900);

for (const run of RUNS) {
  const rec = { ...run };
  const resVal = String(run.res);
  await setSelect('Resolution', resVal);
  await clickBtn(String(run.fps));
  await clickBtn(run.engine === '3d' ? '3D Perspective' : '2D Classic');
  if (run.engine === '3d') { if (run.q3d) await setSelect('3D rendering quality', run.q3d); if (run.shadows) await setSelect('Shadows', run.shadows); }
  await setName(run.name);
  if (run.breakGl) await ev(`(() => { if (!window.__origGetContext) { window.__origGetContext = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(t, ...a) { if (/webgl/.test(t)) return null; return window.__origGetContext.call(this, t, ...a); }; } return true; })()`);
  const t0 = Date.now();
  rec.started = await clickBtn('Render video');
  if (run.cancelAfterFrame) {
    rec.reached = await waitFor(`(() => { const m=/Frame (\\d+) \\//.exec(document.querySelector('[role=status][aria-live=polite]')?.innerText ?? ''); return m && Number(m[1])>=${run.cancelAfterFrame}; })()`, 120000);
    rec.mid = await jobText(); rec.cancelClicked = await clickBtn('Cancel render');
    rec.ended = await waitFor(`/Cancelled/.test(document.querySelector('[role=status][aria-live=polite]')?.innerText ?? '')`, 30000);
  } else {
    rec.ended = await waitFor(`/(Finished|Failed|Cancelled)/.test(document.querySelector('[role=status][aria-live=polite]')?.innerText ?? '')`, (run.timeoutSec ?? 300) * 1000);
  }
  rec.wallSec = +((Date.now() - t0) / 1000).toFixed(1);
  rec.text = await jobText();
  if (run.breakGl) await ev(`(() => { HTMLCanvasElement.prototype.getContext = window.__origGetContext; window.__origGetContext = undefined; return true; })()`);
  if (!rec.ended) { rec.timedOut = true; await clickBtn('Cancel render'); await waitFor(`/(Cancelled|Finished|Failed)/.test(document.querySelector('[role=status][aria-live=polite]')?.innerText ?? '')`, 60000); }
  await clickBtn('Dismiss'); await sleep(300);
  rec.files = list();
  out.runs.push(rec);
  console.error(`done: ${run.name} -> ${rec.text.split('\n').slice(2, 6).join(' | ')} (${rec.wallSec}s)`);
}
out.stored = await ev(`(() => { const s=JSON.parse(localStorage.getItem('musica-lab.settings.v1')||'{}'); return { viz: s.viz, viz2d: s.viz2d }; })()`);
writeFileSync(join(process.env.TEMP, 'export-used-settings.json'), JSON.stringify(out.stored));
out.errors = errors.slice(0, 6);
console.log(JSON.stringify(out, null, 2));
ws.close();

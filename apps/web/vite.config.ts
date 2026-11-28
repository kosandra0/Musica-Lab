import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** After the build, stamp the service worker with a build id and the exact list of emitted files. */
function precachePlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'musica-lab-precache',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const walk = (d: string): string[] => readdirSync(d).flatMap(f => {
        const p = join(d, f);
        return statSync(p).isDirectory() ? walk(p) : [p];
      });
      const files = walk(outDir).map(f => relative(outDir, f).split(sep).join('/')).filter(f => f !== 'service-worker.js' && !f.startsWith('soundfonts/')); // the sound bank has its own long-lived cache (see service-worker.js)
      const list = ['./', ...files.map(f => './' + f)];
      const id = Date.now().toString(36);
      const sw = join(outDir, 'service-worker.js');
      writeFileSync(sw, readFileSync(sw, 'utf8').replace('__BUILD_ID__', id).replace('__PRECACHE__', JSON.stringify(list)));
    },
  };
}

// base './' keeps the build relocatable for GitHub Pages project sites.
export default defineConfig({
  base: './',
  plugins: [react(), precachePlugin()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173 },
});

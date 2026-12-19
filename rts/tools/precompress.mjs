// After `vite build`: write a .gz beside every text file in dist/ so the server never compresses
// at run time (compressing the 45 MB of models blocked it for seconds on a small instance).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../dist');
const TEXT = /\.(html|js|css|json|svg)$/;
let n = 0, raw = 0, gz = 0;
(function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) { walk(p); continue; }
    if (!TEXT.test(f)) continue;
    const data = fs.readFileSync(p);
    const out = zlib.gzipSync(data, { level: 9 });
    fs.writeFileSync(p + '.gz', out);
    n++; raw += data.length; gz += out.length;
  }
})(DIST);
console.log(`precompressed ${n} files: ${(raw / 1e6).toFixed(1)} MB -> ${(gz / 1e6).toFixed(1)} MB`);

// Imports every source file with plain Node. Test runners (vitest) hide a missing named export as "undefined",
// but Node refuses to start; this catches that class of mistake before deployment.   Run: npm run check:imports
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
  });

let failed = 0;
for (const file of walk(src).filter((f) => !f.endsWith(`${path.sep}server.js`))) {
  try {
    await import(pathToFileURL(file).href);
  } catch (err) {
    failed += 1;
    console.error(`${path.relative(src, file)}: ${String(err.message).split('\n')[0]}`);
  }
}
console.log(failed ? `${failed} file(s) failed to import` : 'All source files import cleanly.');
process.exit(failed ? 1 : 0);

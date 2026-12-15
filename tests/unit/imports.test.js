import { execFileSync } from 'node:child_process';
import { it, expect } from 'vitest';

it('every source file imports under plain Node (no missing named exports)', () => {
  const out = execFileSync(process.execPath, ['scripts/check-imports.js'], {
    encoding: 'utf8',
    env: { ...process.env },
  });
  expect(out).toContain('import cleanly');
}, 60000);

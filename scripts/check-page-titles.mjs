import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const files = [
  'index.html', 'landing/index.html',
  '▶ Open DualDraft.html', '.build/▶ Open DualDraft.html', 'dist/index.html', 'dist/app/index.html',
  'dist/app/▶ Open DualDraft.html', 'dist/app/DualDraft.html',
];
let seen = 0;
for (const file of files) {
  if (!existsSync(file)) continue;
  const title = readFileSync(file, 'utf8').match(/<title>([^<]*)<\/title>/i)?.[1];
  assert.equal(title, 'DualDraft', `${file}: page title`);
  seen++;
}
assert.ok(seen >= 2, 'expected at least the app and landing titles');
console.log('PASS: all present source and published page titles are DualDraft');

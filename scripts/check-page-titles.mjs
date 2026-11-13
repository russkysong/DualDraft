import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const file of [
  'index.html', 'landing/index.html',
  '▶ Open DualDraft.html', 'dist/index.html', 'dist/app/index.html',
  'dist/app/▶ Open DualDraft.html', 'dist/app/DualDraft.html',
]) {
  const title = readFileSync(file, 'utf8').match(/<title>([^<]*)<\/title>/i)?.[1];
  assert.equal(title, 'DualDraft', `${file}: page title`);
}
console.log('PASS: all source and published page titles are DualDraft');

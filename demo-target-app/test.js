import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const markerPath = resolve('.marker');

let state = 'fail';
try {
  state = readFileSync(markerPath, 'utf8').trim();
} catch {}

if (state === 'fail') {
  writeFileSync(markerPath, 'pass', 'utf8');
  console.error('Test failed intentionally');
  process.exit(1);
} else {
  writeFileSync(markerPath, 'fail', 'utf8');
  console.log('Test passed');
  process.exit(0);
}

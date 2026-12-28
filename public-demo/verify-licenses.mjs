// Verify license texts and unmodified redistribution of Unkernel files in dist/.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import assert from 'node:assert/strict';

const guestRoot = 'node_modules/unkernel';
const guestDestination = 'dist/vendor/unkernel';
assert(existsSync(guestDestination), 'Run npm run build first');

for (const name of ['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md']) {
  assert(readFileSync(join(guestRoot, name)).equals(readFileSync(join(guestDestination, name))), name + ' differs from upstream');
}
for (const name of ['web.mjs', 'virgl.mjs']) {
  assert(readFileSync(join(guestRoot, 'dist', name)).equals(readFileSync(join(guestDestination, 'dist', name))), name + ' differs from upstream');
}
for (const name of readdirSync(join(guestRoot, 'dist', '_chunks'))) {
  if (!name.endsWith('.mjs')) continue;
  assert(readFileSync(join(guestRoot, 'dist', '_chunks', name)).equals(readFileSync(join(guestDestination, 'dist', '_chunks', name))), name + ' differs from upstream');
}
const notices = readFileSync('dist/third-party.txt', 'utf8');
assert(notices.includes('GPL-2.0-or-later'), 'GPL notice missing');
assert(notices.includes('github.com/pithings/unkernel/tree/v0.3.0-261129-61519ce'), 'corresponding source link missing');
assert(notices.includes('registry.npmjs.org/unkernel/-/unkernel-0.3.0-261129-61519ce.tgz'), 'source tarball link missing');
assert(readFileSync('dist/vendor/unkernel/LICENSE', 'utf8').includes('GNU GENERAL PUBLIC LICENSE'), 'GPL-2.0 text missing');
assert(readFileSync('site/LICENSE.txt').equals(readFileSync('dist/LICENSE.txt')), 'Flatfish MIT license missing from dist');
console.log('License verification passed: GPL/MIT notices, corresponding-source links, and unmodified Unkernel files present.');

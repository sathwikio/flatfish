import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const release = 'https://huggingface.co/Cactus-Compute/cactus/resolve/7a7cdaecce37d83bea9060a1b8be81daba02c00c/releases/4.2.2/';
const engine = release + 'wasm/';
const weights = 'https://huggingface.co/Cactus-Compute/mirage/resolve/76c1e9e53381aca8fc3843c636216c96ff220122/';
const assets = [
  ['vendor/cactus/cactus.js', engine + 'cactus.js', '5c86183d227d5a4a82f7cc80079fff3d85543841c7086a357953218a4a7f0912'],
  ['vendor/cactus/cactus.wasm', engine + 'cactus.wasm', '97e7cd983709da956bd9a9baf53ca452d4c82c78a128ca04ec5676310e554b39'],
  ['mirage.cact', weights + 'mirage.cact', '4249a0f7515272ff76b9414bec17d7e7daf84b15b66c7fb4f17fce1e66f9f237'],
  ['whistle.cact', 'https://huggingface.co/Cactus-Compute/whistle/resolve/88cb00eeb8928ddbcd410b491584f938ba030b07/whistle.cact', 'b6e02f048568ac5d01a2042556c658061e699acbc0aa2a1439f52f3d461dffeb'],
  ['needle3.cact', 'https://huggingface.co/Cactus-Compute/needle3/resolve/d6c7d6a2e9655505e0f8e23339356dd1705900eb/needle3.cact', 'c9d915eca282ed42d1a09b143b592adb4cc6744ffe2d294adf5cfc5548170c38'],
];

await cp('site', 'dist', { recursive: true });
const pdfRoot = process.env.FLATFISH_PDFJS_ROOT ?? 'node_modules/pdfjs-dist';
const pdfDestination = 'dist/vendor/pdfjs';
await mkdir(pdfDestination, { recursive: true });
for (const name of ['pdf.mjs', 'pdf.worker.mjs']) {
  await cp(join(pdfRoot, 'build', name), join(pdfDestination, name));
}
await cp(join(pdfRoot, 'LICENSE'), join(pdfDestination, 'LICENSE.txt'));

for (const [path, url, expected] of assets) {
  let bytes;
  if (process.env.FLATFISH_ASSET_SOURCE) {
    bytes = await readFile(join(process.env.FLATFISH_ASSET_SOURCE, path));
  } else {
    const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
    if (!response.ok) throw new Error(path + ' download failed with HTTP ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error('Checksum mismatch for ' + path);
  await mkdir(dirname(join('dist', path)), { recursive: true });
  await writeFile(join('dist', path), bytes);
  console.log('Verified ' + path);
}

const libraryHash = 'ab80d4be971aaded776330ce9a5541c57c99406199ee5c68d48dd7e42e8d2b12';
const bridgeHash = 'd0dee1e3a7709408e677cc2027d0b88c337fe3c791e788ed2db9540829ba572f';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
if (sha256(await readFile('dist/guest/guest-bridge')) !== bridgeHash) throw new Error('Checksum mismatch for guest bridge');

let library;
if (process.env.FLATFISH_ASSET_SOURCE) {
  library = await readFile(join(process.env.FLATFISH_ASSET_SOURCE, 'libcactus.so'));
} else {
  const wheel = 'cactus_runtime-4.2.2-py3-none-manylinux2014_aarch64.whl';
  const response = await fetch(release + 'python/' + wheel, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error('Cactus Linux wheel download failed with HTTP ' + response.status);
  const archive = Buffer.from(await response.arrayBuffer());
  if (sha256(archive) !== '835f97473f618e9c78d0453c71bada103aa67cdae5f7b12b425414cf8e8bed7d') {
    throw new Error('Checksum mismatch for Cactus Linux wheel');
  }
  const temp = await mkdtemp(join(tmpdir(), 'flatfish-wheel-'));
  try {
    const file = join(temp, wheel);
    await writeFile(file, archive);
    const unzip = promisify(execFile);
    const result = await unzip('unzip', ['-p', file, 'cactus/libcactus.so'], { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 });
    library = result.stdout;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
if (sha256(library) !== libraryHash) throw new Error('Checksum mismatch for guest Cactus library');
await writeFile('dist/guest/libcactus.so', library);

// Serve only the browser SDK. Fetch the kernel and distro from their published sources.
const guestRoot = process.env.FLATFISH_UNKERNEL_ROOT ?? 'node_modules/unkernel';
const guestDestination = 'dist/vendor/unkernel';
await mkdir(join(guestDestination, 'dist', '_chunks'), { recursive: true });
for (const name of ['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md']) {
  await cp(join(guestRoot, name), join(guestDestination, name));
}
for (const name of ['web.mjs', 'virgl.mjs']) {
  await cp(join(guestRoot, 'dist', name), join(guestDestination, 'dist', name));
}
for (const name of await readdir(join(guestRoot, 'dist', '_chunks'))) {
  if (name.endsWith('.mjs')) {
    await cp(join(guestRoot, 'dist', '_chunks', name), join(guestDestination, 'dist', '_chunks', name));
  }
}

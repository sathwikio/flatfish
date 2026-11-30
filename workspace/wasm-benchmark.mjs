import { workerClient } from './rpc.mjs';

const button = document.querySelector('#run');
const output = document.querySelector('#output');
const save = document.querySelector('#save');
async function asset(path) {
  const response = await fetch('../' + path);
  if (!response.ok) throw new Error(path + ': HTTP ' + response.status);
  return new Uint8Array(await response.arrayBuffer());
}
button.onclick = async () => {
  button.disabled = true;
  save.disabled = true;
  const client = workerClient(new Worker('./cactus-worker.js'));
  const pages = [];
  let result;
  try {
    const downloadStarted = performance.now();
    const weights = await asset('mirage.cact');
    const assetReadMs = performance.now() - downloadStarted;
    const modelBytes = weights.byteLength;
    const checksum = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', weights)), byte =>
      byte.toString(16).padStart(2, '0')).join('');
    if (checksum !== '4249a0f7515272ff76b9414bec17d7e7daf84b15b66c7fb4f17fce1e66f9f237') {
      throw new Error('Mirage fixture weights failed the checksum check');
    }
    const inputs = await Promise.all(Array.from({ length: 5 }, (_, index) =>
      asset('fixture/page-' + (index + 1) + '.rgb')));
    const initialization = await client.call('load', { weights, mask: 4 }, [weights.buffer]);
    const started = performance.now();
    for (const [index, pixels] of inputs.entries()) {
      const page = await client.call('ocr', { pixels, width: 1190, height: 1684 }, [pixels.buffer]);
      pages.push({ page: index + 1, ...page });
      output.textContent = 'Processed ' + pages.length + ' of 5 pages';
    }
    result = { runtime: 'Official Cactus WebAssembly 4.2.2', userAgent: navigator.userAgent,
      modelBytes, checksum, assetReadMs, ...initialization, warmWallMs: performance.now() - started, pages };
    save.disabled = false;
  } catch (error) {
    result = { error: String(error), pages };
  } finally {
    output.textContent = JSON.stringify(result, null, 2);
    output.dataset.finished = 'true';
    button.disabled = false;
    client.close();
  }
};
save.onclick = () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([output.textContent], { type: 'application/json' }));
  link.download = 'cactus-wasm-raw.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

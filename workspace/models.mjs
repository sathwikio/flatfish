import { workerClient } from './rpc.mjs';

export const models = {
  Mirage: { mask: 4, method: 'ocr', file: 'mirage.cact', hash: '4249a0f7515272ff76b9414bec17d7e7daf84b15b66c7fb4f17fce1e66f9f237' },
  Whistle: { mask: 2, method: 'transcribe', file: 'whistle.cact', hash: 'b6e02f048568ac5d01a2042556c658061e699acbc0aa2a1439f52f3d461dffeb' },
  Needle: { mask: 1, method: 'propose', file: 'needle3.cact', hash: 'c9d915eca282ed42d1a09b143b592adb4cc6744ffe2d294adf5cfc5548170c38' },
};
export const cacheName = 'cactus-workspace-models-v1';

export function modelURL(name) {
  return new URL('../' + models[name].file, import.meta.url).href;
}

export function cactusWorker() {
  return workerClient(new Worker(new URL('./cactus-worker.js', import.meta.url)));
}

export function initializeModel(client, name, weights) {
  return client.call('load', { weights, mask: models[name].mask }, [weights.buffer]);
}

export async function modelWeights(name, signal, progress) {
  const url = modelURL(name);
  const cache = await caches.open(cacheName);
  const cached = await cache.match(url);
  const response = cached || await fetch(url, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Model download failed with HTTP ' + response.status);
  const total = Number(response.headers.get('content-length'));
  const reader = response.body.getReader();
  const blocks = [];
  let bytes = 0;
  while (true) {
    signal.throwIfAborted();
    const block = await reader.read();
    if (block.done) break;
    blocks.push(block.value);
    bytes += block.value.byteLength;
    if (bytes > 64 * 1024 * 1024) {
      await reader.cancel();
      throw new Error('Model asset exceeds the supported size');
    }
    if (!cached) progress(bytes, total);
  }
  const weights = new Uint8Array(bytes);
  let offset = 0;
  for (const block of blocks) {
    weights.set(block, offset);
    offset += block.byteLength;
  }
  try {
    await verifyModel(name, weights);
  } catch (error) {
    await cache.delete(url);
    throw error;
  }
  signal.throwIfAborted();
  if (!cached) await cache.put(url, new Response(weights));
  signal.throwIfAborted();
  return weights;
}

export async function verifyModel(name, weights) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', weights));
  const actual = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== models[name].hash) throw new Error('Model checksum failed');
  return actual;
}

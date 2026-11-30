importScripts('cactus-wasm.js');

let runtime;
self.onmessage = async ({ data }) => {
  const { id, method, value } = data;
  try {
    if (method === 'load') {
      if (runtime) throw new Error('A model is already loaded');
      runtime = await loadCactus(value.weights, value.mask);
      self.postMessage({ id, result: {
        initializationMs: runtime.initializationMs,
        memoryBytes: runtime.memoryBytes(),
      } });
      return;
    }
    if (!runtime || !['ocr', 'transcribe', 'propose'].includes(method)) throw new Error('Model operation is unavailable');
    const started = performance.now();
    const raw = runtime[method](value);
    self.postMessage({ id, result: {
      raw, inferenceMs: performance.now() - started, memoryBytes: runtime.memoryBytes(),
    } });
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
};

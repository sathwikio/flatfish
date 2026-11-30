/* Cactus 4.2.2 C ABI adapter for a dedicated classic worker. */
importScripts('../vendor/cactus/cactus.js');

async function loadCactus(weights, mask) {
  const response = await fetch('../vendor/cactus/cactus.wasm');
  if (!response.ok) throw new Error('Cactus WebAssembly: HTTP ' + response.status);
  const engine = await createCactus({ wasmBinary: await response.arrayBuffer() });
  const encoder = new TextEncoder();
  const capacity = 16 * 1024 * 1024;

  function call(inputs, invoke, outputSize = 0) {
    const pointers = [];
    const allocate = size => {
      const ptr = engine._malloc(Math.max(1, size));
      if (!ptr) throw new Error('Cactus allocation failed');
      pointers.push(ptr);
      return ptr;
    };
    try {
      const args = inputs.map(input => {
        if (input === null) return 0;
        const bytes = typeof input === 'string' ? encoder.encode(input + '\0') : input;
        const ptr = allocate(bytes.byteLength);
        engine.HEAPU8.set(bytes, ptr);
        return ptr;
      });
      const output = outputSize ? allocate(outputSize) : 0;
      const status = invoke(args, output);
      if (status < 0) throw new Error(engine.UTF8ToString(engine._cactus_last_error()) || 'Cactus operation failed');
      return outputSize ? engine.UTF8ToString(output) : undefined;
    } finally {
      for (const ptr of pointers.reverse()) engine._free(ptr);
    }
  }

  const start = performance.now();
  call([weights], ([ptr]) => engine._cactus_load(ptr, BigInt(weights.byteLength)));
  if (!(engine._cactus_models() & mask)) throw new Error('Weights do not match the selected model');
  const initializationMs = performance.now() - start;

  return {
    initializationMs,
    memoryBytes: () => engine.HEAPU8.buffer.byteLength,
    ocr({ pixels, width, height }) {
      if (pixels.byteLength !== width * height * 3) throw new Error('Invalid RGB length');
      return call([pixels, '{"sections":["text"]}', 'en', ''], ([rgb, options, language, keywords], out) =>
        engine._cactus_describe(rgb, width, height, options, language, keywords, out, capacity), capacity);
    },
    transcribe({ samples }) {
      const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
      return call([bytes], ([pcm], out) =>
        engine._cactus_transcribe(pcm, samples.length, 0, 0, 1, out, capacity), capacity);
    },
    propose({ prompt, tools }) {
      call(['', JSON.stringify(tools)], ([system, schema]) => engine._cactus_init(system, schema, 0));
      try {
        return call([prompt], ([input], out) =>
          engine._cactus_complete(input, 0, 0, 256, out, capacity), capacity);
      } finally {
        engine._cactus_reset();
      }
    },
  };
}

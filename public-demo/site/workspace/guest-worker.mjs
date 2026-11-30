import { createKernel, loadKernelModule, MemoryFs } from '../vendor/unkernel/dist/web.mjs';

const bridge = '/run/flatfish/bridge';
const specs = {
  'unkernel.wasm': [13481795, '041e9575851adc93bd7f3b99a7e5fb00cc94db88326bff521371262de22270e9'],
  'debian.erofs': [77791232, '3287d779063081d036e1e616ef0b41c601736ad46ad778ad048644a26eaa7450'],
  'guest-bridge': [29440, 'd0dee1e3a7709408e677cc2027d0b88c337fe3c791e788ed2db9540829ba572f'],
  'libcactus.so': [2001392, 'ab80d4be971aaded776330ce9a5541c57c99406199ee5c68d48dd7e42e8d2b12'],
};
const input = new MemoryFs();
let vm;
let model;
let hold;

async function verifyFile(file, name) {
  const [size, expected] = specs[name];
  if (file?.size !== size) throw new Error('Unexpected size for ' + name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (hash !== expected) throw new Error('Checksum failed for ' + name);
  return bytes;
}

async function boot(files) {
  if (vm) return;
  const kernel = await loadKernelModule(await verifyFile(files['unkernel.wasm'], 'unkernel.wasm'));
  await verifyFile(files['debian.erofs'], 'debian.erofs');
  input.writeFile('bridge', await verifyFile(files['guest-bridge'], 'guest-bridge'));
  input.writeFile('libcactus.so', await verifyFile(files['libcactus.so'], 'libcactus.so'));
  const distro = URL.createObjectURL(files['debian.erofs']);
  try {
    vm = await createKernel({ kernel, distro, worker: false, mounts: { '/mnt/input': { fs: input, readOnly: true } } });
    void vm.exited.then(() => URL.revokeObjectURL(distro));
    const setup = await vm.exec('install', ['-D', '-m', '0755', '/mnt/input/bridge', bridge], { user: 'root' });
    if (setup.exitCode !== 0) throw new Error(setup.stderr || 'Guest bridge could not start');
  } catch (error) {
    URL.revokeObjectURL(distro);
    throw error;
  }
}

async function suspend() {
  if (hold) return;
  const ready = Promise.withResolvers();
  const decision = Promise.withResolvers();
  const snapshot = vm.snapshot({
    commit() {},
    hold() {
      ready.resolve();
      return decision.promise;
    },
  });
  void snapshot.then(
    () => ready.reject(new Error('The guest stopped before it could pause')),
    error => ready.reject(error),
  );
  await ready.promise;
  hold = { snapshot, decision };
}

async function resume() {
  if (!hold) return;
  const { snapshot, decision } = hold;
  hold = undefined;
  decision.resolve('continue');
  await snapshot;
}

function pipeReader(stream) {
  const reader = stream.getReader();
  let pending = new Uint8Array();
  async function fill() {
    const { done, value } = await reader.read();
    if (done) throw new Error('Guest inference process exited before returning a response');
    const bytes = new Uint8Array(pending.length + value.length);
    bytes.set(pending);
    bytes.set(value, pending.length);
    pending = bytes;
  }
  const decoder = new TextDecoder();
  return async () => {
    let newline;
    while ((newline = pending.indexOf(10)) < 0) {
      if (pending.length > 128) throw new Error('Invalid guest response header');
      await fill();
    }
    const [ok, elapsed, count] = decoder.decode(pending.slice(0, newline)).split(' ');
    const length = Number(count);
    if (!Number.isSafeInteger(length) || length < 0 || length > 16 * 1024 * 1024) {
      throw new Error('Invalid guest response length');
    }
    pending = pending.slice(newline + 1);
    while (pending.length < length) await fill();
    const raw = decoder.decode(pending.slice(0, length));
    pending = pending.slice(length);
    if (ok !== '1') throw new Error(raw);
    return { raw, inferenceMs: Number(elapsed) };
  };
}

async function unload() {
  if (!model) return;
  const { process, writer } = model;
  model = undefined;
  await writer.close().catch(() => {});
  await process.ended;
  await process.close();
}

async function handle(method, value) {
  switch (method) {
    case 'boot':
      await boot(value);
      return true;
    case 'suspend':
      await suspend();
      return true;
    case 'resume':
      await resume();
      return true;
    case 'load': {
      if (model) throw new Error('A guest model is already loaded');
      input.writeFile('weights', value.weights);
      try {
        const process = await vm.spawn('env', [
          'LD_LIBRARY_PATH=/mnt/input', bridge, 'model', String(value.mask),
        ], { pty: false });
        process.stderr.cancel().catch(() => {});
        model = { process, writer: process.stdin.getWriter(), read: pipeReader(process.stdout) };
        const result = await model.read();
        return { initializationMs: result.inferenceMs };
      } finally {
        input.rm('weights', { force: true });
      }
    }
    case 'unload':
      await unload();
      return true;
    case 'ocr':
    case 'transcribe':
    case 'propose': {
      if (!model) throw new Error('No guest model is loaded');
      const command = method === 'ocr' ? 'ocr ' + value.width + ' ' + value.height : method;
      const samples = value.samples;
      input.writeFile('payload', value.pixels ?? (samples
        ? new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength) : value.prompt));
      if (method === 'propose') input.writeFile('schema', JSON.stringify(value.tools));
      try {
        await model.writer.write(command + '\n');
        return await model.read();
      } finally {
        input.rm('payload', { force: true });
        input.rm('schema', { force: true });
      }
    }
    default:
      throw new Error('Unknown guest operation');
  }
}

let chain = Promise.resolve();
self.onmessage = ({ data: { id, method, value } }) => {
  chain = chain.then(async () => {
    try {
      self.postMessage({ id, result: await handle(method, value) });
    } catch (error) {
      self.postMessage({ id, error: String(error) });
    }
  });
};

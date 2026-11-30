import { bundledBoot, createKernel, loadKernelModule, MemoryFs, openDataDisk } from '../node_modules/unkernel/dist/web.mjs';

const url = path => new URL('../' + path, import.meta.url).href;
const input = new MemoryFs();
const directory = '/data/cactus-workspace';
const bridge = '/run/cactus-workspace/bridge';
let vm;
let model;
let networkEnabled = false;

async function boot(relay, benchmark) {
  if (vm) return;
  const kernel = await loadKernelModule(url('node_modules/unkernel/dist/unkernel.wasm'));
  const disk = benchmark ? null
    : await openDataDisk({ name: 'cactus-workspace', template: bundledBoot(kernel).datadisk });
  if (disk && !disk.persistent) throw new Error(disk.notice || 'Browser refused the persistent workspace disk');
  const response = await fetch(url('guest-bridge'));
  if (!response.ok) throw new Error('Guest bridge: HTTP ' + response.status);
  input.writeFile('bridge', new Uint8Array(await response.arrayBuffer()));
  const library = await fetch(url('libcactus.so'));
  if (!library.ok) throw new Error('Guest Cactus library: HTTP ' + library.status);
  input.writeFile('libcactus.so', new Uint8Array(await library.arrayBuffer()));
  vm = await createKernel({
    kernel,
    distro: url('debian.erofs'),
    ...(disk ? { disks: [disk] } : {}),
    mounts: { '/mnt/input': { fs: input, readOnly: true } },
    ...(relay ? { net: { kind: 'net', backend: { kind: 'wisp', servers: relay } } } : {}),
  });
  networkEnabled = Boolean(relay);
  const bridgeInstall = await vm.exec('install', ['-D', '-m', '0755', '/mnt/input/bridge', bridge], { user: 'root' });
  if (bridgeInstall.exitCode !== 0) throw new Error(bridgeInstall.stderr || 'Could not stage the guest bridge');
  if (!benchmark) await vm.exec('install', ['-d', '-m', '0700', '-o', 'user', directory], { user: 'root' }).then(result => {
    if (result.exitCode !== 0) throw new Error(result.stderr || 'Could not prepare workspace directory');
  });
}

async function exec(command, args, allowFailure = false) {
  const result = await vm.exec(command, args, { maxBuffer: 2 * 1024 * 1024 });
  if (result.exitCode !== 0 && !allowFailure) {
    throw new Error(result.stderr.trim() || command + ' failed with status ' + result.exitCode);
  }
  return result;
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

async function bridgeCommand(action, name) {
  return exec('env', ['LD_LIBRARY_PATH=/mnt/input', bridge, action, name]);
}

async function handle(method, value) {
  switch (method) {
    case 'boot':
      await boot(value?.relay, value?.benchmark);
      return exec('ip', ['route'], true);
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
    case 'list': {
      const result = await exec('find', [directory, '-maxdepth', '1', '-type', 'f', '-links', '1', '-printf', '%f\n']);
      return result.stdout.split('\n').filter(name => /^(?!\.)[A-Za-z0-9._-]{1,120}$/.test(name)).sort();
    }
    case 'metadata':
      return JSON.parse((await bridgeCommand('metadata', value.name)).stdout);
    case 'read': {
      const { stdout, exitCode } = await vm.exec('env',
        ['LD_LIBRARY_PATH=/mnt/input', bridge, 'read', value.name],
        { encoding: 'buffer', maxBuffer: 1024 * 1024 });
      if (exitCode !== 0) throw new Error('The guest refused this file');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(stdout);
      if (text.includes('\0')) throw new Error('The file contains binary data');
      return text;
    }
    case 'save':
      input.writeFile('save', value.bytes);
      try {
        await bridgeCommand('save', value.name);
        if (!await vm.sync()) throw new Error('The guest disk did not confirm its flush');
        return true;
      } finally {
        input.rm('save', { force: true });
      }
    case 'installGit': {
      if (!networkEnabled) throw new Error('Enable guest networking before installing Git');
      if (model) throw new Error('Unload the model before installing Git');
      const result = await vm.exec('sh', ['-c',
        'apt-get -o Acquire::Retries=0 -o Acquire::http::Timeout=15 update && apt-get -o Acquire::Retries=0 -o Acquire::http::Timeout=15 install -y --no-install-recommends git && git --version',
      ], { user: 'root', env: { DEBIAN_FRONTEND: 'noninteractive' }, signal: AbortSignal.timeout(180000) });
      if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'Git installation failed');
      if (!await vm.sync()) throw new Error('Could not confirm guest disk flush after Git installation');
      return result;
    }
    case 'command':
      return exec('sh', ['-c', 'cd "$1" || exit; shift; exec sh -c "$1"', 'workspace', directory, value.command], true);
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

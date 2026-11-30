import { readFile } from 'node:fs/promises';
import { createKernel, fetchDistro } from 'unkernel/node';

const pages = Array.from({ length: 5 }, (_, index) => 'page-' + (index + 1) + '.rgb');
const sources = [
  ...['mirage-probe', 'libcactus.so', 'mirage.cact'].map(name => [name, name]),
  ...pages.map(name => [name, 'fixture/' + name]),
];
const files = Object.fromEntries(await Promise.all(sources.map(async ([name, path]) => [
  name, await readFile(path),
])));
const vm = await createKernel({
  distro: await fetchDistro('debian'),
  mounts: { '/mnt/input': files },
});

try {
  const commands = [
    ['ip', ['route']],
    ['cp', ['/mnt/input/mirage-probe', '/tmp/mirage-probe']],
    ['chmod', ['755', '/tmp/mirage-probe']],
    ['env', [
      'LD_LIBRARY_PATH=/mnt/input', '/tmp/mirage-probe', '/mnt/input/mirage.cact',
      '1190', '1684', ...pages.map(name => '/mnt/input/' + name),
    ]],
  ];
  for (const [command, args] of commands) {
    const started = performance.now();
    const result = await vm.exec(command, args);
    console.log(JSON.stringify({ command, args, elapsedMs: Math.round(performance.now() - started), ...result }));
    if (result.exitCode !== 0) throw new Error(command + ' failed');
  }
} finally {
  await vm.stop();
}

import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const mime = { mjs: 'text/javascript', js: 'text/javascript', css: 'text/css', html: 'text/html', wasm: 'application/wasm' };
const assets = /^\/(?:browser\.html|workspace\/[\w-]+\.(?:html|js|mjs|css)|vendor\/cactus\/cactus\.(?:js|wasm)|guest-bridge|debian\.erofs|mirage-probe|libcactus\.so|mirage\.cact|fixture\/(?:whistle\.wav|needle\.json|reference\.json|(?:page-[1-5]|smoke)\.rgb)|whistle\.cact|needle3\.cact|node_modules\/pdfjs-dist\/build\/pdf(?:\.worker)?\.mjs|node_modules\/@sqlite\.org\/sqlite-wasm\/dist\/(?:index\.mjs|sqlite3\.wasm)|node_modules\/unkernel\/dist\/(?:[\w-]+\/)*[\w.-]+\.(?:mjs|wasm))$/;

createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  if (!assets.test(pathname)) return response.writeHead(404).end();
  const path = fileURLToPath(new URL('.' + pathname, import.meta.url));
  let size;
  try {
    ({ size } = await stat(path));
  } catch {
    return response.writeHead(404).end();
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
  const start = range ? Number(range[1]) : 0;
  const end = range?.[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  if ((request.headers.range && !range) || start >= size || end < start) {
    return response.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
  }
  const headers = {
    'Content-Type': mime[path.split('.').at(-1)] ?? 'application/octet-stream',
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  };
  if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  response.writeHead(range ? 206 : 200, headers);
  const stream = createReadStream(path, { start, end });
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}).listen(8080, '127.0.0.1', () => {
  console.log('Open http://127.0.0.1:8080/browser.html');
});

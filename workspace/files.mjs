import { workerClient } from './rpc.mjs';

const maxDimension = 2000;

function rgb(canvas) {
  const { width, height } = canvas;
  const rgba = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const pixels = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    pixels[j] = rgba[i];
    pixels[j + 1] = rgba[i + 1];
    pixels[j + 2] = rgba[i + 2];
  }
  return { pixels, width, height };
}

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(width));
  canvas.height = Math.max(1, Math.floor(height));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

export function readBlob(blob, signal) {
  signal?.throwIfAborted();
  const reader = new FileReader();
  const abort = () => reader.abort();
  return new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    reader.readAsArrayBuffer(blob);
  }).finally(() => signal?.removeEventListener('abort', abort));
}

async function pdfText(page, pdf, viewport, signal) {
  let content;
  try {
    content = await page.getTextContent();
  } catch {
    signal?.throwIfAborted();
    return null;
  }
  signal?.throwIfAborted();
  const items = content.items.filter(item => item.str?.trim()).map(item => {
    const matrix = pdf.Util.transform(viewport.transform, item.transform);
    return { text: item.str.trim(), x: matrix[4], y: matrix[5], height: Math.hypot(matrix[2], matrix[3]) };
  });
  const combined = items.map(item => item.text).join(' ');
  if ((combined.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 12 || /[\uFFFD\p{Co}]/u.test(combined)) return null;

  const rows = [];
  for (const item of items.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && item.y - row.y <= Math.max(1, Math.min(row.height, item.height) * 0.3)) {
      row.items.push(item);
    } else {
      rows.push({ y: item.y, height: item.height, items: [item] });
    }
  }
  return rows.map(row => row.items.sort((a, b) => a.x - b.x).map(item => item.text).join(' ')).join('\n');
}

const pdfWorkerURL = new URL('../node_modules/pdfjs-dist/build/pdf.worker.mjs', import.meta.url);

async function loadPdf() {
  const pdf = await import('../node_modules/pdfjs-dist/build/pdf.mjs');
  pdf.GlobalWorkerOptions.workerSrc = pdfWorkerURL.href;
  return pdf;
}

export async function prepareOfflinePdf(signal) {
  const pdf = await loadPdf();
  signal.throwIfAborted();
  const worker = new pdf.PDFWorker();
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    await Promise.race([worker.promise, cancelled]);
  } finally {
    signal.removeEventListener('abort', abort);
    worker.destroy();
  }
}

export async function* documentPages(file, signal, { onPageCount, forceOcr = false } = {}) {
  signal?.throwIfAborted();
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const pdf = await loadPdf();
    const bytes = await readBlob(file, signal);
    signal?.throwIfAborted();
    const task = pdf.getDocument({ data: bytes, isEvalSupported: false, useWasm: false });
    let rendering;
    let destruction;
    const destroy = () => { destruction ??= task.destroy(); return destruction; };
    const abort = () => { rendering?.cancel(); void destroy().catch(() => {}); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const doc = await task.promise;
      if (doc.numPages > 100) throw new Error('This test workspace supports up to 100 PDF pages');
      onPageCount?.(doc.numPages);
      for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
        signal?.throwIfAborted();
        const page = await doc.getPage(pageNumber);
        let canvas;
        try {
          const base = page.getViewport({ scale: 1 });
          const text = forceOcr ? null : await pdfText(page, pdf, base, signal);
          if (text !== null) {
            yield { source: 'pdf-text', text };
            continue;
          }
          const viewport = page.getViewport({ scale: Math.min(2, maxDimension / Math.max(base.width, base.height)) });
          const target = surface(viewport.width, viewport.height);
          canvas = target.canvas;
          rendering = page.render({ canvasContext: target.context, viewport, background: '#fff' });
          await rendering.promise;
          rendering = undefined;
          yield { source: 'mirage-ocr', image: rgb(canvas) };
        } finally {
          rendering = undefined;
          if (canvas) canvas.width = canvas.height = 0;
          page.cleanup();
        }
      }
    } finally {
      signal?.removeEventListener('abort', abort);
      await destroy();
    }
    return;
  }
  onPageCount?.(1);
  yield { source: 'mirage-ocr', image: await decodeFile('image', file, signal) };
}

const fileWorkers = new Map();

export function warmFileWorker(kind, signal) {
  if (!fileWorkers.has(kind)) {
    const pending = fetch(new URL(kind + '-worker.js', import.meta.url), { signal }).then(async response => {
      if (!response.ok) throw new Error('File decoder: HTTP ' + response.status);
      return new Blob([await response.text()], { type: 'text/javascript' });
    }).catch(error => {
      if (fileWorkers.get(kind) === pending) fileWorkers.delete(kind);
      throw error;
    });
    fileWorkers.set(kind, pending);
  }
  return fileWorkers.get(kind);
}

export function clearFileWorkers() {
  fileWorkers.clear();
}

async function decodeFile(kind, file, signal) {
  signal?.throwIfAborted();
  const script = await warmFileWorker(kind, signal);
  signal?.throwIfAborted();
  const url = URL.createObjectURL(script);
  let client;
  const abort = () => client?.close();
  try {
    client = workerClient(new Worker(url));
    signal?.addEventListener('abort', abort, { once: true });
    return await client.call('decode', file);
  } finally {
    signal?.removeEventListener('abort', abort);
    client?.close();
    URL.revokeObjectURL(url);
  }
}

export function audioSamples(file, signal) {
  return decodeFile('audio', file, signal);
}

export function validName(name) {
  return typeof name === 'string' && /^(?!\.)[A-Za-z0-9._-]{1,120}$/.test(name);
}

export function localDownload(blob, filename) {
  const uri = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = uri;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(uri), 1000);
}

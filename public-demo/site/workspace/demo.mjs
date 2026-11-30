import { documentPages } from './files.mjs';
import { modelWeights, models } from './models.mjs';
import { workerClient } from './rpc.mjs';
import { reviewInvoice } from './invoice-review.mjs';

const el = id => document.getElementById(id);
const input = el('document');
let active;
let completedPages = [];

function status(message, error = false) {
  el('status').textContent = message;
  el('status').dataset.error = String(error);
}

function renderPage(text, method, index) {
  const section = document.createElement('section');
  section.className = 'page';
  const title = document.createElement('h3');
  title.textContent = 'Page ' + index + ' · ' + method;
  const content = document.createElement('p');
  content.textContent = text || 'No text detected.';
  section.append(title, content);
  el('pages').append(section);
}

function setBusy(busy) {
  input.disabled = busy;
  el('extract').disabled = busy || !input.files.length;
  el('sample-invoice').disabled = busy;
  el('sample-scan').disabled = busy;
  el('cancel').hidden = !busy;
}

function checkFile(file) {
  if (!file || !/\.(pdf|png|jpe?g)$/i.test(file.name)) throw new Error('Choose a PDF, PNG, or JPEG.');
  if (file.size > 25_000_000) throw new Error('Choose a file of 25 MB or less.');
}

async function run(getFile) {
  if (active) return;
  const controller = new AbortController();
  active = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
  const progress = el('progress');
  const started = performance.now();
  let engine;
  const stop = () => engine?.close();
  signal.addEventListener('abort', stop);
  setBusy(true);
  completedPages = [];
  el('pages').replaceChildren();
  el('review').hidden = true;
  el('review-status').textContent = '';
  el('issues').replaceChildren();
  progress.hidden = false;
  progress.removeAttribute('value');
  try {
    status('Opening document…');
    const file = await getFile(signal);
    checkFile(file);
    for await (const page of documentPages(file, signal, { onPageCount: count => { progress.max = count; } })) {
      signal.throwIfAborted();
      let text = page.text;
      if (page.source === 'mirage-ocr') {
        if (!engine) {
          status('Loading Mirage…');
          const weights = await modelWeights('Mirage', signal, (bytes, total) => {
            if (total) status('Downloading Mirage… ' + Math.floor(bytes * 100 / total) + '%');
          });
          signal.throwIfAborted();
          engine = workerClient(new Worker('./workspace/cactus-worker.js'));
          await engine.call('load', { weights, mask: models.Mirage.mask }, [weights.buffer]);
        }
        status('Reading page ' + (completedPages.length + 1) + ' with Mirage…');
        const image = page.image;
        const response = await engine.call('ocr', image, [image.pixels.buffer]);
        text = JSON.parse(response.raw).text.map(line => line.string).join('\n');
      }
      signal.throwIfAborted();
      completedPages.push(text);
      progress.value = completedPages.length;
      renderPage(text, page.source === 'pdf-text' ? 'PDF text' : 'Mirage OCR', completedPages.length);
    }
    const count = completedPages.length;
    status('Extracted ' + count + (count === 1 ? ' page' : ' pages') + ' in ' +
      ((performance.now() - started) / 1000).toFixed(2) + ' s.');
    el('review').hidden = false;
  } catch (error) {
    if (controller.signal.aborted) status('Extraction cancelled.');
    else if (signal.aborted) status('The document took too long to process.', true);
    else status(error.message, true);
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    progress.hidden = true;
    active = undefined;
    setBusy(false);
  }
}

function sample(name, mime) {
  return run(async signal => {
    const response = await fetch('./samples/' + name, { signal });
    if (!response.ok) throw new Error('The sample could not load.');
    return new File([await response.blob()], name, { type: mime });
  });
}

input.onchange = () => setBusy(false);
el('extract').onclick = () => run(async () => input.files[0]);
el('cancel').onclick = () => active?.abort();
el('sample-invoice').onclick = () => sample('invoice.pdf', 'application/pdf');
el('sample-scan').onclick = () => sample('scan.png', 'image/png');
el('check').onclick = () => {
  const review = reviewInvoice(completedPages);
  el('review-status').textContent = review.label;
  el('issues').replaceChildren(...review.issues.map(issue => {
    const item = document.createElement('li');
    item.textContent = issue;
    return item;
  }));
};

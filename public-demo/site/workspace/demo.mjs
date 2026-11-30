import { audioSamples, documentPages } from './files.mjs';
import { cacheName, modelURL, modelWeights, models } from './models.mjs';
import { workerClient } from './rpc.mjs';
import { invoiceRoutingTools, readRoutingProposal, reviewInvoice, routingPrompt } from './invoice-review.mjs';

const el = id => document.getElementById(id);
const modelNames = Object.keys(models);
const taskTitles = { doc: 'Extracted text', audio: 'Transcript', needle: 'Needle suggestion' };
const taskNames = Object.keys(taskTitles);
let active;
let engine;
let loadedModel;
let completedPages = [];
let invoiceReview;
let currentTask = 'doc';

function status(message, error = false) {
  el('status').textContent = message;
  el('status').dataset.error = String(error);
}

function displayResult(titleText, text) {
  const section = document.createElement('section');
  section.className = 'page';
  const title = document.createElement('h3');
  title.textContent = titleText;
  const content = document.createElement('p');
  content.textContent = text;
  section.append(title, content);
  el('pages').append(section);
}

function setBusy(busy) {
  for (const id of [
    'document', 'audio', 'prompt', 'sample-invoice', 'sample-scan', 'sample-audio',
    'sample-needle', 'clear-cache', 'check', 'compare',
    ...taskNames.map(name => 'task-' + name), ...modelNames.map(name => 'load-' + name),
  ]) el(id).disabled = busy;
  el('extract').disabled = busy || !el('document').files.length;
  el('transcribe').disabled = busy || !el('audio').files.length;
  el('suggest').disabled = busy || !el('prompt').value.trim();
  el('cancel').hidden = !busy;
}

function resetOutput() {
  completedPages = [];
  invoiceReview = undefined;
  el('pages').replaceChildren();
  el('review').hidden = true;
  el('compare').hidden = true;
  el('review-status').textContent = '';
  el('needle-review').textContent = '';
  el('issues').replaceChildren();
}

function showTask(task) {
  if (active || task === currentTask) return;
  currentTask = task;
  for (const name of taskNames) {
    el('task-' + name).setAttribute('aria-pressed', String(name === task));
    el('panel-' + name).hidden = name !== task;
  }
  resetOutput();
  el('output-title').textContent = taskTitles[task];
  status(task === 'needle' ? 'Describe a case or try the sample.' : 'Choose a file or try a sample.');
}

function unload() {
  engine?.close();
  engine = undefined;
  loadedModel = undefined;
}

async function refreshModels() {
  await Promise.all(modelNames.map(async name => {
    const cached = await caches.match(modelURL(name), { cacheName });
    el('state-' + name).textContent = loadedModel === name ? 'Loaded' : cached ? 'Cached' : 'Not cached';
    el('load-' + name).textContent = (loadedModel === name ? 'Unload ' : 'Load ') + name;
  }));
}

async function useModel(name, signal) {
  if (loadedModel === name) return engine;
  unload();
  await refreshModels();
  el('state-' + name).textContent = 'Loading…';
  const weights = await modelWeights(name, signal, (bytes, total) => {
    if (total > 0) el('state-' + name).textContent = 'Downloading ' + Math.floor(bytes * 100 / total) + '%';
  });
  signal.throwIfAborted();
  el('state-' + name).textContent = 'Initializing…';
  engine = workerClient(new Worker('./workspace/cactus-worker.js'));
  try {
    await engine.call('load', { weights, mask: models[name].mask }, [weights.buffer]);
    signal.throwIfAborted();
    loadedModel = name;
    await refreshModels();
    return engine;
  } catch (error) {
    unload();
    throw error;
  }
}

async function run(action, { modelAction = false } = {}) {
  if (active) return;
  const controller = new AbortController();
  active = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
  const dismiss = () => unload();
  signal.addEventListener('abort', dismiss);
  setBusy(true);
  const showMessage = modelAction ? message => { el('model-message').textContent = message; } : status;
  try {
    await action(signal);
  } catch (error) {
    if (controller.signal.aborted) showMessage('Cancelled.');
    else if (signal.aborted) showMessage('The operation timed out.', true);
    else showMessage(error.message, true);
  } finally {
    signal.removeEventListener('abort', dismiss);
    el('progress').hidden = true;
    await refreshModels().catch(() => {});
    active = undefined;
    setBusy(false);
  }
}

async function sample(name, mime, signal) {
  const response = await fetch('./samples/' + name, { signal });
  if (!response.ok) throw new Error('The sample could not load.');
  return new File([await response.blob()], name, { type: mime });
}

function checkFile(file, allowed, type) {
  if (!file || !allowed.test(file.name)) throw new Error('Choose ' + type + '.');
  if (file.size > 25_000_000) throw new Error('Choose a file of 25 MB or less.');
}

function reportTime(prefix, started) {
  status(prefix + ' in ' + ((performance.now() - started) / 1000).toFixed(2) + ' s.');
}

function extract(getFile) {
  return run(async signal => {
    resetOutput();
    const started = performance.now();
    const progress = el('progress');
    progress.hidden = false;
    progress.removeAttribute('value');
    status('Opening document…');
    const file = await getFile(signal);
    checkFile(file, /\.(pdf|png|jpe?g)$/i, 'a PDF, PNG, or JPEG');
    for await (const page of documentPages(file, signal, { onPageCount: count => { progress.max = count; } })) {
      signal.throwIfAborted();
      let text = page.text;
      if (page.source === 'mirage-ocr') {
        status('Preparing Mirage…');
        const worker = await useModel('Mirage', signal);
        status('Reading page ' + (completedPages.length + 1) + ' with Mirage…');
        const image = page.image;
        const response = await worker.call('ocr', image, [image.pixels.buffer]);
        text = JSON.parse(response.raw).text.map(line => line.string).join('\n');
      }
      signal.throwIfAborted();
      completedPages.push(text);
      progress.value = completedPages.length;
      displayResult('Page ' + completedPages.length + ' · ' +
        (page.source === 'pdf-text' ? 'PDF text' : 'Mirage OCR'), text || 'No text detected.');
    }
    const count = completedPages.length;
    reportTime('Extracted ' + count + (count === 1 ? ' page' : ' pages'), started);
    el('review').hidden = false;
  });
}

function transcribe(getFile) {
  return run(async signal => {
    resetOutput();
    const started = performance.now();
    status('Opening audio…');
    const file = await getFile(signal);
    checkFile(file, /\.wav$/i, 'a 16-bit PCM WAV file');
    const samples = await audioSamples(file, signal);
    status('Preparing Whistle…');
    const worker = await useModel('Whistle', signal);
    status('Transcribing audio…');
    const response = await worker.call('transcribe', { samples }, [samples.buffer]);
    signal.throwIfAborted();
    displayResult('Whistle transcript', JSON.parse(response.raw).text || 'No speech detected.');
    reportTime('Transcribed audio', started);
  });
}

async function getProposal(prompt, signal) {
  status('Preparing Needle…');
  const worker = await useModel('Needle', signal);
  status('Checking the review route…');
  const response = await worker.call('propose', { prompt, tools: invoiceRoutingTools });
  signal.throwIfAborted();
  return readRoutingProposal(response.raw);
}

function suggest() {
  const prompt = el('prompt').value.trim().slice(0, 600);
  if (!prompt) return;
  return run(async signal => {
    resetOutput();
    const started = performance.now();
    const suggestion = await getProposal('Choose the invoice review route. Case: ' + prompt, signal);
    displayResult('Suggested route', suggestion.label);
    reportTime('Received suggestion', started);
  });
}

for (const name of taskNames) el('task-' + name).onclick = () => showTask(name);
el('document').onchange = el('audio').onchange = el('prompt').oninput = () => setBusy(Boolean(active));
el('extract').onclick = () => extract(async () => el('document').files[0]);
el('transcribe').onclick = () => transcribe(async () => el('audio').files[0]);
el('suggest').onclick = suggest;
el('cancel').onclick = () => active?.abort();
el('sample-invoice').onclick = () => extract(signal => sample('invoice.pdf', 'application/pdf', signal));
el('sample-scan').onclick = () => extract(signal => sample('scan.png', 'image/png', signal));
el('sample-audio').onclick = () => transcribe(signal => sample('speech.wav', 'audio/wav', signal));
el('sample-needle').onclick = () => {
  el('prompt').value = 'The invoice is missing a total due.';
  void suggest();
};
el('check').onclick = () => {
  invoiceReview = reviewInvoice(completedPages);
  el('review-status').textContent = invoiceReview.label;
  el('needle-review').textContent = '';
  el('issues').replaceChildren(...invoiceReview.issues.map(issue => {
    const item = document.createElement('li');
    item.textContent = issue;
    return item;
  }));
  el('compare').hidden = false;
};
el('compare').onclick = () => run(async signal => {
  if (!invoiceReview) return;
  const started = performance.now();
  el('needle-review').textContent = '';
  const suggestion = await getProposal(routingPrompt(invoiceReview), signal);
  const agreement = suggestion.decision === invoiceReview.decision;
  el('needle-review').textContent = 'Needle suggests ' + suggestion.label + '. ' +
    (agreement ? 'Matches the invoice checks.' : 'Disagrees with the invoice checks. Follow the checks.');
  reportTime('Compared review routes', started);
});

for (const name of modelNames) el('load-' + name).onclick = () => run(async signal => {
  const message = el('model-message');
  if (loadedModel === name) {
    unload();
    message.textContent = name + ' unloaded.';
  } else {
    message.textContent = 'Preparing ' + name + '…';
    await useModel(name, signal);
    message.textContent = name + ' is loaded.';
  }
}, { modelAction: true });

el('clear-cache').onclick = () => run(async () => {
  unload();
  await caches.delete(cacheName);
  el('model-message').textContent = 'Model cache cleared.';
}, { modelAction: true });

void refreshModels().catch(() => { el('model-message').textContent = 'Model cache is unavailable in this browser.'; });

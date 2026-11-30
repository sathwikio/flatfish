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
let runtime = 'wasm';
let guest;
let guestState = '';
const guestFiles = {};
const guestSources = {
  'unkernel.wasm': 'https://cdn.jsdelivr.net/npm/unkernel@0.3.0-261129-61519ce/dist/unkernel.wasm',
  'guest-bridge': './guest/guest-bridge',
  'libcactus.so': './guest/libcactus.so',
};
let outputText = [];

function status(message, error = false) {
  el('status').textContent = message;
  el('status').dataset.error = String(error);
}

function formatMs(ms) {
  if (ms === undefined) return '—';
  return ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : ms.toFixed(1) + ' ms';
}

function renderMetrics(report) {
  const state = el('run-state');
  state.dataset.state = report?.state ?? 'idle';
  state.textContent = { idle: 'Idle', running: 'Running', complete: 'Complete', failed: 'Failed', cancelled: 'Cancelled' }[state.dataset.state];
  el('run-input').textContent = report?.input ?? 'Choose a file or sample to start a run.';
  el('metric-total').textContent = formatMs(report?.elapsed);
  el('metric-inference').textContent = report?.model ? formatMs(report.inferenceMs) : report?.pdfText ? 'Not used' : '—';
  el('metric-weights').textContent = formatMs(report?.weightMs);
  el('metric-init').textContent = formatMs(report?.startupMs);
  const method = [report?.pdfText && 'PDF.js text layer', report?.model && report.model + ' · ' + report.runtime].filter(Boolean);
  el('run-model').textContent = [...method, report?.weightSource].filter(Boolean).join('  /  ');
}

function recordInference(report, response) {
  report.inferenceMs = (report.inferenceMs ?? 0) + response.inferenceMs;
  renderMetrics(report);
}

function displayResult(titleText, text, inferenceMs, raw) {
  const section = document.createElement('section');
  section.className = 'page';
  const title = document.createElement('h3');
  title.textContent = titleText;
  const header = document.createElement('header');
  header.className = 'result-header';
  header.append(title);
  if (inferenceMs !== undefined) {
    const timing = document.createElement('span');
    timing.textContent = 'Inference ' + formatMs(inferenceMs);
    header.append(timing);
  }
  const content = document.createElement('p');
  content.textContent = text;
  section.append(header, content);
  if (raw !== undefined) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Raw model output';
    const record = document.createElement('pre');
    record.textContent = raw;
    details.append(summary, record);
    section.append(details);
  }
  el('pages').append(section);
  outputText.push(text);
  el('copy').disabled = false;
}

function drawRuntime(busy) {
  const linux = runtime === 'linux';
  el('runtime-wasm').setAttribute('aria-pressed', String(!linux));
  el('runtime-linux').setAttribute('aria-pressed', String(linux));
  el('runtime-status').textContent = linux ? guestState || 'Guest stopped' : 'Browser worker selected';
  el('guest-setup').hidden = !linux || Boolean(guest);
  el('start-guest').disabled = busy || !guestFiles['debian.erofs'];
  el('guest-files').disabled = busy;
  el('guest-kernel').disabled = busy;
  el('suspend').disabled = busy || !guest;
  el('suspend').textContent = guestState === 'Guest suspended' ? 'Resume' : 'Suspend';
  el('reboot').disabled = busy || !guest;
}

function setBusy(busy) {
  for (const id of [
    'document', 'audio', 'prompt', 'force-ocr', 'sample-invoice', 'sample-scan', 'sample-image', 'sample-audio',
    'sample-needle', 'clear-cache', 'check', 'compare', 'runtime-wasm', 'runtime-linux', 'reset',
    ...taskNames.map(name => 'task-' + name), ...modelNames.map(name => 'load-' + name),
  ]) el(id).disabled = busy;
  el('extract').disabled = busy || !el('document').files.length;
  el('transcribe').disabled = busy || !el('audio').files.length;
  el('suggest').disabled = busy || !el('prompt').value.trim();
  el('cancel').hidden = !busy;
  const guestUnavailable = runtime === 'linux' && guestState !== 'Guest running';
  for (const id of ['extract', 'transcribe', 'suggest', 'sample-invoice', 'sample-scan', 'sample-image', 'sample-audio', 'sample-needle', 'compare',
    ...modelNames.map(name => 'load-' + name)]) {
    if (guestUnavailable) el(id).disabled = true;
  }
  drawRuntime(busy);
}

function resetOutput() {
  completedPages = [];
  outputText = [];
  el('copy').disabled = true;
  el('copy').textContent = 'Copy text';
  el('copy-status').textContent = '';
  el('ocr-note').hidden = true;
  invoiceReview = undefined;
  el('pages').replaceChildren();
  el('review').hidden = true;
  el('compare').hidden = true;
  el('review-status').textContent = '';
  el('needle-review').textContent = '';
  el('issues').replaceChildren();
}

function clearRunResults() {
  resetOutput();
  renderMetrics();
  status('Results cleared. Run again to create a new result.');
}

function showTask(task) {
  if (active || task === currentTask) return;
  currentTask = task;
  for (const name of taskNames) {
    el('task-' + name).setAttribute('aria-pressed', String(name === task));
    el('panel-' + name).hidden = name !== task;
  }
  resetOutput();
  renderMetrics();
  el('output-title').textContent = taskTitles[task];
  status(task === 'needle' ? 'Describe a case or try the sample.' : 'Choose a file or try a sample.');
}

function stopRuntime() {
  if (engine && engine !== guest) engine.close();
  guest?.close();
  guest = undefined;
  engine = undefined;
  loadedModel = undefined;
  guestState = '';
}

async function unloadModel() {
  if (loadedModel && engine === guest) await guest.call('unload');
  if (engine && engine !== guest) engine.close();
  engine = undefined;
  loadedModel = undefined;
}

async function fetchGuestFile(name, url, signal) {
  if (guestFiles[name]) return guestFiles[name];
  let response;
  try {
    response = await fetch(url, { signal });
    if (response.ok) return await response.blob();
  } catch {
    signal.throwIfAborted();
  }
  const detail = response ? ' (HTTP ' + response.status + ')' : '';
  const hint = url.startsWith('https:') ? '. Use the download link under guest files and select the file.' : '. Try again.';
  throw new Error('Could not download ' + name + detail + hint);
}

async function startGuest(signal) {
  el('guest-file-status').textContent = '';
  guestState = 'Preparing guest files…';
  drawRuntime(true);
  try {
    const files = Object.fromEntries(await Promise.all(Object.entries(guestSources).map(async ([name, url]) =>
      [name, await fetchGuestFile(name, url, signal)])));
    files['debian.erofs'] = guestFiles['debian.erofs'];
    signal.throwIfAborted();
    guestState = 'Starting guest…';
    guest = workerClient(new Worker('./workspace/guest-worker.mjs', { type: 'module' }));
    drawRuntime(true);
    await guest.call('boot', files);
    Object.assign(guestFiles, files);
    guestState = 'Guest running';
  } catch (error) {
    stopRuntime();
    el('guest-file-status').textContent = error.message;
    el('guest-file-status').dataset.error = 'true';
    if (error.message.includes('unkernel.wasm')) el('guest-manual').open = true;
    throw error;
  }
}

async function refreshModels() {
  await Promise.all(modelNames.map(async name => {
    const cached = await caches.match(modelURL(name), { cacheName });
    el('state-' + name).dataset.loaded = String(loadedModel === name);
    el('state-' + name).textContent = loadedModel === name ? 'Loaded' : cached ? 'Cached' : 'Not cached';
    const action = loadedModel === name ? 'Unload' : 'Load';
    el('load-' + name).textContent = action;
    el('load-' + name).setAttribute('aria-label', action + ' ' + name);
  }));
}

async function useModel(name, signal, report) {
  if (report && !report.model) {
    report.model = name;
    report.runtime = runtime === 'linux' ? 'Stock Unkernel' : 'Browser worker';
  }
  if (loadedModel === name) {
    if (report && !report.weightSource) {
      report.weightSource = 'Already loaded';
      renderMetrics(report);
    }
    return engine;
  }
  await unloadModel();
  await refreshModels();
  el('state-' + name).textContent = 'Loading…';
  const weightsStarted = performance.now();
  const { weights, fromCache } = await modelWeights(name, signal, (bytes, total) => {
    if (total > 0) el('state-' + name).textContent = 'Downloading ' + Math.floor(bytes * 100 / total) + '%';
  });
  if (report) {
    report.weightMs = performance.now() - weightsStarted;
    report.weightSource = fromCache ? 'Loaded from cache' : 'Downloaded weights';
    renderMetrics(report);
  }
  signal.throwIfAborted();
  el('state-' + name).textContent = 'Initializing…';
  const startupStarted = performance.now();
  engine = guest ?? workerClient(new Worker('./workspace/cactus-worker.js'));
  try {
    await engine.call('load', { weights, mask: models[name].mask }, [weights.buffer]);
    signal.throwIfAborted();
    if (report) {
      report.startupMs = performance.now() - startupStarted;
      renderMetrics(report);
    }
    loadedModel = name;
    await refreshModels();
    return engine;
  } catch (error) {
    stopRuntime();
    throw error;
  }
}

async function run(action, { modelAction = false } = {}) {
  if (active) return;
  const controller = new AbortController();
  active = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
  const dismiss = () => stopRuntime();
  signal.addEventListener('abort', dismiss);
  const started = performance.now();
  const report = modelAction ? undefined : { state: 'running', elapsed: 0, input: 'Preparing input…' };
  if (report) renderMetrics(report);
  const ticker = report && setInterval(() => {
    report.elapsed = performance.now() - started;
    renderMetrics(report);
  }, 200);
  setBusy(true);
  const showMessage = modelAction ? (message, error = false) => {
    el('model-message').dataset.error = String(error);
    el('model-message').textContent = message;
  } : status;
  if (modelAction) showMessage('');
  try {
    await action(signal, report);
    if (report) report.state = 'complete';
  } catch (error) {
    if (report) report.state = controller.signal.aborted ? 'cancelled' : 'failed';
    if (controller.signal.aborted) showMessage('Cancelled.');
    else if (signal.aborted) showMessage('The operation timed out.', true);
    else showMessage(error.message, true);
  } finally {
    if (report) {
      clearInterval(ticker);
      report.elapsed = performance.now() - started;
      renderMetrics(report);
    }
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
  return run(async (signal, report) => {
    resetOutput();
    const started = performance.now();
    const progress = el('progress');
    progress.hidden = false;
    progress.removeAttribute('value');
    status('Opening document…');
    const file = await getFile(signal);
    el('document-name').textContent = file?.name ?? 'No file selected';
    checkFile(file, /\.(pdf|png|jpe?g)$/i, 'a PDF, PNG, or JPEG');
    report.input = file.name;
    renderMetrics(report);
    const forceOcr = el('force-ocr').checked;
    for await (const page of documentPages(file, signal, { forceOcr, onPageCount: count => { progress.max = count; } })) {
      signal.throwIfAborted();
      let text = page.text;
      let inferenceMs;
      let raw;
      if (page.source === 'mirage-ocr') {
        status('Preparing Mirage…');
        const worker = await useModel('Mirage', signal, report);
        status('Reading page ' + (completedPages.length + 1) + ' with Mirage…');
        const image = page.image;
        const response = await worker.call('ocr', image, [image.pixels.buffer]);
        inferenceMs = response.inferenceMs;
        recordInference(report, response);
        raw = response.raw;
        el('ocr-note').hidden = false;
        text = JSON.parse(raw).text.map(line => line.string).join('\n');
      } else {
        report.pdfText = true;
        renderMetrics(report);
      }
      signal.throwIfAborted();
      completedPages.push(text);
      progress.value = completedPages.length;
      displayResult('Page ' + completedPages.length + ' · ' +
        (page.source === 'pdf-text' ? 'PDF text' : 'Mirage OCR'), text || 'No text detected.', inferenceMs, raw);
    }
    const count = completedPages.length;
    reportTime('Extracted ' + count + (count === 1 ? ' page' : ' pages'), started);
    el('review').hidden = false;
  });
}

function transcribe(getFile) {
  return run(async (signal, report) => {
    resetOutput();
    const started = performance.now();
    status('Opening audio…');
    const file = await getFile(signal);
    el('audio-name').textContent = file?.name ?? 'No file selected';
    checkFile(file, /\.wav$/i, 'a 16-bit PCM WAV file');
    report.input = file.name;
    renderMetrics(report);
    const samples = await audioSamples(file, signal);
    status('Preparing Whistle…');
    const worker = await useModel('Whistle', signal, report);
    status('Transcribing audio…');
    const response = await worker.call('transcribe', { samples }, [samples.buffer]);
    signal.throwIfAborted();
    recordInference(report, response);
    displayResult('Whistle transcript', JSON.parse(response.raw).text || 'No speech detected.', response.inferenceMs, response.raw);
    reportTime('Transcribed audio', started);
  });
}

async function getProposal(prompt, signal, report) {
  status('Preparing Needle…');
  const worker = await useModel('Needle', signal, report);
  status('Checking the review route…');
  const response = await worker.call('propose', { prompt, tools: invoiceRoutingTools });
  signal.throwIfAborted();
  recordInference(report, response);
  return { ...readRoutingProposal(response.raw), inferenceMs: response.inferenceMs, raw: response.raw };
}

function suggest() {
  const prompt = el('prompt').value.trim().slice(0, 600);
  if (!prompt) return;
  return run(async (signal, report) => {
    resetOutput();
    const started = performance.now();
    report.input = 'Invoice review prompt';
    const suggestion = await getProposal('Choose the invoice review route. Case: ' + prompt, signal, report);
    displayResult('Suggested route', suggestion.label, suggestion.inferenceMs, suggestion.raw);
    reportTime('Received suggestion', started);
  });
}

for (const name of taskNames) el('task-' + name).onclick = () => showTask(name);
for (const name of ['document', 'audio']) {
  const input = el(name);
  const zone = el(name + '-zone');
  input.onchange = () => {
    const file = input.files[0];
    el(name + '-name').textContent = file ? file.name : 'No file selected';
    setBusy(Boolean(active));
  };
  zone.addEventListener('dragover', event => {
    event.preventDefault();
    if (!active) zone.classList.add('drag');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
  zone.addEventListener('drop', event => {
    event.preventDefault();
    zone.classList.remove('drag');
    if (active) return;
    if (event.dataTransfer.files.length !== 1) {
      status('Choose one file at a time.', true);
      return;
    }
    input.files = event.dataTransfer.files;
    input.dispatchEvent(new Event('change'));
  });
}
el('prompt').oninput = () => setBusy(Boolean(active));
el('extract').onclick = () => extract(async () => el('document').files[0]);
el('transcribe').onclick = () => transcribe(async () => el('audio').files[0]);
el('suggest').onclick = suggest;
el('cancel').onclick = () => active?.abort();
const pickSample = (name, mime) => {
  el('panel-doc').querySelector('details').open = false;
  el('document').value = '';
  return extract(signal => sample(name, mime, signal));
};
el('sample-invoice').onclick = () => pickSample('invoice.pdf', 'application/pdf');
el('sample-scan').onclick = () => pickSample('scan.pdf', 'application/pdf');
el('sample-image').onclick = () => pickSample('scan.png', 'image/png');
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
el('compare').onclick = () => run(async (signal, report) => {
  if (!invoiceReview) return;
  const started = performance.now();
  el('needle-review').textContent = '';
  report.input = 'Invoice review comparison';
  const suggestion = await getProposal(routingPrompt(invoiceReview), signal, report);
  const agreement = suggestion.decision === invoiceReview.decision;
  el('needle-review').textContent = 'Needle suggests ' + suggestion.label + '. ' +
    (agreement ? 'Matches the invoice checks.' : 'Disagrees with the invoice checks. Follow the checks.');
  reportTime('Compared review routes', started);
});

for (const name of modelNames) el('load-' + name).onclick = () => run(async signal => {
  const message = el('model-message');
  if (loadedModel === name) {
    await unloadModel();
    message.textContent = name + ' unloaded.';
  } else {
    message.textContent = 'Preparing ' + name + '…';
    await useModel(name, signal);
    message.textContent = name + ' is loaded.';
  }
}, { modelAction: true });

el('clear-cache').onclick = () => run(async () => {
  if (!window.confirm('Clear the Flatfish model cache? The models will download again when needed.')) return;
  if (guestState === 'Guest suspended') stopRuntime();
  else await unloadModel();
  await caches.delete(cacheName);
  el('model-message').textContent = 'Model cache cleared.';
}, { modelAction: true });

void refreshModels().catch(() => { el('model-message').textContent = 'Model cache is unavailable in this browser.'; });

el('copy').onclick = async () => {
  const copiedOutput = outputText;
  try {
    await navigator.clipboard.writeText(copiedOutput.join('\n\n'));
    if (outputText !== copiedOutput) return;
    el('copy').textContent = 'Copied';
    el('copy-status').textContent = 'Text copied to the clipboard.';
  } catch {
    if (outputText !== copiedOutput) return;
    el('copy-status').textContent = 'Copy failed. Select the text and use your copy shortcut.';
    status('Copy failed. Select the text and use your copy shortcut.', true);
  }
};

function selectRuntime(next) {
  if (active || runtime === next) return;
  stopRuntime();
  runtime = next;
  el('model-message').textContent = '';
  setBusy(false);
  void refreshModels().catch(() => {});
}
el('runtime-wasm').onclick = () => selectRuntime('wasm');
el('runtime-linux').onclick = () => selectRuntime('linux');
for (const [id, name] of [['guest-files', 'debian.erofs'], ['guest-kernel', 'unkernel.wasm']]) {
  el(id).onchange = () => {
    const file = el(id).files[0];
    if (file) guestFiles[name] = file;
    else delete guestFiles[name];
    el('guest-file-status').textContent = file ? 'Selected ' + file.name + '. Flatfish verifies the file before boot.' : '';
    el('guest-file-status').dataset.error = 'false';
    setBusy(Boolean(active));
  };
}
el('start-guest').onclick = () => run(startGuest, { modelAction: true });
el('suspend').onclick = () => run(async () => {
  const suspended = guestState === 'Guest suspended';
  await guest.call(suspended ? 'resume' : 'suspend');
  guestState = suspended ? 'Guest running' : 'Guest suspended';
}, { modelAction: true });
el('reboot').onclick = () => run(async signal => {
  stopRuntime();
  clearRunResults();
  await startGuest(signal);
}, { modelAction: true });
el('reset').onclick = () => run(async () => {
  stopRuntime();
  runtime = 'wasm';
  clearRunResults();
  el('model-message').textContent = 'Runtime reset. Load a model for the next run.';
}, { modelAction: true });

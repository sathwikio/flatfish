import { invoiceFields } from './invoice.mjs';
import { invoiceAmount, invoiceAmountFields, invoiceDatabaseName, invoiceLabels } from './invoice-store.mjs';
import { savedInvoices } from './saved-invoices.mjs';
import { workerClient } from './rpc.mjs';
import { hasOfflineInvoiceSetup, prepareOfflineInvoices } from './offline-invoices.mjs';
import { cacheName, cactusWorker, initializeModel, models, modelURL, modelWeights } from './models.mjs';
import { documentPages, audioSamples, readBlob, warmFileWorker, clearFileWorkers, validName, localDownload } from './files.mjs';
import { approvedCall, tools } from './tools.mjs';

const element = id => document.getElementById(id);
function setStatus(value, tone = '') {
  const status = element('status');
  status.textContent = value;
  status.dataset.tone = tone;
}
const states = Object.fromEntries(Object.keys(models).map(name => [name, 'Not downloaded']));
const buttons = {};
let selected = null;
let result = null;
let invoices;
let invoiceRawText;
let fileSelectedAt;
let proposed = null;
let guest;
let engine;
let active;
let activeController;
let relay = '';
let stopped = false;
let ownsWorkspace = false;
let releaseLock;

const runtime = () => element('runtime').value;
const guestClient = () => guest || (guest = workerClient(new Worker('./guest-worker.mjs', { type: 'module' })));

function update() {
  const busy = Boolean(active);
  const model = selected || 'Mirage';
  const needsPrompt = model === 'Needle';
  const hasFile = Boolean(element('file').files.length);
  for (const [name, button] of Object.entries(buttons)) {
    button.textContent = name + ' · ' + states[name];
    button.classList.toggle('ready', states[name] === 'Ready');
    button.disabled = !ownsWorkspace || stopped;
  }
  for (const id of ['run', 'approve', 'boot', 'shell', 'list', 'save-result', 'save-input',
    'enable-network', 'disable-network', 'runtime', 'export', 'install-git']) {
    element(id).disabled = !ownsWorkspace || busy || stopped;
  }
  element('run').disabled ||= needsPrompt ? !element('prompt').value.trim() : !hasFile;
  element('run').textContent = { Mirage: 'Extract text', Whistle: 'Transcribe audio', Needle: 'Propose tool call' }[model];
  element('save-invoice').disabled = !invoices || busy || stopped;
  element('prepare-offline').disabled = !invoices || busy || stopped;
  element('export').disabled ||= !result;
  element('save-result').disabled ||= !result;
  element('save-input').disabled ||= !element('file').files.length;
  element('install-git').disabled ||= !relay || Boolean(selected);
  element('enable-network').disabled ||= Boolean(relay || selected);
  element('disable-network').disabled = !ownsWorkspace || stopped || !relay;
  element('stop').disabled = !ownsWorkspace || stopped;
  element('approve').hidden = !proposed;
  element('cancel').hidden = !busy;
  element('file').disabled = busy || stopped;
  element('prompt').disabled = busy || stopped;
  element('needle-input').hidden = !needsPrompt;
  element('extraction-options').hidden = model !== 'Mirage';
  element('extraction-mode').disabled = !ownsWorkspace || busy || stopped;
  const fileType = model === 'Whistle' ? '16-bit PCM WAV' : 'PDF or image';
  element('file-label').textContent = fileType;
  element('file').accept = model === 'Whistle' ? 'audio/wav,.wav' : 'image/*,application/pdf,.pdf';
  element('file-help').textContent = model === 'Whistle' ? 'Up to 64 MiB.' : 'Up to 64 MiB and 100 PDF pages.';
  element('runtime-help').textContent = runtime() === 'guest'
    ? 'Runs the model in a Linux guest in this browser.'
    : 'Runs the model directly in a browser worker.';
  element('export-tools').hidden = !result;
}

async function refreshStates() {
  const cache = await caches.open(cacheName);
  for (const name of Object.keys(models)) {
    states[name] = await cache.match(modelURL(name)) ? 'Unloaded (cached)' : 'Not downloaded';
  }
  if (selected) states[selected] = 'Ready';
}

function start(action) {
  if (active || stopped || !ownsWorkspace) return;
  const controller = new AbortController();
  activeController = controller;
  active = Promise.resolve().then(() => action(controller.signal)).catch(error => {
    if (!stopped && !controller.signal.aborted) setStatus(error.message, 'error');
  }).finally(() => {
    element('progress').hidden = true;
    active = undefined;
    activeController = undefined;
    update();
  });
  update();
  return active;
}

async function prepareGuest() {
  const client = guestClient();
  try {
    await client.call('boot', { relay });
    return client;
  } catch (error) {
    client.close();
    guest = undefined;
    throw error;
  }
}

async function unload() {
  const prior = selected;
  if (prior && engine === guest) {
    try {
      await engine.call('unload');
    } catch (error) {
      guest.close();
      guest = undefined;
      throw error;
    } finally {
      selected = null;
      engine = undefined;
      await refreshStates();
    }
  } else {
    engine?.close();
    selected = null;
    engine = undefined;
    await refreshStates();
  }
}

function stopWorkers() {
  activeController?.abort();
  clearFileWorkers();
  engine?.close();
  guest?.close();
  engine = guest = undefined;
  selected = null;
  proposed = null;
  for (const name of Object.keys(states)) {
    if (states[name] === 'Ready' || states[name] === 'Initializing') states[name] = 'Unloaded (cached)';
    if (states[name] === 'Downloading') states[name] = 'Not downloaded';
  }
  relay = '';
  element('network').textContent = 'Guest network disabled';
}

for (const name of Object.keys(models)) {
  const button = document.createElement('button');
  buttons[name] = button;
  element('models').append(button);
  button.onclick = () => {
    if (active) {
      if (confirm('Cancel the active task before switching models?')) {
        stopWorkers();
        void active.then(async () => {
          if (stopped) return;
          await refreshStates();
          update();
          button.click();
        });
      }
      return;
    }
    const current = selected;
    start(async signal => {
      await unload();
      signal.throwIfAborted();
      if (name === current) {
        setStatus(name + ' unloaded. Downloaded weights are cached.');
        return;
      }
      await loadModel(name, signal);
    });
  };
}

async function loadModel(name, signal) {
  try {
    setStatus('Preparing ' + name + '…');
    const downloadStart = performance.now();
    const weights = await modelWeights(name, signal, (bytes, total) => {
      states[name] = 'Downloading';
      setStatus(name + ' · ' + (total ? Math.round(bytes / total * 100) + '%' : bytes + ' bytes'));
      update();
    });
    const assetMs = performance.now() - downloadStart;
    states[name] = 'Initializing';
    setStatus('Initializing ' + name + '…');
    update();
    engine = runtime() === 'guest'
      ? await prepareGuest()
      : cactusWorker();
    signal.throwIfAborted();
    if (name === 'Mirage') await warmFileWorker('image', signal);
    if (name === 'Whistle') await warmFileWorker('audio', signal);
    const loaded = await initializeModel(engine, name, weights);
    selected = name;
    states[name] = 'Ready';
    setStatus(name + ' ready · asset ' + Math.round(assetMs) + ' ms · model initialization ' +
      Math.round(loaded.initializationMs) + ' ms · ' + element('runtime').selectedOptions[0].textContent);
  } catch (error) {
    if (engine && engine === guest) { guest.close(); guest = undefined; }
    else engine?.close();
    engine = undefined;
    if (!signal.aborted) {
      states[name] = 'Error';
      throw error;
    }
  }
}

function checkOfflineSetup(cachedOnly = false) {
  const status = element('offline-status');
  const storage = invoices;
  return start(async signal => {
    status.textContent = cachedOnly ? 'Checking local invoice assets…' : 'Preparing local assets and Mirage…';
    try {
      await prepareOfflineInvoices(storage, signal, { cachedOnly });
      await refreshStates();
      signal.throwIfAborted();
      status.textContent = 'Ready for offline invoice processing.';
    } catch (error) {
      status.textContent = signal.aborted ? 'Offline setup was cancelled.' : 'Offline setup could not finish. ' + error.message;
    }
  });
}

element('prepare-offline').onclick = () => checkOfflineSetup();

element('runtime').onchange = () => {
  update();
  if (!selected) return;
  start(async () => {
    await unload();
    setStatus('Runtime changed. Select Extract text to load Mirage.');
  });
};

function show(value) {
  element('result').textContent = JSON.stringify(value, null, 2);
  element('raw-result').hidden = false;
  element('empty-result').hidden = true;
}

function resetResults() {
  element('pages').replaceChildren();
  invoiceRawText = undefined;
  element('invoice-review').reset();
  element('invoice-review').hidden = true;
  element('result').textContent = '';
  element('raw-result').hidden = true;
  element('raw-result').open = false;
  element('export-tools').open = false;
  element('empty-result').hidden = false;
}

function recordText(record) {
  try {
    const raw = JSON.parse(record.raw);
    if (Array.isArray(raw.text)) return raw.text.map(line => line.string).join('\n');
    return typeof raw.text === 'string' ? raw.text : null;
  } catch {
    return null;
  }
}

function addPage(record, index) {
  const section = document.createElement('section');
  section.className = 'page';
  const heading = document.createElement('h3');
  heading.textContent = 'Page ' + index + ' · ' + (record.source === 'pdf-text' ? 'PDF text' : 'Mirage OCR');
  const copy = document.createElement('button');
  copy.textContent = 'Copy text';
  copy.setAttribute('aria-label', 'Copy text from page ' + index);
  const text = recordText(record);
  copy.disabled = !text;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'Copied';
      copy.setAttribute('aria-label', 'Copy text from page ' + index + ' again');
    } catch {
      setStatus('Clipboard access failed. Select and copy the text from page ' + index + '.', 'error');
    }
  };
  const header = document.createElement('header');
  header.append(heading, copy);
  const content = document.createElement('p');
  content.textContent = text || 'No text detected. Check the raw result for details.';
  section.append(header, content);
  element('pages').append(section);
}

const invoiceReview = element('invoice-review');
invoiceReview.onsubmit = event => {
  event.preventDefault();
  if (!invoices || invoiceRawText === undefined) return;
  const fields = Object.fromEntries(Object.keys(invoiceLabels).map(name => [name, invoiceReview.elements.namedItem(name).value]));
  const invalid = invoiceAmountFields.find(name => {
    const amount = invoiceAmount(fields[name], fields.currency);
    return amount === null || (name === 'invoiceTotal' && amount === '');
  });
  if (invalid) {
    setStatus(invoiceLabels[invalid] + ' needs a number, such as 250.75.', 'error');
    invoiceReview.elements.namedItem(invalid).focus();
    return;
  }
  const rawText = invoiceRawText;
  void start(async () => {
    await invoices.save(fields, rawText);
    setStatus('Invoice saved.');
  });
};

element('file').onchange = () => {
  fileSelectedAt = element('file').files.length ? performance.now() : undefined;
  update();
};
element('prompt').oninput = update;
element('run').onclick = () => start(async signal => {
  const file = element('file').files[0];
  const name = selected || 'Mirage';
  const method = models[name].method;
  const records = [];
  result = null;
  proposed = null;
  update();
  resetResults();
  element('result-placeholder').textContent = 'Results will appear here.';
  if (method !== 'propose' && (!file || file.size > 64 * 1024 * 1024)) {
    throw new Error('Select a file up to 64 MiB');
  }
  const startTime = performance.now();
  if (!selected && method !== 'ocr') await loadModel(name, signal);
  signal.throwIfAborted();
  const runtimeName = element('runtime').selectedOptions[0].textContent;
  if (method === 'ocr') {
    let pageCount;
    const progress = element('progress');
    progress.removeAttribute('value');
    progress.hidden = false;
    setStatus('Opening document…');
    const forceOcr = element('extraction-mode').value === 'ocr';
    for await (const input of documentPages(file, signal, { onPageCount: count => { pageCount = count; }, forceOcr })) {
      signal.throwIfAborted();
      const page = records.length + 1;
      let response;
      if (input.source === 'pdf-text') {
        response = { source: input.source, raw: JSON.stringify({ text: input.text }) };
      } else {
        if (!selected) await loadModel(name, signal);
        signal.throwIfAborted();
        setStatus('Reading page ' + page + ' of ' + pageCount + ' with Mirage…');
        const { image } = input;
        response = { ...await engine.call('ocr', image, [image.pixels.buffer]), source: input.source };
      }
      records.push(response);
      addPage(response, page);
      show({ pages: records });
      progress.max = pageCount;
      progress.value = page;
    }
    const rawText = records.map(recordText).join('\n');
    const fields = invoiceFields(rawText);
    if (fields) {
      for (const [name, value] of Object.entries(fields)) invoiceReview.elements.namedItem(name).value = value;
      invoiceRawText = rawText;
      invoiceReview.hidden = false;
    }
    setStatus('Extracted ' + records.length + (records.length === 1 ? ' page.' : ' pages.'));
  } else if (method === 'transcribe') {
    setStatus('Transcribing audio…');
    const samples = await audioSamples(file, signal);
    signal.throwIfAborted();
    records.push(await engine.call('transcribe', { samples }, [samples.buffer]));
    setStatus('Transcription complete.');
  } else {
    const prompt = element('prompt').value.trim();
    if (!prompt) throw new Error('Enter a Needle prompt');
    const response = await engine.call('propose', { prompt, tools });
    records.push(response);
    try {
      proposed = approvedCall(response.raw);
      setStatus('Review the proposed tool call before approval.');
    } catch (error) { setStatus(error.message, 'error'); }
  }
  signal.throwIfAborted();
  const hasPdfText = records.some(record => record.source === 'pdf-text');
  const pdfOnly = method === 'ocr' && records.every(record => record.source === 'pdf-text');
  result = { model: pdfOnly ? 'PDF.js' : hasPdfText ? 'PDF.js + Mirage' : name, runtime: pdfOnly ? 'PDF.js text layer' : runtimeName,
    totalMs: performance.now() - startTime,
    ...(method !== 'propose' && fileSelectedAt !== undefined
      ? { selectionToResultMs: performance.now() - fileSelectedAt } : {}),
    records };
  show(proposed ? { ...result, proposedTool: { name: proposed.name, arguments: proposed.args } } : result);
});

element('approve').onclick = () => start(async () => {
  if (!proposed) return;
  const call = proposed;
  proposed = null;
  update();
  const client = await prepareGuest();
  const started = performance.now();
  const output = await client.call(call.method, call.args);
  result = { ...result, tool: { name: call.name, arguments: call.args, output, executionMs: performance.now() - started } };
  show(result);
});

element('cancel').onclick = () => {
  stopWorkers();
  setStatus('Task cancelled. Start the guest or load a model to continue.');
  void active?.then(async () => { if (!stopped) { await refreshStates(); update(); } });
};

function exportData() {
  const stem = element('filename').value.trim();
  if (!validName(stem)) throw new Error('Use letters, numbers, periods, underscores or hyphens in the filename.');
  const format = element('format').value;
  const extension = { JSON: 'json', TXT: 'txt', Markdown: 'md' }[format];
  const text = result.records.map(record => recordText(record) ?? record.raw).join('\n\n');
  const body = format === 'JSON' ? JSON.stringify(result, null, 2)
    : (format === 'Markdown' ? '# ' + result.model + '\n\n' : '') +
      text + (result.tool ? '\n\n' + JSON.stringify(result.tool, null, 2) : '');
  return { name: stem + '.' + extension, blob: new Blob([body], {
    type: format === 'JSON' ? 'application/json' : 'text/plain',
  }) };
}

element('export').textContent = typeof showSaveFilePicker === 'function' ? 'Save export…' : 'Download';
element('export').onclick = async () => {
  try {
    const { name, blob } = exportData();
    if (typeof showSaveFilePicker !== 'function') {
      localDownload(blob, name);
      setStatus('Download requested for ' + name);
      return;
    }
    const handle = await showSaveFilePicker({ suggestedName: name });
    const stream = await handle.createWritable();
    await stream.write(blob);
    await stream.close();
    setStatus('Saved ' + handle.name);
  } catch (error) {
    if (error.name !== 'AbortError') setStatus(error.message, 'error');
  }
};

async function save(name, blob, signal) {
  if (!validName(name)) throw new Error('Filename cannot be used in the workspace');
  if (blob.size > 64 * 1024 * 1024) throw new Error('Workspace files must be at most 64 MiB');
  const client = await prepareGuest();
  const bytes = new Uint8Array(await readBlob(blob, signal));
  await client.call('save', { name, bytes }, [bytes.buffer]);
  setStatus('Saved /data/cactus-workspace/' + name);
  await listFiles(client);
}

element('save-input').onclick = () => start(async signal => {
  const file = element('file').files[0];
  await save(file.name, file, signal);
});
element('save-result').onclick = () => start(async signal => {
  const { name, blob } = exportData();
  await save(name, blob, signal);
});
async function listFiles(client) {
  const names = await client.call('list');
  element('files').replaceChildren(...names.map(name => {
    const item = document.createElement('li');
    item.textContent = name;
    return item;
  }));
}
element('list').onclick = () => start(async () => listFiles(await prepareGuest()));
element('boot').onclick = () => start(async () => {
  const client = await prepareGuest();
  await listFiles(client);
  setStatus('Unkernel is ready.');
});
element('shell').onclick = () => start(async () => {
  const command = element('command').value.trim();
  if (!command) return;
  const response = await (await prepareGuest()).call('command', { command });
  element('terminal').textContent = response.stdout + response.stderr + '\nExit ' + response.exitCode;
});

element('install-git').onclick = () => {
  if (!relay || !confirm('Download and install Git from the guest Debian package sources?')) return;
  start(async () => {
    setStatus('Installing Git in Unkernel…');
    const response = await (await prepareGuest()).call('installGit');
    element('terminal').textContent = response.stdout + response.stderr;
    setStatus('Git is available in the guest shell.');
  });
};

function network(next) {
  return start(async () => {
    guest?.close();
    guest = undefined;
    relay = next;
    try {
      const client = await prepareGuest();
      const status = await client.call('boot', { relay });
      element('network').textContent = next
        ? 'Guest networking enabled · ' + (status.stdout.trim() || 'no route reported')
        : 'Guest network disabled';
    } catch (error) {
      relay = '';
      element('network').textContent = 'Guest network disabled';
      throw error;
    }
  });
}
element('enable-network').onclick = () => {
  try {
    const url = new URL(element('relay').value);
    if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash) {
      throw new Error('Enter a WSS relay URL without credentials');
    }
    if (confirm('Restart Unkernel and enable guest networking via ' + url.origin + '?')) network(url.href);
  } catch (error) { setStatus(error.message, 'error'); }
};
element('disable-network').onclick = () => {
  const previous = active;
  stopWorkers();
  setStatus('Guest networking disabled. The guest and any active model stopped.');
  if (previous) void previous.then(async () => { await refreshStates(); update(); });
  else void refreshStates().then(update);
};
element('github').onclick = () => {
  if (confirm('Open GitHub in a regular browser tab? Select and submit any files yourself.')) {
    window.open('https://github.com/', '_blank', 'noopener,noreferrer');
  }
};

element('stop').onclick = () => {
  stopped = true;
  element('offline-status').textContent = 'Reload the workspace to check offline readiness.';
  invoices?.close();
  invoices = undefined;
  stopWorkers();
  result = null;
  element('file').value = '';
  fileSelectedAt = undefined;
  element('prompt').value = '';
  element('relay').value = '';
  element('command').value = '';
  resetResults();
  element('result-placeholder').textContent = 'Reload the page to start the workspace again.';
  element('terminal').textContent = '';
  element('files').replaceChildren();
  setStatus('Workspace stopped.');
  update();
  element('erase').returnValue = 'cancel';
  element('erase').showModal();
};

element('erase').onclose = async () => {
  if (element('erase').returnValue !== 'erase') {
    setStatus('Workspace stopped. Reload the page to start it again.');
    return;
  }
  setStatus('Erasing the workspace…');
  try {
    await active;
    await caches.delete(cacheName);
    const databases = ['kwdisk:cactus-workspace-v1', invoiceDatabaseName];
    for (const database of databases) {
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(database);
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('A browser connection still holds a workspace database'));
      });
    }
    const remaining = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : null;
    if (await caches.has(cacheName) || remaining?.some(entry => databases.includes(entry.name))) {
      throw new Error('Application storage remains after cleanup');
    }
    setStatus(remaining
      ? 'Erased model cache and verified removal of the Unkernel disk and saved invoices. Reload to start again.'
      : 'Erased model cache and removed the disk and invoice databases. This browser cannot enumerate databases to verify absence.');
  } catch (error) { setStatus('Cleanup incomplete: ' + error.message); }
};

function closeWorkspace() {
  if (!ownsWorkspace) return;
  ownsWorkspace = false;
  invoices?.close();
  invoices = undefined;
  stopWorkers();
}

update();
if (!navigator.locks) setStatus('This browser cannot lock the workspace. Use a secure context and a supported browser.');
else navigator.locks.request('cactus-workspace-v1', { ifAvailable: true }, async lock => {
  if (!lock) { setStatus('The workspace is already open in another tab. Close that tab and reload.'); return; }
  const locked = new Promise(resolve => { releaseLock = resolve; });
  ownsWorkspace = true;
  try {
    invoices = savedInvoices(element('saved-invoices'));
    await refreshStates();
    try {
      if (await hasOfflineInvoiceSetup()) void checkOfflineSetup(true);
    } catch (error) {
      element('offline-status').textContent = 'Could not check offline setup. ' + error.message;
    }
    update();
    setStatus('Workspace ready. Load a model or start Unkernel.');
    await locked;
  } finally {
    closeWorkspace();
    update();
  }
}).catch(error => setStatus(error.message, 'error'));
window.addEventListener('pagehide', () => {
  closeWorkspace();
  releaseLock?.();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

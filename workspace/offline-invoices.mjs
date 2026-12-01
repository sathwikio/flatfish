import { prepareOfflinePdf, warmFileWorker } from './files.mjs';
import { cacheName, cactusWorker, initializeModel, modelURL, modelWeights } from './models.mjs';

const setupMarker = new URL('./offline-invoices-v1', import.meta.url);

export async function hasOfflineInvoiceSetup() {
  return Boolean(await caches.match(setupMarker, { cacheName }));
}

export async function prepareOfflineInvoices(invoices, signal, { cachedOnly = false } = {}) {
  const cache = await caches.open(cacheName);
  if (cachedOnly && !await cache.match(modelURL('Mirage'))) {
    throw new Error('The cached Mirage model is missing. Run setup again.');
  }
  await prepareOfflinePdf(signal);
  await warmFileWorker('image', signal);
  await invoices.checkStorage();
  signal.throwIfAborted();

  const weights = await modelWeights('Mirage', signal, () => {});
  const client = cactusWorker();
  const abort = () => client.close();
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    await initializeModel(client, 'Mirage', weights);
    signal.throwIfAborted();
    if (!cachedOnly) await cache.put(setupMarker, new Response('ready'));
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', abort);
    client.close();
  }
}

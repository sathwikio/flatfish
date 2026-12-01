import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openInvoiceProfile, quitInvoiceProfile } from './invoice-browser-profile.mjs';

const root = await mkdtemp(join(tmpdir(), 'flatfish-offline-'));
const readiness = 'Ready for offline invoice processing.';
let context;

async function open(offline = false) {
  const profile = await openInvoiceProfile(root, {
    offline,
    // Prove that setup cached Mirage even though localhost remains reachable.
    configure: offline ? browser => browser.route('**/mirage.cact', route => route.abort()) : undefined,
  });
  context = profile.context;
  return profile.page;
}

function setup(page) {
  return page.getByRole('region', { name: 'Offline invoice setup' });
}

try {
  let page = await open();
  const prepare = setup(page).getByRole('button', { name: 'Prepare offline invoice processing' });
  await setup(page).getByText('Offline setup is incomplete.').waitFor({ timeout: 3000 });
  const pdfWorker = '**/pdf.worker.mjs';
  await page.route(pdfWorker, route => route.fulfill({ contentType: 'text/javascript', body: 'export const broken = ;' }));
  await prepare.click();
  await setup(page).getByText(/Offline setup could not finish/).waitFor();
  assert.equal(await setup(page).getByText(readiness, { exact: true }).count(), 0);
  await page.unroute(pdfWorker);
  await page.reload();
  await setup(page).getByText('Offline setup is incomplete.').waitFor();

  const wasm = '**/vendor/cactus/cactus.wasm';
  await page.route(wasm, route => route.abort());
  await prepare.click();
  await setup(page).getByText(/Offline setup could not finish/).waitFor();
  assert.equal(await setup(page).getByText(readiness, { exact: true }).count(), 0);
  await page.unroute(wasm);
  await prepare.click();
  await setup(page).getByText(readiness, { exact: true }).waitFor();
  assert.equal(await page.getByRole('form', { name: 'Review invoice' }).count(), 0);
  await quitInvoiceProfile(context, page);

  page = await open(true);
  await setup(page).getByText(readiness, { exact: true }).waitFor();
  const scan = await readFile(new URL('../fixture/synthetic-scanned-invoice.pdf', import.meta.url));
  await page.getByLabel('PDF or image').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: scan });
  await page.getByRole('button', { name: 'Extract text', exact: true }).click();
  const review = page.getByRole('form', { name: 'Review invoice' });
  await review.waitFor();
  assert.equal(await review.getByLabel('Currency', { exact: true }).inputValue(), 'CAD');
  const total = review.getByLabel('Invoice total', { exact: true });
  assert.equal(await total.inputValue(), '242.95');
  await page.getByText('Raw result', { exact: true }).click();
  const extraction = JSON.parse(await page.getByLabel('Raw inference result').textContent());
  assert.equal(extraction.runtime, 'Official Cactus WebAssembly');
  assert.deepEqual(extraction.records.map(record => record.source), ['mirage-ocr']);
  const raw = await page.getByRole('region', { name: 'Raw extracted text' }).getByRole('paragraph').textContent();
  await total.fill('250.00');
  await review.getByRole('button', { name: 'Save invoice', exact: true }).click();
  const saved = page.getByRole('region', { name: 'Saved invoices' });
  await saved.getByText('Invoice saved.', { exact: true }).waitFor();
  const invoiceNumber = await review.getByLabel('Invoice number', { exact: true }).inputValue();
  await quitInvoiceProfile(context, page);

  page = await open(true);
  await page.getByRole('region', { name: 'Saved invoices' }).getByRole('button', { name: invoiceNumber, exact: true }).click();
  const detail = page.getByRole('region', { name: 'Saved invoice details' });
  assert.equal(await detail.getByLabel('Invoice total', { exact: true }).inputValue(), '250.00');
  assert.equal(await detail.getByLabel('Saved raw extracted text').textContent(), raw);
  console.log('Offline setup, image-only PDF OCR, SQLite save and full browser restart passed.');
} finally {
  await context?.close();
  await rm(root, { recursive: true, force: true });
}

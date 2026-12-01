import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openInvoiceProfile, quitInvoiceProfile } from './invoice-browser-profile.mjs';
import { extractInvoice, saveReviewedInvoice } from './reviewed-invoice-browser.mjs';
import { invoiceFixture, sparseInvoiceFixture } from './invoice-fixtures.mjs';

const root = await mkdtemp(join(tmpdir(), 'flatfish-csv-'));
let context;

try {
  let page;
  ({ context, page } = await openInvoiceProfile(root, { offline: true }));
  const review = await extractInvoice(page, invoiceFixture);
  await review.getByLabel('Invoice total', { exact: true }).fill('unknown');
  await review.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Invoice total needs a number' }).waitFor();
  await saveReviewedInvoice(page, review, { 'Vendor name': 'Harbour Paper, "Supply"', 'Invoice total': 'CAD 250,75' });
  const sparse = await extractInvoice(page, sparseInvoiceFixture);
  await saveReviewedInvoice(page, sparse, { 'Vendor name': 'Other Supplier', 'Invoice number': 'INV-NEWER' });

  const saved = page.getByRole('region', { name: 'Saved invoices' });
  const other = saved.getByRole('button', { name: 'INV-NEWER', exact: true });
  const original = saved.getByRole('button', { name: 'INV-2026-0147', exact: true });
  await other.waitFor();
  await original.waitFor();
  await saved.getByRole('searchbox').fill('Other Supplier');
  await original.waitFor({ state: 'detached' });
  assert.equal(await other.count(), 1);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    saved.getByRole('button', { name: 'Download all invoices as CSV', exact: true }).click({ timeout: 3000 }),
  ]);
  assert.equal(download.suggestedFilename(), 'flatfish-invoices.csv');
  const path = process.env.FLATFISH_CSV_TEST_OUTPUT || join(root, 'flatfish-invoices.csv');
  await download.saveAs(path);
  const rows = JSON.parse(execFileSync('python3', [
    '-c', 'import csv, json, sys; print(json.dumps(list(csv.reader(open(sys.argv[1], encoding="utf-8", newline="")))))', path,
  ], { encoding: 'utf8' }));
  assert.deepEqual(rows, [
    ['Vendor Name', 'Invoice Number', 'Invoice Date', 'Due Date', 'Currency', 'Subtotal', 'Tax Total', 'Invoice Total'],
    ['Other Supplier', 'INV-NEWER', '2026-11-30', '', 'CAD', '', '', '242.95'],
    ['Harbour Paper, "Supply"', 'INV-2026-0147', '2026-11-30', '2026-12-30', 'CAD', '215.00', '27.95', '250.75'],
  ]);
  await quitInvoiceProfile(context, page);
  console.log('Offline CSV download passed with a filtered list, two rows, corrected amounts, and blank optional fields.');
} finally {
  await context?.close();
  await rm(root, { recursive: true, force: true });
}

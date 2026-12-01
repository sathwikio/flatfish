import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { invoiceFixture as fixture, sparseInvoiceFixture as sparse } from './invoice-fixtures.mjs';

const root = await mkdtemp(join(tmpdir(), 'flatfish-invoices-'));
const profile = join(root, 'original');
const backup = join(root, 'backup.sqlite');
const url = 'http://127.0.0.1:8080/workspace/index.html';
let context;
async function open(userDataDir, offline = false) {
  context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: process.env.CHROMIUM_PATH,
    ...(offline ? { proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' } } : {}),
  });
  const page = context.pages()[0] ?? await context.newPage();
  if (offline) {
    const external = await context.newPage();
    try {
      await assert.rejects(external.goto('https://example.com'), /ERR_PROXY_CONNECTION_FAILED/);
    } finally {
      await external.close();
    }
  }
  // Chrome may restore tabs from the previous session. Give this test the workspace lock.
  for (const tab of context.pages()) if (tab !== page) await tab.close();
  assert.equal((await page.goto(url)).status(), 200);
  await page.getByRole('status').filter({ hasText: 'Workspace ready' }).waitFor({ timeout: 10000 });
  return page;
}

const saved = page => page.getByRole('region', { name: 'Saved invoices' });
async function save(page, buffer, corrections) {
  await page.getByLabel('PDF or image').setInputFiles({ name: 'invoice.pdf', mimeType: 'application/pdf', buffer });
  await page.getByRole('button', { name: 'Extract text', exact: true }).click();
  const review = page.getByRole('form', { name: 'Review invoice' });
  await review.waitFor();
  const expectedRaw = await page.getByRole('region', { name: 'Raw extracted text' }).getByRole('paragraph').textContent();
  for (const [label, value] of Object.entries(corrections)) await review.getByLabel(label, { exact: true }).fill(value);
  await review.getByRole('button', { name: 'Save invoice', exact: true }).click({ timeout: 3000 });
  await saved(page).getByText('Invoice saved.', { exact: true }).waitFor();
  return expectedRaw;
}

async function verifyOlder(page, raw) {
  const invoices = saved(page);
  const rows = invoices.getByRole('row').filter({ has: page.getByRole('cell') });
  await rows.nth(1).waitFor({ timeout: 5000 });
  assert.match(await rows.first().textContent(), /New Supplier.*INV-NEWER.*2026-11-30.*CAD 242\.95/);
  assert.match(await rows.nth(1).textContent(), /Harbour Paper Supply.*INV-2026-0147.*2026-11-30.*CAD 250\.00/);
  const search = invoices.getByRole('searchbox');
  for (const query of ['paper sup', '2026-014']) {
    await search.fill('');
    await rows.nth(1).waitFor({ timeout: 5000 });
    await search.fill(query);
    await rows.nth(1).waitFor({ state: 'detached' });
    await invoices.getByRole('button', { name: 'INV-2026-0147', exact: true }).click();
    const detail = invoices.getByRole('region', { name: 'Saved invoice details' });
    await detail.waitFor();
    const values = {
      'Vendor name': 'Harbour Paper Supply',
      'Invoice number': 'INV-2026-0147',
      'Invoice date': '2026-11-30',
      'Due date (optional)': '',
      Currency: 'CAD',
      'Subtotal (optional)': '',
      'Tax total (optional)': '',
      'Invoice total': '250.00',
    };
    for (const [label, value] of Object.entries(values)) {
      assert.equal(await detail.getByLabel(label, { exact: true }).inputValue(), value, label);
    }
    assert.equal(await detail.getByLabel('Saved raw extracted text').textContent(), raw);
    await detail.getByRole('button', { name: 'Close details' }).click();
  }
}

try {
  let page = await open(profile);
  const raw = await save(page, sparse, { 'Invoice total': '250.00' });
  await save(page, fixture, { 'Vendor name': 'New Supplier', 'Invoice number': 'INV-NEWER' });
  await saved(page).getByRole('button', { name: 'INV-NEWER', exact: true }).waitFor({ timeout: 5000 });
  await page.goto('about:blank');
  await context.close();

  page = await open(profile, true);
  await verifyOlder(page, raw);
  await saved(page).getByText('SQLite backup and restore', { exact: true }).click();
  const downloading = page.waitForEvent('download');
  await saved(page).getByRole('button', { name: 'Download SQLite backup' }).click();
  await (await downloading).saveAs(backup);
  assert.equal((await readFile(backup)).subarray(0, 16).toString(), 'SQLite format 3\0');
  await context.close();

  page = await open(join(root, 'restored'), true);
  await saved(page).getByText('No saved invoices.', { exact: true }).waitFor();
  await saved(page).getByText('SQLite backup and restore', { exact: true }).click();
  await saved(page).getByLabel('SQLite backup file').setInputFiles(backup);
  page.once('dialog', dialog => dialog.accept());
  await saved(page).getByRole('button', { name: 'Restore backup' }).click();
  await saved(page).getByText('Backup restored.', { exact: true }).waitFor();
  await verifyOlder(page, raw);
  const backupInput = saved(page).getByLabel('SQLite backup file');
  await backupInput.setInputFiles({ name: 'invalid.sqlite', mimeType: 'application/vnd.sqlite3', buffer: Buffer.from('Invalid database') });
  page.once('dialog', dialog => dialog.accept());
  await saved(page).getByRole('button', { name: 'Restore backup' }).click();
  await saved(page).getByText(/Could not restore the backup/).waitFor();
  await saved(page).getByRole('searchbox').fill('');
  await verifyOlder(page, raw);
  console.log('Saved invoices passed offline browser restart, search, fresh-profile SQLite restoration, and invalid-backup rejection.');
} catch (error) {
  const page = context?.pages()[0];
  if (page && !page.isClosed()) {
    console.error('Workspace status:', await page.getByRole('status').allTextContents());
    console.error('Open tabs:', context.pages().map(tab => tab.url()));
  }
  throw error;
} finally {
  await context?.close();
  await rm(root, { recursive: true, force: true });
}

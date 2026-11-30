import { chromium } from 'playwright-core';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';

const root = new URL('../fixture/', import.meta.url);
const fixture = name => fileURLToPath(new URL(name, root));
const url = new URL(process.env.FLATFISH_SMOKE_URL ?? 'http://127.0.0.1:8080/workspace/index.html');
if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
  throw new Error('Run the smoke test against a loopback Flatfish server.');
}
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }),
  headless: true,
});
try {
  // The browser gets a new profile. The erase check affects only this test context.
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  const status = text => page.locator('#status').filter({ hasText: text }).waitFor({ timeout: 90000 });
  const raw = async () => JSON.parse(await page.locator('#result').textContent());
  const nav = async () => {
    await status('Workspace ready');
    await page.getByText('Models and input files', { exact: true }).click();
    await page.getByText('Unkernel guest', { exact: true }).click();
    await page.getByText('Benchmarks and workspace controls', { exact: true }).click();
  };
  const run = async (name, completion) => {
    await page.locator('#file').setInputFiles(fixture(name));
    await page.locator('#run').click();
    await status(completion);
  };
  const model = name => page.locator('#models').getByRole('button', { name: new RegExp('^' + name + ' ·') });
  const results = [];

  await page.goto(url.href);
  await nav();
  assert.equal(await page.locator('#runtime').inputValue(), 'wasm');
  await run('synthetic-supplier-invoice-20261130.pdf', 'Extracted 1 page.');
  await page.getByRole('button', { name: 'Check invoice', exact: true }).click();
  const invoice = await raw();
  assert.equal(invoice.records[0].source, 'pdf-text');
  assert.equal(invoice.invoiceReview.decision, 'ready');
  assert.equal(invoice.invoiceReview.fields.total, 24295);
  results.push('PDF text extraction and invoice review');

  await model('Mirage').click();
  await status('Mirage ready');
  await context.setOffline(true);
  await run('smoke.png', 'Extracted 1 page.');
  assert.match((await raw()).records[0].raw, /Mirage test page 01/);
  results.push('Warm offline Mirage image');

  await context.setOffline(false);
  await run('scan.pdf', 'Extracted 5 pages.');
  const pdf = await raw();
  assert.equal(pdf.records.length, 5);
  assert.ok(pdf.records.every(record => record.source === 'mirage-ocr'));
  results.push('Five-page scan falls back to Mirage');

  await page.getByText('Export or save result', { exact: true }).click();
  await page.locator('#save-result').click();
  await status('Saved /data/cactus-workspace/result.json');
  await model('Mirage').click();
  await status('unloaded');
  await page.reload();
  await nav();
  await page.getByRole('button', { name: /Mirage.*cached/ }).waitFor();
  await page.locator('#list').click();
  await page.locator('#files li').filter({ hasText: 'result.json' }).waitFor();
  results.push('Persistence and cached unload');

  await page.route('**/mirage.cact', route => route.abort());
  await model('Mirage').click();
  await status('Mirage ready');
  results.push('Reload with model download blocked');

  await model('Needle').click();
  await status('Needle ready');
  await page.locator('#prompt').fill('List all saved workspace files.');
  await page.locator('#run').click();
  await page.locator('#approve').waitFor();
  const proposal = await raw();
  assert.equal(proposal.proposedTool.name, 'list_workspace_files');
  assert.equal(proposal.tool, undefined);
  await page.locator('#approve').click();
  await page.locator('#result').filter({ hasText: 'executionMs' }).waitFor({ state: 'attached' });
  assert.deepEqual((await raw()).tool.output, ['result.json']);
  results.push('Needle requires explicit approval before guest tool execution');

  await page.locator('#stop').click();
  await page.getByRole('button', { name: 'Keep saved data' }).click();
  await status('Workspace stopped');
  await page.reload();
  await nav();
  await page.locator('#list').click();
  await page.locator('#files li').filter({ hasText: 'result.json' }).waitFor();
  results.push('Stop and cancel preserve guest data');

  await page.locator('#stop').click();
  await page.getByRole('button', { name: 'Permanently erase' }).click();
  await status(/Erased model cache and (?:verified removal of the Unkernel disk|removed the disk database)/);
  await page.reload();
  await nav();
  await page.getByRole('button', { name: /Mirage.*Not downloaded/ }).waitFor();
  await page.locator('#list').click();
  await page.locator('#list:enabled').waitFor();
  assert.equal(await page.locator('#files li').count(), 0);
  results.push('Erase clears model weights and guest files in the test profile');

  assert.deepEqual(errors, []);
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}

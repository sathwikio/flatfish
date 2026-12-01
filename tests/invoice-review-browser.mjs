import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const sample = new URL('../fixture/synthetic-supplier-invoice-20261130.pdf', import.meta.url);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto('http://127.0.0.1:8080/workspace/index.html');
  const extract = async file => {
    await page.getByLabel('PDF or image').setInputFiles(file);
    await page.getByRole('button', { name: 'Extract text', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Extracted 1 page.' }).waitFor();
  };
  const review = page.getByRole('form', { name: 'Review invoice' });
  const fixture = await readFile(sample);
  await extract({ name: 'invoice.pdf', mimeType: 'application/pdf', buffer: fixture });
  await review.waitFor({ timeout: 2000 });

  const fields = [
    ['Vendor name', 'Harbour Paper Supply', 'Harbour Paper'],
    ['Invoice number', 'INV-2026-0147', 'INV-2026-0148'],
    ['Invoice date', '2026-11-30', '2026-11-29'],
    ['Due date (optional)', '2026-12-30', '2026-12-31'],
    ['Currency', 'CAD', 'USD'],
    ['Subtotal (optional)', '215.00', '220.00'],
    ['Tax total (optional)', '27.95', '28.60'],
    ['Invoice total', '242.95', '248.60'],
  ];
  const raw = page.getByRole('region', { name: 'Raw extracted text' });
  const originalText = await raw.textContent();
  assert.match(originalText, /242\.95/);
  const textBox = await raw.boundingBox();
  const formBox = await review.boundingBox();
  assert.ok(textBox.x + textBox.width <= formBox.x, 'Review form should sit beside the extracted text');
  for (const [label, original, correction] of fields) {
    const input = review.getByLabel(label, { exact: true });
    assert.equal(await input.inputValue(), original, label);
    await input.fill(correction);
    assert.equal(await input.inputValue(), correction, label);
    assert.equal(await raw.textContent(), originalText, label);
  }

  // Blank out the optional PDF text literals without shifting PDF byte offsets.
  const sparse = fixture.toString('latin1').replace(
    /\((?:Due date|2026-12-30|Subtotal|215\.00|HST \\\(13%\\\)|27\.95)\) Tj/g,
    match => match.replace(/(?<=\().*(?=\) Tj$)/, text => ' '.repeat(text.length)),
  );
  await extract({ name: 'invoice-without-optionals.pdf', mimeType: 'application/pdf', buffer: Buffer.from(sparse, 'latin1') });
  const blankFields = new Set(['Due date (optional)', 'Subtotal (optional)', 'Tax total (optional)']);
  for (const [label, original] of fields) {
    assert.equal(await review.getByLabel(label, { exact: true }).inputValue(), blankFields.has(label) ? '' : original, label);
  }
  assert.equal(await review.evaluate(form => form.checkValidity()), true);
  const blankNumber = fixture.toString('latin1').replace('(INV-2026-0147) Tj', '(             ) Tj');
  await extract({ name: 'invoice-with-blank-number.pdf', mimeType: 'application/pdf', buffer: Buffer.from(blankNumber, 'latin1') });
  assert.equal(await review.getByLabel('Invoice number', { exact: true }).inputValue(), '');
  console.log('Invoice review passed for the CAD fixture, all eight edits, and blank optional fields.');
} finally {
  await browser.close();
}

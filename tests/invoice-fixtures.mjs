import { readFile } from 'node:fs/promises';

export const invoiceFixture = await readFile(new URL('../fixture/synthetic-supplier-invoice-20261130.pdf', import.meta.url));

// Blank the optional PDF text literals while preserving the PDF's byte offsets.
export const sparseInvoiceFixture = Buffer.from(invoiceFixture.toString('latin1').replace(
  /\((?:Due date|2026-12-30|Subtotal|215\.00|HST \\\(13%\\\)|27\.95)\) Tj/g,
  match => match.replace(/(?<=\().*(?=\) Tj$)/, text => ' '.repeat(text.length)),
), 'latin1');

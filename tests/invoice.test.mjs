import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceFields } from '../workspace/invoice.mjs';

test('blank invoice values do not consume nearby labels or line items', () => {
  const fields = invoiceFields([
    'Invoice',
    'Vendor:',
    'Invoice number: Due date 2026-12-30',
    'Currency:',
    'Tax: 4.00',
    'Subtotal:',
    '12.00 Widget',
    'Total: 10.00',
  ].join('\n'));
  for (const name of ['vendor', 'invoiceNumber', 'currency', 'subtotal']) {
    assert.equal(fields[name], '', name);
  }
  assert.equal(fields.invoiceTotal, '10.00');
});

test('recognizes an invoice headed with an abbreviated invoice number', () => {
  const fields = invoiceFields('TAX INVOICE No. INV-123\nVendor: Harbour Paper Supply\nCurrency: CAD\nGrand total: 242.95');
  assert.equal(fields.invoiceNumber, 'INV-123');
  assert.equal(fields.invoiceTotal, '242.95');
});

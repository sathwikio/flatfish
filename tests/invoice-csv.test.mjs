import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceCsv } from '../workspace/invoice-csv.mjs';

test('quotes spreadsheet cells and keeps decimal amounts numeric', () => {
  const { csv, hasInvalidAmounts } = invoiceCsv([{
    vendor: 'Harbour, "Paper"\nSupply',
    invoiceNumber: '=1+1',
    invoiceDate: '2026-11-30',
    dueDate: '',
    currency: 'CAD',
    subtotal: '1,200.00',
    taxTotal: ' +25.00 ',
    invoiceTotal: 'CAD -100,50',
    rawText: 'Excluded from CSV.',
  }]);
  assert.equal(hasInvalidAmounts, false);
  assert.equal(csv.split('\r\n')[1], `"Harbour, ""Paper""\nSupply",'=1+1,2026-11-30,,CAD,1200.00,25.00,-100.50`);
});

test('an empty invoice store downloads headers only', () => {
  assert.equal(invoiceCsv([]).csv, 'Vendor Name,Invoice Number,Invoice Date,Due Date,Currency,Subtotal,Tax Total,Invoice Total\r\n');
});

test('preserves invalid legacy amounts as text and flags them', () => {
  const invoice = {
    vendor: 'Legacy supplier', invoiceNumber: 'INV-1', invoiceDate: '2026-11-30',
    dueDate: '', currency: 'CAD', subtotal: '', taxTotal: '', invoiceTotal: 'unknown',
  };
  const { csv, hasInvalidAmounts } = invoiceCsv([invoice]);
  assert.equal(hasInvalidAmounts, true);
  assert.match(csv, /Legacy supplier,INV-1,2026-11-30,,CAD,,,unknown\r\n/);
});

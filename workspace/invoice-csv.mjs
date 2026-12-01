import { invoiceAmount, invoiceAmountFields } from './invoice-store.mjs';

const columns = {
  vendor: 'Vendor Name',
  invoiceNumber: 'Invoice Number',
  invoiceDate: 'Invoice Date',
  dueDate: 'Due Date',
  currency: 'Currency',
  subtotal: 'Subtotal',
  taxTotal: 'Tax Total',
  invoiceTotal: 'Invoice Total',
};

export const invoiceCsvFields = Object.keys(columns);
const amounts = new Set(invoiceAmountFields);

function textCell(value) {
  // Quoting handles CSV separators but cannot prevent a spreadsheet from running a formula.
  const text = /^\s*[=+@-]/u.test(value) ? "'" + value : value;
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function invoiceCsv(invoices) {
  const lines = [Object.values(columns).join(',')];
  let hasInvalidAmounts = false;
  for (const invoice of invoices) {
    const cells = invoiceCsvFields.map(field => {
      const value = invoice[field];
      if (amounts.has(field)) {
        const numeric = invoiceAmount(value, invoice.currency);
        if (numeric !== null) return numeric;
        hasInvalidAmounts = true;
      }
      return textCell(value);
    });
    lines.push(cells.join(','));
  }
  return { csv: lines.join('\r\n') + '\r\n', hasInvalidAmounts };
}

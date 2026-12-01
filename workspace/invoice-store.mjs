export const invoiceDatabaseName = 'flatfish-invoices-v1';

export const invoiceLabels = {
  vendor: 'Vendor name',
  invoiceNumber: 'Invoice number',
  invoiceDate: 'Invoice date',
  dueDate: 'Due date (optional)',
  currency: 'Currency',
  subtotal: 'Subtotal (optional)',
  taxTotal: 'Tax total (optional)',
  invoiceTotal: 'Invoice total',
};

export const invoiceAmountFields = ['subtotal', 'taxTotal', 'invoiceTotal'];
const decimalPoint = /^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)$/;
const decimalComma = /^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/;

export function invoiceAmount(value, currency) {
  let amount = value.trim();
  if (!amount) return '';
  const code = currency.trim();
  if (/^[a-z]{3}$/i.test(code) && amount.slice(0, 3).toUpperCase() === code.toUpperCase()) {
    amount = amount.slice(3).trimStart();
  }
  if (decimalPoint.test(amount)) return amount.replace(/^\+/, '').replaceAll(',', '');
  if (decimalComma.test(amount)) return amount.replace(/^\+/, '').replaceAll('.', '').replace(',', '.');
  return null;
}

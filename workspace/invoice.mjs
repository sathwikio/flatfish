const money = String.raw`(-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(?![\d,.])`;
const invoiceNumberLabel = String.raw`\binvoice[ \t]*(?:number\b|no\b\.?|#)`;

export function invoiceFields(text) {
  if (!/^[ \t]*(?:invoice\b|.+[ \t]+invoice[ \t]*$)/im.test(text)
    && !new RegExp(invoiceNumberLabel + String.raw`|\binvoice date\b`, 'i').test(text)) return null;

  const value = pattern => text.match(pattern)?.[1]?.trim() ?? '';
  const labeled = (label, field) => value(new RegExp(String.raw`${label}[ \t]*:?[ \t]*${field}`, 'im'));
  const amount = label => labeled(String.raw`^[ \t]*${label}`, String.raw`[$€£]?[ \t]*${money}`).replaceAll(',', '');

  return {
    vendor: value(/^[ \t]*(?:vendor(?: name)?|supplier)[ \t]*:[ \t]*([^\n]+)$/im)
      || value(/^([^\n]+?)[ \t]+invoice[ \t]*$/im),
    invoiceNumber: labeled(invoiceNumberLabel, String.raw`(?!(?:(?:due|invoice) date|currency)\b)([\w][\w./-]*)`),
    invoiceDate: labeled(String.raw`\binvoice date\b`, String.raw`(\d{4}-\d{2}-\d{2})\b`),
    dueDate: labeled(String.raw`\bdue date\b`, String.raw`(\d{4}-\d{2}-\d{2})\b`),
    currency: labeled(String.raw`\bcurrency\b`, String.raw`([a-z]{3})\b`).toUpperCase(),
    subtotal: amount('subtotal'),
    taxTotal: amount(String.raw`(?:tax total|total tax|tax|HST|GST|VAT)(?:[ \t]*\(\d+(?:\.\d+)?%\))?`),
    invoiceTotal: amount('(?:invoice total|total due|grand total|total)'),
  };
}

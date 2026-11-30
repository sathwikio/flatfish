const amount = '(?:[0-9]{1,8}|[0-9]{1,3}(?:,[0-9]{3}){1,2})\\.[0-9]{2}';
const lineItem = new RegExp(
  '^([A-Z0-9]+(?:-[A-Z0-9]+)*) +(.+?) +([1-9][0-9]{0,5}) +(' + amount + ') +(' + amount + ')$',
);
const tableHeader = /^Item +Description +Qty +Unit price +Amount$/i;
const reviewLabels = { ready: 'Ready for review', manual: 'Needs manual review' };

function cents(value) {
  return Number(value.replace(/[,.]/g, ''));
}

function singleMatch(lines, pattern) {
  const matches = lines.map(line => line.match(pattern)).filter(Boolean);
  return matches.length === 1 ? matches[0][1] : null;
}

function amountField(lines, label) {
  const value = singleMatch(lines, new RegExp('^' + label + ' +(' + amount + ')$', 'i'));
  return value === null ? null : cents(value);
}

export function reviewInvoice(pages) {
  const lines = pages.flatMap(page => page.split(/\r?\n/)).map(line => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const invoiceNumber = singleMatch(lines, /^Invoice number +([A-Z0-9]+(?:-[A-Z0-9]+)*)(?: +Due date +\d{4}-\d{2}-\d{2})?$/i);
  const date = singleMatch(lines, /^Invoice date +(\d{4}-\d{2}-\d{2})(?: +Currency +[A-Z]{3})?$/i);
  const currency = singleMatch(lines, /^(?:Invoice date +\d{4}-\d{2}-\d{2} +)?Currency +([A-Z]{3})$/i)?.toUpperCase() ?? null;
  const subtotal = amountField(lines, 'Subtotal');
  const tax = amountField(lines, 'HST(?: +\\([0-9]{1,2}%\\))?');
  const total = amountField(lines, 'Total due');
  const issues = [];
  if (invoiceNumber === null) issues.push('Invoice number is missing or ambiguous.');
  const validDate = date !== null && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  if (!validDate) issues.push('Invoice date is missing, ambiguous, or invalid.');
  if (currency !== 'CAD') issues.push('This prototype requires CAD.');
  if (subtotal === null) issues.push('Subtotal is missing or ambiguous.');
  if (tax === null) issues.push('Tax is missing or ambiguous.');
  if (total === null) issues.push('Total due is missing or ambiguous.');

  const headerIndex = lines.findIndex(line => tableHeader.test(line));
  const subtotalIndex = lines.findIndex(line => /^Subtotal(?: |$)/i.test(line));
  const tableRows = headerIndex >= 0 && subtotalIndex > headerIndex ? lines.slice(headerIndex + 1, subtotalIndex) : [];
  const items = tableRows.map(line => line.match(lineItem)).filter(Boolean).map(([, sku, , qty, unit, extended]) => ({
    sku, quantity: Number(qty), unitCents: cents(unit), amountCents: cents(extended),
  }));
  if (!items.length || items.length !== tableRows.length) issues.push('Line items are missing or incomplete.');
  if (items.some(item => item.quantity * item.unitCents !== item.amountCents)) {
    issues.push('A line amount does not match its quantity and unit price.');
  }
  if (items.length && subtotal !== null && items.reduce((sum, item) => sum + item.amountCents, 0) !== subtotal) {
    issues.push('Line amounts do not add up to the subtotal.');
  }
  if (subtotal !== null && tax !== null && total !== null && subtotal + tax !== total) {
    issues.push('Amounts are inconsistent. Subtotal plus tax differs from the total due.');
  }
  const decision = issues.length ? 'manual' : 'ready';
  return { decision, label: reviewLabels[decision], issues, fields: { invoiceNumber, date, currency, subtotal, tax, total }, items };
}

const routes = {
  ready_for_review: 'ready',
  needs_manual_review: 'manual',
};

export const invoiceRoutingTools = [
  ['ready_for_review', 'Use when the invoice is complete and its amounts agree.'],
  ['needs_manual_review', 'Use when a required field is missing or any amount is inconsistent.'],
].map(([name, description]) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties: {}, additionalProperties: false } },
}));

export function routingPrompt(review) {
  const checks = review.issues.length ? review.issues.join(' ') : 'All required fields are present and amounts agree.';
  return 'Choose the invoice review route. Validation results: ' + checks;
}

export function readRoutingProposal(raw) {
  const { function_calls: calls } = JSON.parse(raw);
  const call = calls?.[0];
  if (!Array.isArray(calls) || calls.length !== 1 || !call || !Object.hasOwn(routes, call.name) ||
      call.arguments === null || typeof call.arguments !== 'object' || Array.isArray(call.arguments) ||
      Object.keys(call.arguments).length) throw new Error('Needle returned an invalid invoice route.');
  const decision = routes[call.name];
  return { decision, label: reviewLabels[decision] };
}

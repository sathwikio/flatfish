import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewInvoice, readRoutingProposal, routingPrompt } from '../workspace/invoice-review.mjs';

const sample = [
  'Invoice number INV-2026-0147 Due date 2026-12-30',
  'Invoice date 2026-11-30 Currency CAD',
  'Item Description Qty Unit price Amount',
  'BX-104 Shipping cartons 24 2.75 66.00',
  'LB-210 Thermal label rolls 8 12.40 99.20',
  'TP-330 Packing tape 12 4.15 49.80',
  'Subtotal 215.00',
  'HST (13%) 27.95',
  'Total due 242.95',
].join('\n');

test('a complete invoice is ready for human review', () => {
  const report = reviewInvoice([sample]);
  assert.equal(report.decision, 'ready');
  assert.equal(report.fields.total, 24295);
  assert.deepEqual(report.items.map(item => item.quantity), [24, 8, 12]);
  assert.match(routingPrompt(report), /All required fields are present/);
});

test('a missing total stays missing and requires manual review', () => {
  const report = reviewInvoice([sample.replace('242.95', '')]);
  assert.equal(report.decision, 'manual');
  assert.equal(report.fields.total, null);
  assert.match(routingPrompt(report), /Total due is missing/);
});

test('inconsistent line and invoice amounts require manual review', () => {
  const report = reviewInvoice([sample.replace('49.80', '48.80').replace('242.95', '249.95')]);
  assert.equal(report.decision, 'manual');
  assert.equal(report.issues.length, 3);
});

test('unknown layouts, ambiguous totals and invalid dates require manual review', () => {
  assert.equal(reviewInvoice(['unrecognized invoice']).decision, 'manual');
  assert.equal(reviewInvoice([sample + '\nTotal due 242.95']).decision, 'manual');
  assert.equal(reviewInvoice([sample.replace('2026-11-30', '2026-11-31')]).decision, 'manual');
});

test('Needle proposals accept only a single known route with empty arguments', () => {
  const call = { name: 'needs_manual_review', arguments: {} };
  const encode = (...calls) => JSON.stringify({ function_calls: calls });
  assert.equal(readRoutingProposal(encode(call)).decision, 'manual');
  for (const raw of [encode(call, call), encode({ ...call, arguments: { reason: 'x' } }), encode({ ...call, name: 'read_text_file' })]) {
    assert.throws(() => readRoutingProposal(raw), /invalid invoice route/);
  }
});

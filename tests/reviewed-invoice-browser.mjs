export async function extractInvoice(page, buffer) {
  await page.getByLabel('PDF or image').setInputFiles({ name: 'invoice.pdf', mimeType: 'application/pdf', buffer });
  await page.getByRole('button', { name: 'Extract text', exact: true }).click();
  const review = page.getByRole('form', { name: 'Review invoice' });
  await review.waitFor();
  return review;
}

export async function saveReviewedInvoice(page, review, corrections) {
  for (const [label, value] of Object.entries(corrections)) {
    await review.getByLabel(label, { exact: true }).fill(value);
  }
  await review.getByRole('button', { name: 'Save invoice', exact: true }).click();
  await page.getByRole('region', { name: 'Saved invoices' }).getByText('Invoice saved.', { exact: true }).waitFor();
}

import { invoiceCsv } from './invoice-csv.mjs';
import { localDownload } from './files.mjs';
import { invoiceLabels } from './invoice-store.mjs';
import { workerClient } from './rpc.mjs';

export function savedInvoices(panel) {
  const search = panel.querySelector('#invoice-search');
  const rows = panel.querySelector('tbody');
  const empty = panel.querySelector('#invoice-empty');
  const status = panel.querySelector('#invoice-status');
  const detail = panel.querySelector('#saved-invoice-detail');
  const backup = panel.querySelector('#invoice-backup');
  const downloadCsv = panel.querySelector('#invoice-csv');
  const restore = panel.querySelector('#invoice-restore');
  const file = restore.elements.backup;
  const restoreButton = restore.querySelector('button');
  const worker = workerClient(new Worker('./invoice-db-worker.mjs', { type: 'module' }));
  let searchVersion = 0;
  let detailVersion = 0;
  let writing = false;

  function message(text, error = false) {
    status.textContent = text;
    status.dataset.tone = error ? 'error' : '';
  }

  function closeDetail() {
    detailVersion++;
    detail.hidden = true;
  }

  async function openDetail(id) {
    const version = ++detailVersion;
    const invoice = await worker.call('detail', id);
    if (!invoice || version !== detailVersion) return;
    const fields = detail.querySelector('#saved-invoice-fields');
    fields.replaceChildren(...Object.entries(invoiceLabels).map(([name, text]) => {
      const label = document.createElement('label');
      label.className = 'field';
      label.textContent = text;
      const input = document.createElement('input');
      input.readOnly = true;
      input.value = invoice[name];
      label.append(input);
      return label;
    }));
    detail.querySelector('pre').textContent = invoice.rawText;
    detail.hidden = false;
  }

  async function refresh() {
    const version = ++searchVersion;
    const query = search.value.trim();
    const invoices = await worker.call('list', query);
    if (version !== searchVersion) return;
    rows.replaceChildren(...invoices.map(invoice => {
      const row = document.createElement('tr');
      row.insertCell().textContent = invoice.vendor;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = invoice.invoiceNumber;
      button.onclick = () => openDetail(invoice.id).catch(error => message(error.message, true));
      row.insertCell().append(button);
      row.insertCell().textContent = invoice.invoiceDate;
      row.insertCell().textContent = invoice.currency + ' ' + invoice.invoiceTotal;
      return row;
    }));
    empty.textContent = query ? 'No matching invoices.' : 'No saved invoices.';
    empty.hidden = invoices.length > 0;
  }

  function reportListError(error) {
    empty.textContent = 'Could not refresh saved invoices. ' + error.message;
    empty.hidden = false;
  }

  function finishWrite() {
    writing = false;
    restoreButton.disabled = false;
  }

  search.oninput = () => refresh().catch(reportListError);
  detail.querySelector('button').onclick = closeDetail;
  downloadCsv.onclick = async () => {
    downloadCsv.disabled = true;
    try {
      const invoices = await worker.call('listInvoiceExportRows');
      const { csv, hasInvalidAmounts } = invoiceCsv(invoices);
      localDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'flatfish-invoices.csv');
      message(hasInvalidAmounts
        ? 'CSV downloaded. Amounts that could not be read as numbers were kept as text.'
        : 'CSV downloaded.');
    } catch (error) {
      message(error.message, true);
    } finally {
      downloadCsv.disabled = false;
    }
  };
  backup.onclick = async () => {
    try {
      const bytes = await worker.call('backup');
      localDownload(new Blob([bytes], { type: 'application/vnd.sqlite3' }), 'flatfish-invoices.sqlite');
    } catch (error) { message(error.message, true); }
  };
  restore.onsubmit = async event => {
    event.preventDefault();
    if (writing || !file.files.length) return;
    if (!confirm('Replace all saved invoices with the contents of this backup?')) return;
    writing = true;
    restoreButton.disabled = true;
    message('Restoring backup…');
    try {
      const bytes = new Uint8Array(await file.files[0].arrayBuffer());
      await worker.call('restore', bytes, [bytes.buffer]);
      closeDetail();
      rows.replaceChildren();
      file.value = '';
      search.value = '';
      message('Backup restored.');
      void refresh().catch(reportListError);
    } catch (error) {
      message(error.message, true);
    } finally {
      finishWrite();
    }
  };
  panel.hidden = false;
  void refresh().catch(reportListError);

  return {
    checkStorage: () => worker.call('check'),
    async save(fields, rawText) {
      if (writing) throw new Error('Wait for the backup restore to finish before saving.');
      writing = true;
      restoreButton.disabled = true;
      message('Saving invoice…');
      try {
        await worker.call('save', { ...fields, rawText });
        message('Invoice saved.');
        void refresh().catch(reportListError);
      } catch (error) {
        message(error.message, true);
        throw error;
      } finally {
        finishWrite();
      }
    },
    close() {
      panel.hidden = true;
      worker.close();
    },
  };
}

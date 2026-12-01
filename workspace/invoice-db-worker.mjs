import sqlite3InitModule from '../node_modules/@sqlite.org/sqlite-wasm/dist/index.mjs';
import { invoiceCsvFields } from './invoice-csv.mjs';
import { invoiceDatabaseName } from './invoice-store.mjs';

// The v1 SQLite columns determine the backup format independently of the UI.
const fields = [
  'vendor', 'invoiceNumber', 'invoiceDate', 'dueDate', 'currency',
  'subtotal', 'taxTotal', 'invoiceTotal', 'rawText',
];
const schema = `CREATE TABLE invoices (
  id INTEGER PRIMARY KEY,
  ${fields.map(field => field + ' TEXT NOT NULL').join(',\n  ')}
) STRICT`;
const storageName = 'sqlite';
const storageKey = 'invoices';
const sqlite = sqlite3InitModule();
let storage;

function openStorage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(invoiceDatabaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storageName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const handle = request.result;
      handle.onversionchange = () => handle.close();
      resolve(handle);
    };
  });
}

async function snapshot(bytes) {
  storage ??= openStorage().catch(error => { storage = undefined; throw error; });
  const handle = await storage;
  return new Promise((resolve, reject) => {
    const transaction = bytes === undefined
      ? handle.transaction(storageName)
      : handle.transaction(storageName, 'readwrite', { durability: 'strict' });
    const store = transaction.objectStore(storageName);
    const request = bytes === undefined ? store.get(storageKey) : store.put(bytes, storageKey);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error('Invoice storage transaction aborted.'));
  });
}

function loadDatabase({ oo1, capi, wasm }, bytes) {
  const db = new oo1.DB();
  try {
    db.exec('PRAGMA trusted_schema = OFF');
    if (!bytes) {
      db.exec(schema);
    } else {
      const data = wasm.allocFromTypedArray(bytes);
      const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
      const result = capi.sqlite3_deserialize(db.pointer, 'main', data, bytes.length, bytes.length, flags);
      if (result !== capi.SQLITE_OK) throw new Error('Could not open the SQLite database.');
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function verifyBackup(db) {
  const entries = db.exec('SELECT type, name, sql FROM sqlite_schema', { returnValue: 'resultRows' });
  const entry = entries[0];
  if (entries.length !== 1 || entry[0] !== 'table' || entry[1] !== 'invoices' || entry[2] !== schema
    || db.selectValue('PRAGMA integrity_check') !== 'ok') {
    throw new Error('Choose a valid Flatfish SQLite backup.');
  }
}

async function run(method, value) {
  const api = await sqlite;
  const bytes = method === 'restore' ? value : await snapshot();
  const db = loadDatabase(api, bytes);
  try {
    switch (method) {
      case 'check':
        db.selectValue('SELECT id FROM invoices LIMIT 1');
        return;
      case 'list':
        return db.exec(`SELECT id, vendor, invoiceNumber, invoiceDate, currency, invoiceTotal
          FROM invoices
          WHERE instr(lower(vendor), lower(?1)) > 0 OR instr(lower(invoiceNumber), lower(?1)) > 0
          ORDER BY id DESC`, { bind: [value], rowMode: 'object', returnValue: 'resultRows' });
      case 'listInvoiceExportRows':
        return db.exec(`SELECT ${invoiceCsvFields.join(', ')} FROM invoices ORDER BY id DESC`,
          { rowMode: 'object', returnValue: 'resultRows' });
      case 'detail':
        return db.selectObject('SELECT * FROM invoices WHERE id = ?', [value]);
      case 'save':
        db.exec(`INSERT INTO invoices (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`,
          { bind: fields.map(field => value[field]) });
        await snapshot(api.capi.sqlite3_js_db_export(db.pointer));
        return;
      case 'backup':
        return api.capi.sqlite3_js_db_export(db.pointer);
      case 'restore':
        verifyBackup(db);
        await snapshot(bytes);
        return;
      default:
        throw new Error('Unknown invoice database operation.');
    }
  } finally {
    db.close();
  }
}

// Serialize requests so each write starts from the last committed snapshot.
let pending = Promise.resolve();
self.onmessage = ({ data: { id, method, value } }) => {
  pending = pending.then(async () => {
    try {
      const result = await run(method, value);
      self.postMessage({ id, result }, result instanceof Uint8Array ? [result.buffer] : []);
    } catch (error) {
      self.postMessage({ id, error: method === 'restore' && !(error instanceof DOMException)
        ? 'Could not restore the backup. ' + error.message : error.message });
    }
  });
};

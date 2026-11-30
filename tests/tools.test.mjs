import test from 'node:test';
import assert from 'node:assert/strict';
import { approvedCall } from '../workspace/tools.mjs';

const proposal = (name, args) => JSON.stringify({ function_calls: [{ name, arguments: args }] });
test('approves one allowlisted read-only call and keeps its arguments', () => {
  assert.deepEqual(approvedCall(proposal('read_text_file', { name: 'notes.txt' })), {
    name: 'read_text_file', args: { name: 'notes.txt' }, method: 'read',
  });
});
test('rejects paths, executable tools, unexpected arguments, and binary filename extensions', () => {
  for (const raw of [
    proposal('read_text_file', { name: '../secret.txt' }),
    proposal('read_text_file', { name: '/etc/passwd' }),
    proposal('run_shell', { name: 'notes.txt' }),
    proposal('list_workspace_files', { path: '.' }),
    proposal('read_text_file', { name: 'model.cact' }),
    JSON.stringify({ function_calls: [{ name: 'list_workspace_files' }, { name: 'list_workspace_files' }] }),
  ]) assert.throws(() => approvedCall(raw));
});

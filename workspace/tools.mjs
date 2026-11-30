import { validName } from './files.mjs';

const definitions = {
  list_workspace_files: ['List files saved in the workspace', 'list'],
  read_file_metadata: ['Get the size and modified time of a saved file', 'metadata'],
  read_text_file: ['Read a saved UTF-8 text file', 'read'],
};

export const tools = Object.entries(definitions).map(([name, [description, method]]) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: {
      type: 'object',
      properties: method === 'list' ? {} : { name: { type: 'string', description: 'Exact saved filename' } },
      required: method === 'list' ? [] : ['name'],
      additionalProperties: false,
    },
  },
}));

export function approvedCall(raw) {
  const response = JSON.parse(raw);
  if (!Array.isArray(response.function_calls) || response.function_calls.length !== 1) {
    throw new Error('Needle must propose exactly one approved tool');
  }
  const { name, arguments: args = {} } = response.function_calls[0];
  if (!Object.hasOwn(definitions, name)) throw new Error('Tool is outside the workspace allowlist');
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool arguments must be an object');
  const method = definitions[name][1];
  const keys = Object.keys(args);
  if (method === 'list' ? keys.length !== 0 : keys.length !== 1 || keys[0] !== 'name' || !validName(args.name)) {
    throw new Error('Tool arguments are invalid');
  }
  if (method === 'read' && !/\.(txt|md|json|csv|log|srt|vtt)$/i.test(args.name)) {
    throw new Error('Select a supported text file');
  }
  return { name, args, method };
}

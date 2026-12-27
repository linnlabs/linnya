import { LinnyaCliError } from '../definitions/cli';

export async function readInboxInput(input: NodeJS.ReadStream = process.stdin): Promise<unknown[]> {
  if (input.isTTY) throw new LinnyaCliError('invalid_request', 'Pipe a JSON object or array to inbox receive.');
  const buffers: Buffer[] = [];
  let bytes = 0;
  for await (const part of input) {
    const buffer = Buffer.isBuffer(part) ? part : Buffer.from(part);
    bytes += buffer.length;
    if (bytes > 10 * 1024 * 1024) throw new LinnyaCliError('invalid_request', 'Split stdin into batches smaller than 10 MiB.');
    buffers.push(buffer);
  }
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers)));
  } catch {
    throw new LinnyaCliError('invalid_request', 'Expected UTF-8 JSON on stdin.');
  }
  const entries: unknown[] = Array.isArray(value) ? value : [value];
  if (!entries.length || entries.length > 100) throw new LinnyaCliError('invalid_request', 'Send 1–100 entries per batch.');
  return entries;
}

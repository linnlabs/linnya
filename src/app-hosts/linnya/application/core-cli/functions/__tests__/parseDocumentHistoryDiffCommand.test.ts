import { describe, expect, it } from 'vitest';
import {
  parseDiffCommand,
  parseHistoryCommand,
  parseRestoreCommand,
} from '../parseDocumentHistoryDiffCommand';

describe('parseDocumentHistoryDiffCommand', () => {
  it('parses valid history and diff invocations with defaults and explicit flags', () => {
    expect(parseHistoryCommand(['workspace:/notes.md'])).toEqual({
      kind: 'run',
      documentPath: 'workspace:/notes.md',
      limit: 50,
    });
    expect(parseHistoryCommand(['workspace:/deck.slides', '--limit', '12', '--json'])).toEqual({
      kind: 'run',
      documentPath: 'workspace:/deck.slides',
      limit: 12,
    });

    expect(parseDiffCommand(['workspace:/notes.md'])).toEqual({
      kind: 'run',
      documentPath: 'workspace:/notes.md',
      mode: 'normalized',
      contextLines: 3,
      out: false,
    });

    expect(parseDiffCommand([
      'workspace:/deck.slides',
      '--from', 'v2',
      '--to', 'current',
      '--raw',
      '--line-endings', 'preserve',
      '--context', '0',
      '--out',
    ])).toEqual({
      kind: 'run',
      documentPath: 'workspace:/deck.slides',
      from: { kind: 'order', order: 2 },
      to: { kind: 'current' },
      mode: 'raw',
      lineEndingPolicy: 'preserve',
      contextLines: 0,
      out: true,
    });

    expect(parseDiffCommand([
      'workspace:/notes.md',
      '--from', 'rev-abc',
      '--to', '3',
    ])).toMatchObject({
      from: { kind: 'version_id', versionId: 'rev-abc' },
      to: { kind: 'order', order: 3 },
    });
  });

  it('rejects unknown options, out-of-range limits, and conflicting mode flags', () => {
    expect(() => parseHistoryCommand(['workspace:/notes.md', '--limit', '0'])).toThrow('--limit');
    expect(() => parseHistoryCommand(['workspace:/notes.md', '--bad-flag'])).toThrow('Unknown option: --bad-flag');
    expect(() => parseDiffCommand(['workspace:/notes.md', '--mode', 'normalized', '--raw'])).toThrow('Conflicting mode');
    expect(() => parseDiffCommand(['workspace:/notes.md', '--context', '25'])).toThrow('--context');
    expect(() => parseDiffCommand(['workspace:/notes.md', '--from'])).toThrow('--from requires a value');
  });

  it('uses relative versions only as the diff source, keeping restore on explicit orders', () => {
    expect(parseDiffCommand(['workspace:/notes.md', '--from-version', 'prev'])).toMatchObject({
      from: { kind: 'previous_retained' },
    });
    expect(() => parseDiffCommand(['workspace:/notes.md', '--to-version', 'previous']))
      .toThrow('--to-version requires an absolute version');
    expect(() => parseRestoreCommand(['workspace:/notes.md', '--to', 'prev', '--yes']))
      .toThrow('--to requires a positive version order from history');
  });
});

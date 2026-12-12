import type {
  DocumentDiffLineEndingPolicy,
  DocumentDiffMode,
} from '@app/schemas/document-version-diff';
import type { DocumentVersionTarget } from '@linnya/plugin-host-contract/backend/documentVersionDiff';

export const HISTORY_USAGE = `Usage:
  linnya history <workspace:/path> [--limit <1..200>] [--json]`;

export const DIFF_USAGE = `Usage:
  linnya diff <workspace:/path> [--from <order|versionId|current|prev|previous>] [--to <order|versionId|current>] [--mode normalized|raw | --raw] [--line-endings normalize|preserve] [--context <0..20>] [--out] [--json]
  prev or previous selects the retained version immediately before --to. --to defaults to current.`;

export const RESTORE_USAGE = `Usage:
  linnya restore <workspace:/path> --to <order> --yes [--json]
  Check history first. Restore a retained earlier version as a new current version.
  Confirm only at the user's request. This replaces current content and clears failed drafts.
  Resolve pending text edits in the app first. Versions outside the latest five may be pruned.`;

export type RestoreCliCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'run'; readonly documentPath: string; readonly order: number };

export type HistoryCliCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'run'; readonly documentPath: string; readonly limit: number };

export type DiffCliCommand =
  | { readonly kind: 'help' }
  | {
      readonly kind: 'run';
      readonly documentPath: string;
      readonly from?: DocumentVersionTarget;
      readonly to?: DocumentVersionTarget;
      readonly mode: DocumentDiffMode;
      readonly lineEndingPolicy?: DocumentDiffLineEndingPolicy;
      readonly contextLines: number;
      readonly out: boolean;
    };

function requireValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function parseBoundedInt(raw: string, flag: string, min: number, max: number): number {
  if (!/^\d+$/u.test(raw)) {
    throw new Error(`${flag} must be an integer between ${min} and ${max}`);
  }
  const value = Number.parseInt(raw, 10);
  if (value < min || value > max) {
    throw new Error(`${flag} must be between ${min} and ${max}`);
  }
  return value;
}

function parseVersionTargetToken(raw: string, flag: string): DocumentVersionTarget {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${flag} cannot be empty`);
  }
  const lowered = trimmed.toLowerCase();
  if (lowered === 'current' || lowered === 'latest') {
    return { kind: 'current' };
  }
  if (lowered === 'prev' || lowered === 'previous') {
    return { kind: 'previous_retained' };
  }
  const orderMatch = /^v?(\d+)$/iu.exec(trimmed);
  if (orderMatch) {
    const order = Number.parseInt(orderMatch[1]!, 10);
    if (!Number.isSafeInteger(order) || order < 1) {
      throw new Error(`${flag} version order must be a positive integer`);
    }
    return { kind: 'order', order };
  }
  return { kind: 'version_id', versionId: trimmed };
}

function normalizeDocumentPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Missing <workspace:/path>');
  }
  return trimmed;
}

export function parseHistoryCommand(argv: readonly string[]): HistoryCliCommand {
  if (argv.includes('--help') || argv.includes('-h')) {
    return { kind: 'help' };
  }
  let documentPath: string | undefined;
  let limit = 50;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (token === '--limit') {
      limit = parseBoundedInt(requireValue(argv, index, '--limit'), '--limit', 1, 200);
      index += 1;
      continue;
    }
    if (token === '--json') {
      continue;
    }
    if (token.startsWith('-')) {
      throw new Error(`Unknown option: ${token}`);
    }
    if (documentPath !== undefined) {
      throw new Error(`Unexpected extra argument: ${token}`);
    }
    documentPath = normalizeDocumentPath(token);
  }

  if (!documentPath) {
    throw new Error('Missing <workspace:/path>');
  }
  return { kind: 'run', documentPath, limit };
}

export function parseDiffCommand(argv: readonly string[]): DiffCliCommand {
  if (argv.includes('--help') || argv.includes('-h')) {
    return { kind: 'help' };
  }
  let documentPath: string | undefined;
  let from: DocumentVersionTarget | undefined;
  let to: DocumentVersionTarget | undefined;
  let mode: DocumentDiffMode = 'normalized';
  let explicitMode: DocumentDiffMode | undefined;
  let lineEndingPolicy: DocumentDiffLineEndingPolicy | undefined;
  let contextLines = 3;
  let out = false;

  const setMode = (next: DocumentDiffMode, sourceFlag: string): void => {
    if (explicitMode !== undefined && explicitMode !== next) {
      throw new Error(`Conflicting mode option: ${sourceFlag}`);
    }
    explicitMode = next;
    mode = next;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (token === '--from' || token === '--from-version') {
      from = parseVersionTargetToken(requireValue(argv, index, token), token);
      index += 1;
      continue;
    }
    if (token === '--to' || token === '--to-version') {
      const target = parseVersionTargetToken(requireValue(argv, index, token), token);
      if (target.kind === 'previous_retained') {
        throw new Error(`${token} requires an absolute version. Use prev or previous with --from.`);
      }
      to = target;
      index += 1;
      continue;
    }
    if (token === '--mode') {
      const value = requireValue(argv, index, '--mode');
      if (value !== 'normalized' && value !== 'raw') {
        throw new Error(`--mode must be normalized or raw (got "${value}")`);
      }
      setMode(value, '--mode');
      index += 1;
      continue;
    }
    if (token === '--raw') {
      setMode('raw', '--raw');
      continue;
    }
    if (token === '--line-endings') {
      const value = requireValue(argv, index, '--line-endings');
      if (value !== 'normalize' && value !== 'preserve') {
        throw new Error(`--line-endings must be normalize or preserve (got "${value}")`);
      }
      lineEndingPolicy = value;
      index += 1;
      continue;
    }
    if (token === '--context') {
      contextLines = parseBoundedInt(requireValue(argv, index, '--context'), '--context', 0, 20);
      index += 1;
      continue;
    }
    if (token === '--out') {
      out = true;
      continue;
    }
    if (token === '--json') {
      continue;
    }
    if (token.startsWith('-')) {
      throw new Error(`Unknown option: ${token}`);
    }
    if (documentPath !== undefined) {
      throw new Error(`Unexpected extra argument: ${token}`);
    }
    documentPath = normalizeDocumentPath(token);
  }

  if (!documentPath) {
    throw new Error('Missing <workspace:/path>');
  }
  return {
    kind: 'run',
    documentPath,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    mode,
    ...(lineEndingPolicy ? { lineEndingPolicy } : {}),
    contextLines,
    out,
  };
}

export function parseRestoreCommand(argv: readonly string[]): RestoreCliCommand {
  if (argv.includes('--help') || argv.includes('-h')) return { kind: 'help' };
  let documentPath: string | undefined;
  let order: number | undefined;
  let confirmed = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--to' || token === '--to-version') {
      if (order !== undefined) throw new Error('Provide exactly one --to version');
      const target = parseVersionTargetToken(requireValue(argv, index, token), token);
      if (target.kind !== 'order') throw new Error('--to requires a positive version order from history');
      order = target.order;
      index += 1;
    } else if (token === '--yes') {
      confirmed = true;
    } else if (token !== '--json') {
      if (token.startsWith('-')) throw new Error(`Unknown option: ${token}`);
      if (documentPath) throw new Error(`Unexpected extra argument: ${token}`);
      documentPath = normalizeDocumentPath(token);
    }
  }
  if (!documentPath) throw new Error('Missing <workspace:/path>');
  if (order === undefined) throw new Error('Missing --to <order>');
  if (!confirmed) throw new Error('Restoring replaces the current document. Explicit confirmation with --yes is required.');
  return { kind: 'run', documentPath, order };
}

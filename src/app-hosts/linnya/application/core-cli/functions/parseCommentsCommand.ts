import { parseArgs } from 'node:util';

export const COMMENTS_USAGE = [
  'linnya comments list <workspace:/path> [--resolved | --all] [--json]',
  'linnya comments show <workspace:/path> <comment-id> [--json]',
  'linnya comments reply <workspace:/path> <comment-id> --text <text> [--text-file <conversation:/path>]',
  'linnya comments add <workspace:/path> --at <part> [--quote <text>] --text <text> [--text-file <conversation:/path>]',
  'linnya comments delete <workspace:/path> <comment-id-or-reply-id>',
  'list defaults to unresolved threads; --resolved lists only resolved threads, --all lists both.',
  '--text accepts multi-line text. For long text, put a UTF-8 file in the conversation directory and use --text-file.',
  '--at accepts a Markdown block ref from read_file (for example #aZ3kP9) or the full block id; other document types use their own part id.',
  'Resolving, reopening, editing and undoing comments are actions for the user in the app; the CLI only lists, shows, replies, adds and deletes.',
].join('\n');

export type CommentsListFilter = 'unresolved' | 'resolved' | 'all';

export type CommentsCliCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'list'; readonly documentPath: string; readonly filter: CommentsListFilter; readonly json: boolean }
  | { readonly kind: 'show'; readonly documentPath: string; readonly commentId: string; readonly json: boolean }
  | {
    readonly kind: 'reply'; readonly documentPath: string; readonly threadId: string;
    readonly text: string | null; readonly textFile: string | null;
  }
  | {
    readonly kind: 'add'; readonly documentPath: string; readonly part: string; readonly quoteText: string | null;
    readonly text: string | null; readonly textFile: string | null;
  }
  | { readonly kind: 'delete'; readonly documentPath: string; readonly commentId: string };

const USER_ONLY_ACTIONS: Readonly<Record<string, string>> = {
  resolve: '标为已解决或重新打开评论',
  'set-resolved': '标为已解决或重新打开评论',
  unresolve: '标为已解决或重新打开评论',
  reopen: '标为已解决或重新打开评论',
  edit: '修改评论',
  update: '修改评论',
  restore: '撤回删除评论',
  undo: '撤回删除评论',
};

function normalizePath(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error('Missing <workspace:/path>');
  return trimmed;
}

function requireId(value: string | undefined, label: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new Error(`Missing <${label}>`);
  return trimmed;
}

function textInput(values: { readonly text?: string; readonly 'text-file'?: string }): {
  readonly text: string | null;
  readonly textFile: string | null;
} {
  if ((values.text === undefined) === (values['text-file'] === undefined)) {
    throw new Error('Provide exactly one of --text or --text-file');
  }
  if (values['text-file'] !== undefined && !values['text-file'].trim()) {
    throw new Error('--text-file cannot be empty');
  }
  return { text: values.text ?? null, textFile: values['text-file'] ?? null };
}

export function parseCommentsCommand(argv: readonly string[]): CommentsCliCommand {
  if (argv.length === 0) throw new Error('Missing subcommand: list, show, reply, add or delete');
  if (argv.includes('--help') || argv.includes('-h')) return { kind: 'help' };
  const [subcommand, ...rest] = argv;
  const userOnly = subcommand ? USER_ONLY_ACTIONS[subcommand] : undefined;
  if (userOnly) {
    throw new Error(`只有用户能在界面里${userOnly}；命令行不提供这个操作。`);
  }

  switch (subcommand) {
    case 'list': {
      const { values, positionals } = parseArgs({
        args: [...rest], allowPositionals: true,
        options: { resolved: { type: 'boolean', default: false }, all: { type: 'boolean', default: false }, json: { type: 'boolean', default: false } },
      });
      if (values.resolved && values.all) throw new Error('--resolved and --all cannot be used together');
      if (positionals.length !== 1) throw new Error('list requires exactly one <workspace:/path>');
      return {
        kind: 'list', documentPath: normalizePath(positionals[0]!),
        filter: values.resolved ? 'resolved' : values.all ? 'all' : 'unresolved', json: values.json,
      };
    }
    case 'show': {
      const { values, positionals } = parseArgs({
        args: [...rest], allowPositionals: true,
        options: { json: { type: 'boolean', default: false } },
      });
      if (positionals.length !== 2) throw new Error('show requires <workspace:/path> and <comment-id>');
      return {
        kind: 'show', documentPath: normalizePath(positionals[0]!), commentId: requireId(positionals[1], 'comment-id'),
        json: values.json,
      };
    }
    case 'reply': {
      const { values, positionals } = parseArgs({
        args: [...rest], allowPositionals: true,
        options: { text: { type: 'string' }, 'text-file': { type: 'string' } },
      });
      if (positionals.length !== 2) throw new Error('reply requires <workspace:/path> and <comment-id>');
      return {
        kind: 'reply', documentPath: normalizePath(positionals[0]!), threadId: requireId(positionals[1], 'comment-id'),
        ...textInput(values),
      };
    }
    case 'add': {
      const { values, positionals } = parseArgs({
        args: [...rest], allowPositionals: true,
        options: { at: { type: 'string' }, quote: { type: 'string' }, text: { type: 'string' }, 'text-file': { type: 'string' } },
      });
      if (positionals.length !== 1) throw new Error('add requires exactly one <workspace:/path>');
      const part = values.at?.trim();
      if (!part) throw new Error('Missing --at <part>');
      if (values.quote !== undefined && values.quote.length === 0) throw new Error('--quote cannot be empty');
      return {
        kind: 'add', documentPath: normalizePath(positionals[0]!), part,
        quoteText: values.quote ?? null, ...textInput(values),
      };
    }
    case 'delete': {
      const { positionals } = parseArgs({ args: [...rest], allowPositionals: true, options: {} });
      if (positionals.length !== 2) throw new Error('delete requires <workspace:/path> and <comment-id-or-reply-id>');
      return {
        kind: 'delete', documentPath: normalizePath(positionals[0]!),
        commentId: requireId(positionals[1], 'comment-id-or-reply-id'),
      };
    }
    default:
      throw new Error(`Unknown subcommand: ${subcommand ?? ''}. Use list, show, reply, add or delete.`);
  }
}

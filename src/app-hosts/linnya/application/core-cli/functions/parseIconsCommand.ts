import { parseArgs } from 'node:util';
import { IconLibraryNameSchema } from '@app/schemas/icon-library';

export const ICONS_USAGE = [
  'linnya icons list [--builtin] [--json]',
  'linnya icons add <file> [--name NAME]',
  'linnya icons rename <id> --name NAME',
  'linnya icons preview <file>...',
  '--builtin lists the built-in agent icons by group; --json returns the groups.',
  'Files are relative paths in the current conversation work directory or conversation:/... .',
  'add stores SVG, PNG, JPEG or WebP. Without --name it uses the file name without its extension.',
  'preview draws 1-6 icon files at 16, 24, 40 and 96 px on light and dark into one PNG. Open it with read_file.',
  'Remove icons in the icon picker.',
].join('\n');

export type IconsCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'list'; readonly json: boolean; readonly builtin: boolean }
  | { readonly kind: 'add'; readonly file: string; readonly name?: string }
  | { readonly kind: 'rename'; readonly id: string; readonly name: string }
  | { readonly kind: 'preview'; readonly files: readonly string[] };

function iconName(value: string): string {
  const parsed = IconLibraryNameSchema.safeParse(value);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Invalid icon name');
  return parsed.data;
}

function parseList(argv: readonly string[]): IconsCommand {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      json: { type: 'boolean', default: false },
      builtin: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) return { kind: 'help' };
  if (positionals.length > 0) throw new Error('list does not take positional arguments');
  return { kind: 'list', json: values.json, builtin: values.builtin };
}

function parseAdd(argv: readonly string[]): IconsCommand {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) return { kind: 'help' };
  const [file, ...extra] = positionals;
  if (file === undefined || extra.length > 0) throw new Error('add takes exactly one file');
  return { kind: 'add', file, ...(values.name === undefined ? {} : { name: iconName(values.name) }) };
}

function parseRename(argv: readonly string[]): IconsCommand {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) return { kind: 'help' };
  const [id, ...extra] = positionals;
  if (id === undefined || extra.length > 0) throw new Error('rename takes exactly one icon id');
  if (values.name === undefined) throw new Error('rename requires --name NAME');
  return { kind: 'rename', id, name: iconName(values.name) };
}

function parsePreview(argv: readonly string[]): IconsCommand {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { help: { type: 'boolean', default: false } },
  });
  if (values.help) return { kind: 'help' };
  if (positionals.length < 1 || positionals.length > 6) {
    throw new Error('preview takes 1 to 6 icon files');
  }
  return { kind: 'preview', files: positionals };
}

/** argv 不含前面的 `icons`。 */
export function parseIconsCommand(argv: readonly string[]): IconsCommand {
  const [command, ...args] = argv;
  if (command === undefined || command === '--help') return { kind: 'help' };
  if (command === 'list') return parseList(args);
  if (command === 'add') return parseAdd(args);
  if (command === 'rename') return parseRename(args);
  if (command === 'preview') return parsePreview(args);
  throw new Error(`Unknown subcommand: ${command}`);
}

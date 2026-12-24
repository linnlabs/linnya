import { parseArgs } from 'node:util';

export const ICONS_USAGE = [
  'linnya icons list [--json]',
  'Lists built-in agent icons by group, then hand-drawn portraits with a description of each; --json returns { builtin, portrait }.',
].join('\n');

export type IconsCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'list'; readonly json: boolean };

function parseList(argv: readonly string[]): IconsCommand {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) return { kind: 'help' };
  if (positionals.length > 0) throw new Error('list does not take positional arguments');
  return { kind: 'list', json: values.json };
}

/** argv 不含前面的 `icons`。 */
export function parseIconsCommand(argv: readonly string[]): IconsCommand {
  const [command, ...args] = argv;
  if (command === undefined || command === '--help' || command === '-h') return { kind: 'help' };
  if (command === 'list') return parseList(args);
  throw new Error(`Unknown subcommand: ${command}`);
}

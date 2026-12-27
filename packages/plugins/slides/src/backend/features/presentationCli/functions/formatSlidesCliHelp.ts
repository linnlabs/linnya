import { SLIDES_CLI_REPORT_VERSION } from '../definitions/slidesCli';

/** `app`：正在运行的 Linnya 执行，对话和外部终端写法相同。`standalone`：人和 CI 用的独立只读程序。 */
export type SlidesCliHost = 'app' | 'standalone';

interface SlidesCommandUsage {
  readonly usage: string;
  readonly summary: string;
  readonly rules: readonly string[];
}

const PAGES = '[--slide N | --from N --to N]';
const PRESENTATION_RULE =
  '--presentation takes the presentation ID that write_file, edit_file and read_file return for the deck, not a path or a file name.';
const PAGES_RULE = 'Pages count from 1. Without --slide or --from/--to the whole deck is used.';

/** 每条命令只登记一次：总帮助、单条帮助和写错时的提示都从这里取。App 不接受的参数不出现在 App 的帮助里。 */
function commandsFor(host: SlidesCliHost) {
  const standalone = host === 'standalone';
  const database = standalone ? ' [--database FILE]' : '';
  const databaseRules = standalone
    ? [
        '--database is a <data directory>/workspace/workspace.sqlite to read; images come from that data directory. Defaults to the active workspace.',
        'Linux needs DISPLAY or WAYLAND_DISPLAY; in CI run under Xvfb.',
      ]
    : [];
  return {
    inspect: {
      usage: `inspect --presentation ID ${PAGES} [--max-slides N] [--source-range A:B ...] [--heuristics]${database}`,
      summary: 'Check the deck. Prints one JSON report',
      rules: [
        PRESENTATION_RULE,
        PAGES_RULE,
        `The report (schema v${SLIDES_CLI_REPORT_VERSION}) lists findings: message describes the evidence, action the recommended next step.`,
        '--max-slides limits the returned pages and marks the report truncated. --heuristics adds low-confidence hints.',
        '--source-range focuses on an inclusive deck.js line range; repeat it up to 4 times.',
        ...databaseRules,
      ],
    },
    render: {
      usage: `render --presentation ID ${PAGES} [--sheet] [--columns 1-12] [--grid] [--width PX] [--pixel-ratio N]${
        standalone ? ' --output DIRECTORY [--overwrite] [--database FILE]' : ''
      }`,
      summary: 'Render pages as JPEG review images. Prints one JSON report with a locator for each page',
      rules: [
        PRESENTATION_RULE,
        PAGES_RULE,
        '--sheet adds a contact sheet of the selected pages. --columns (default 3) and --grid (inch rulers) imply it.',
        '--width is the viewport width in CSS pixels (default 1600), --pixel-ratio the raster ratio (default 1).',
        'A nonzero exit code means nothing usable was rendered; do not hide it behind a pipe or || true.',
        ...(standalone ? ['--overwrite replaces the selected files in --output.'] : []),
        ...databaseRules,
      ],
    },
    ...(!standalone && {
      export: {
        usage: 'export --presentation ID',
        summary: 'Write the current version as an editable .pptx. Prints one JSON report with its locator',
        rules: [
          PRESENTATION_RULE,
          'The file goes to slides-exports/ in the conversation directory. An unresolved draft blocks the export.',
          'For callers outside Linnya. An agent inside Linnya points the user to the export entry in the More menu instead.',
        ],
      },
    }),
    'fonts list': {
      usage: 'fonts list --script latin|eastAsian|complex [--target office|local] [--limit N] [--offset N]',
      summary: 'List font families. Prints one JSON report',
      rules: [
        '--target office (default) lists fonts that PowerPoint opens on both Windows and Mac.',
        '--target local lists the fonts of this computer, 30 at a time (--limit up to 100, --offset to continue).',
      ],
    },
    'fonts check': {
      usage: 'fonts check --family NAME',
      summary: 'Check one exact font family name. Prints one JSON report',
      rules: [],
    },
  } satisfies Readonly<Record<string, SlidesCommandUsage>>;
}

const programOf = (host: SlidesCliHost) => (host === 'app' ? 'linnya slides' : 'slides');

function findCommand(host: SlidesCliHost, argv: readonly string[]): SlidesCommandUsage | undefined {
  const words = argv.filter(word => !['help', '--help', '-h'].includes(word));
  const name = words[0] === 'fonts' ? words.slice(0, 2).join(' ') : words[0];
  return Object.entries<SlidesCommandUsage>(commandsFor(host)).find(([candidate]) => candidate === name)?.[1];
}

/** 写错时直接给出这条命令的写法；命令名本身不对就列出有哪些。 */
export function slidesCliUsageHint(host: SlidesCliHost, argv: readonly string[]): string {
  const command = findCommand(host, argv);
  return command
    ? `Usage: ${programOf(host)} ${command.usage}`
    : `Commands: ${Object.keys(commandsFor(host)).join(', ')}. See ${programOf(host)} --help.`;
}

export function formatSlidesCliHelp(host: SlidesCliHost, argv: readonly string[]): string {
  const program = programOf(host);
  const command = findCommand(host, argv);
  const lines = command
    ? [`${program} ${command.usage}`, `${command.summary}.`, ...command.rules]
    : [
        `${program} - check, render and export presentations`,
        `Run ${program} <command> --help for the rules of one command. Every command also takes --format json|pretty.`,
        ...(host === 'app'
          ? ['Create and edit a deck with the file tools: its source is deck.js. The skill slides-design explains how.']
          : ['This standalone program only reads. To export a .pptx, run linnya slides export with Linnya open.']),
        '',
        ...Object.values<SlidesCommandUsage>(commandsFor(host)).flatMap(({ usage, summary }) => [
          `${program} ${usage}`,
          `    ${summary}`,
        ]),
      ];
  return `${lines.join('\n')}\n`;
}

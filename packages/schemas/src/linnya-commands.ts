/**
 * `linnya` 的命令目录：外部终端里的对话控制命令，与 Linnya 对话 Shell 里的内建命令，同名同一棵树。
 *
 * 两处入口各自实现自己的命令，但共用这一份目录：`linnya --help` 的总览两边一字不差，
 * 在错误的环境调用时也据此给出“该去哪里用”，而不是报未知命令。
 * 新增或删除命令时在这里登记；两处入口各有一条测试核对目录与实际分发一致。
 */
export type LinnyaCommandEnvironment = 'terminal' | 'agent_shell';

export interface LinnyaCommandEntry {
  readonly name: string;
  readonly environment: LinnyaCommandEnvironment;
  readonly summary: string;
}

// 外部帮助与 Host 准入共享这份清单，新增 Shell 命令不会自动开放给外部工具。
export const CORE_CLI_EXTERNAL_ALLOWED_SUBCOMMANDS = Object.freeze(['history', 'diff', 'restore', 'needs', 'decisions', 'agents'] as const);

/** 外部终端只有这条调用需要一直连接，超时或断开即撤销正在等待的确认。 */
export function isNeedsConfirmationCall(request: { readonly tool_name: string; readonly args: Readonly<Record<string, unknown>> }): boolean {
  const argv = request.args.argv;
  return request.tool_name === 'core_cli' && Array.isArray(argv) && argv[0] === 'needs' && argv[1] === 'confirm';
}

export const LINNYA_COMMANDS: readonly LinnyaCommandEntry[] = [
  { name: 'doctor', environment: 'terminal', summary: 'Check the CLI build, the App connection and its capabilities' },
  { name: 'agent-setup', environment: 'terminal', summary: 'Print or install the Linnya skill for external agents' },
  { name: 'runtime', environment: 'terminal', summary: 'Start a source Runtime without the desktop window' },
  { name: 'projects', environment: 'terminal', summary: 'List, create, update or delete projects' },
  { name: 'models', environment: 'terminal', summary: 'List the models the App can use' },
  { name: 'send', environment: 'terminal', summary: 'Send a message to a Linnya agent' },
  { name: 'status', environment: 'terminal', summary: 'Read or watch the state of a run' },
  { name: 'result', environment: 'terminal', summary: 'Read the final answer of a run' },
  { name: 'respond', environment: 'terminal', summary: 'Answer a question the agent asked' },
  { name: 'approvals', environment: 'terminal', summary: 'List command approvals a run is waiting for' },
  { name: 'approval-reply', environment: 'terminal', summary: 'Deny a command approval, or allow it when the user permits' },
  { name: 'resume', environment: 'terminal', summary: 'Resume a settled paused run' },
  { name: 'stop', environment: 'terminal', summary: 'Stop a run' },
  { name: 'list', environment: 'terminal', summary: 'List conversations' },
  { name: 'messages', environment: 'terminal', summary: 'Read the messages of a conversation' },
  { name: 'tools', environment: 'terminal', summary: 'Call workspace tools and plugin commands without a model' },
  { name: 'skills', environment: 'terminal', summary: 'Manage the skills Linnya agents can load' },
  { name: 'audit', environment: 'terminal', summary: 'Export or configure the execution audit (source builds)' },
  { name: 'changes', environment: 'agent_shell', summary: 'List document changes kept for the current project' },
  { name: 'history', environment: 'agent_shell', summary: 'List retained committed versions of a document' },
  { name: 'diff', environment: 'agent_shell', summary: 'Diff two committed versions of a document' },
  { name: 'restore', environment: 'agent_shell', summary: 'Restore an earlier document version as a new version (--to ORDER --yes)' },
  { name: 'conversations', environment: 'agent_shell', summary: 'Read other conversations of the current project' },
  { name: 'schema', environment: 'agent_shell', summary: 'Read or change tags and their fields' },
  { name: 'props', environment: 'agent_shell', summary: 'Read or set the tags and field values of a document' },
  { name: 'query', environment: 'agent_shell', summary: 'Find documents by tags and field values' },
  { name: 'links', environment: 'agent_shell', summary: 'Read references between documents' },
  { name: 'palette', environment: 'agent_shell', summary: 'Suggest, check and record colour palettes' },
  { name: 'image', environment: 'agent_shell', summary: 'Process images in the conversation directory' },
  { name: 'delegations', environment: 'agent_shell', summary: 'Delegate work to an independent conversation and inspect its result' },
  { name: 'icons', environment: 'agent_shell', summary: 'List built-in agent icons' },
  { name: 'agents', environment: 'agent_shell', summary: 'List, show, create and update custom agents' },
  { name: 'schedules', environment: 'agent_shell', summary: 'Manage scheduled tasks' },
  { name: 'progress', environment: 'agent_shell', summary: 'Show, set or clear the current project status and progress document' },
  { name: 'needs', environment: 'agent_shell', summary: 'List pending items or request user confirmation in the Linnya window (list, confirm)' },
  { name: 'decisions', environment: 'agent_shell', summary: 'Put a proposal with options to the user for a recorded decision' },
];

const ENVIRONMENT_LABEL: Readonly<Record<LinnyaCommandEnvironment, string>> = {
  terminal: 'In a terminal outside Linnya (drives the running App)',
  agent_shell: "Inside a Linnya conversation (the agent's shell)",
};

export function findLinnyaCommand(name: string): LinnyaCommandEntry | undefined {
  return LINNYA_COMMANDS.find(command => command.name === name);
}

/** 两处 `linnya --help` 共用的总览；`current` 只决定哪一组标成“这里可用”。 */
export function formatLinnyaCommandOverview(current: LinnyaCommandEnvironment): string {
  const width = Math.max(...LINNYA_COMMANDS.map(command => command.name.length));
  const environments: readonly LinnyaCommandEnvironment[] = ['terminal', 'agent_shell'];
  const sections = environments.map(environment => [
    `  ${ENVIRONMENT_LABEL[environment]} - ${environment === current ? 'available here' : 'not available here'}:`,
    ...LINNYA_COMMANDS
      .filter(command => command.environment === environment)
      .map(command => `    ${command.name.padEnd(width)}  ${command.summary}`),
  ].join('\n'));
  return [
    'All linnya commands:',
    ...sections,
    "  Plugin commands (linnya-<plugin>, for example linnya-slides) run in the agent's shell;",
    '  from a terminal, run them with: linnya tools call plugin_cli',
    '  From a terminal, run history, diff, restore, needs, decisions and agents with: linnya tools call core_cli --project ID --args-json \'{"argv":["history","workspace:/..."]}\'',
    '  From a terminal, wait for the answer to a decision card with: linnya decisions wait CARD_ID',
  ].join('\n');
}

/** 在错误的环境调用了另一边的命令时的指引。 */
export function describeLinnyaCommandElsewhere(command: LinnyaCommandEntry): string {
  if (CORE_CLI_EXTERNAL_ALLOWED_SUBCOMMANDS.some(name => name === command.name)) {
    return `In this terminal, use linnya tools call core_cli --project ID --args-json '{"argv":["${command.name}","--help"]}' for options.`;
  }
  return command.environment === 'agent_shell'
    ? `linnya ${command.name} is available only inside a Linnya conversation (the agent's shell), not in this terminal. `
      + 'To use it from here, ask a Linnya agent with: linnya send "<what you need>" --project ID. '
      + 'Run linnya --help to see which commands work where.'
    : `linnya ${command.name} is a terminal command for driving Linnya from outside; it is not available inside a conversation's shell. `
      + 'Run linnya --help to see which commands work here.';
}

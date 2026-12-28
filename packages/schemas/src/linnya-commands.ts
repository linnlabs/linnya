/**
 * `linnya` 的命令目录：外部终端里的对话控制命令，与 Linnya 对话 Shell 里的内建命令，同名同一棵树。
 * 插件命令也在这棵树上（`linnya <插件 ID> …`），但装了哪些插件只有运行中的 App 知道，不写在这里。
 *
 * 两处入口共用这一份目录：`linnya --help` 按它列命令，在错误的环境调用时也据此给出“该去哪里用”，而不是报未知命令。
 * 新增或删除命令时在这里登记；两处入口各有一条测试核对目录与实际分发一致。
 */
export type LinnyaCommandEnvironment = 'terminal' | 'agent_shell';

export interface LinnyaCommandEntry {
  readonly name: string;
  /**
   * `both`：对话 Shell 的内建命令，外部终端也能用同样的参数直接运行。这也是 Host 对外部调用的准入：
   * 新增 Shell 命令不会自动开放，要先确认它不调用模型，并且对外部调用方的限制已经写进它自己的用例。
   */
  readonly environment: LinnyaCommandEnvironment | 'both';
  readonly summary: string;
}

/** 确认清单需要与调用端保持连接，断开时撤回。 */
export function isNeedsConfirmationCall(argv: readonly string[]): boolean {
  return argv[0] === 'needs' && argv[1] === 'confirm';
}

const COMMANDS = [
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
  { name: 'tools', environment: 'terminal', summary: 'Read, write and search project files without a model' },
  { name: 'skills', environment: 'terminal', summary: 'Read the guides for each document type, and manage the skills Linnya agents load' },
  { name: 'audit', environment: 'terminal', summary: 'Export or configure the execution audit (source builds)' },
  { name: 'history', environment: 'both', summary: 'List retained committed versions of a document' },
  { name: 'diff', environment: 'both', summary: 'Diff two committed versions of a document' },
  { name: 'restore', environment: 'both', summary: 'Restore an earlier document version as a new version (--to ORDER --yes)' },
  { name: 'schema', environment: 'both', summary: 'Read or change tags and their fields' },
  { name: 'props', environment: 'both', summary: 'Read or set the tags and field values of a document' },
  { name: 'query', environment: 'both', summary: 'Find documents by tags and field values' },
  { name: 'links', environment: 'both', summary: 'Read references between documents' },
  { name: 'changes', environment: 'both', summary: 'List who changed which documents of the project, and when' },
  { name: 'inbox', environment: 'both', summary: 'Read and process messages in this project inbox' },
  { name: 'schedules', environment: 'both', summary: 'Create, change, pause and run scheduled tasks, and read their results' },
  { name: 'comments', environment: 'both', summary: 'List, show, reply to, add and delete document comments' },
  { name: 'conversations', environment: 'agent_shell', summary: 'Read other conversations of the current project' },
  { name: 'palette', environment: 'agent_shell', summary: 'Suggest, check and record colour palettes' },
  { name: 'image', environment: 'agent_shell', summary: 'Process images in the conversation directory' },
  { name: 'delegations', environment: 'agent_shell', summary: 'Delegate work to an independent conversation and inspect its result' },
  { name: 'icons', environment: 'both', summary: 'List built-in agent icons and portraits' },
  { name: 'agents', environment: 'both', summary: 'List, show, create and update custom agents' },
  { name: 'progress', environment: 'agent_shell', summary: 'Show, set or clear the current project status and progress document' },
  { name: 'needs', environment: 'both', summary: 'List pending items or request user confirmation in the Linnya window (list, confirm)' },
  { name: 'decisions', environment: 'both', summary: 'Put a proposal with options to the user for a recorded decision' },
] as const satisfies readonly LinnyaCommandEntry[];

type CommandNameIn<Environment> = Extract<(typeof COMMANDS)[number], { readonly environment: Environment }>['name'];
/** 终端自己执行的命令。 */
export type TerminalLinnyaCommandName = CommandNameIn<'terminal'>;
/** 两边都能直接运行的内建命令。 */
export type SharedLinnyaCommandName = CommandNameIn<'both'>;

export const LINNYA_COMMANDS: readonly LinnyaCommandEntry[] = COMMANDS;

export function findLinnyaCommand(name: string): LinnyaCommandEntry | undefined {
  return LINNYA_COMMANDS.find(command => command.name === name);
}

export function isSharedLinnyaCommand(name: string): name is SharedLinnyaCommandName {
  return findLinnyaCommand(name)?.environment === 'both';
}

export function isTerminalLinnyaCommand(name: string): name is TerminalLinnyaCommandName {
  return findLinnyaCommand(name)?.environment === 'terminal';
}

/** 命令名后面的词是不是在问用法。写在哪一级子命令后面都算：Agent 常先问子命令怎么写。 */
export function asksForLinnyaCommandHelp(args: readonly string[]): boolean {
  return args[0] === 'help' || args.includes('--help') || args.includes('-h');
}

function describeCommands(environment: LinnyaCommandEntry['environment']): string {
  const width = Math.max(...LINNYA_COMMANDS.map(command => command.name.length));
  return LINNYA_COMMANDS
    .filter(command => command.environment === environment)
    .map(command => `  ${command.name.padEnd(width)}  ${command.summary}`)
    .join('\n');
}

const namesIn = (environment: LinnyaCommandEnvironment) =>
  LINNYA_COMMANDS.filter(command => command.environment === environment).map(command => command.name).join(', ');

/** `linnya --help` 里的命令一览。`plugins` 是已启用插件的命令名；终端没连 App 时不知道，只举官方插件为例。 */
export function formatLinnyaCommandOverview(
  current: LinnyaCommandEnvironment,
  plugins?: readonly string[],
): string {
  if (current === 'terminal') {
    return [
      `Commands that drive Linnya from this terminal:\n${describeCommands('terminal')}`,
      `Commands that work on a project, written exactly as an agent inside Linnya writes them. Add --project ID; they use no model:\n${describeCommands('both')}`,
      'Plugin commands, linnya <plugin> ..., work the same way. There is one for each plugin that is turned on, such as base (tables), slides, canvas, knowledge and decision.',
      `Only inside a Linnya conversation: ${namesIn('agent_shell')}.`,
    ].join('\n\n');
  }
  return [
    `Commands in this shell:\n${describeCommands('both')}\n${describeCommands('agent_shell')}`,
    plugins?.length
      ? `Plugin commands, linnya <plugin> ...: ${plugins.join(', ')}.`
      : 'No plugin that is turned on has a command.',
    `Only in a terminal outside Linnya: ${namesIn('terminal')}.`,
  ].join('\n\n');
}

/** 在错误的环境调用了另一边的命令时的指引。 */
export function describeLinnyaCommandElsewhere(command: LinnyaCommandEntry): string {
  return command.environment === 'agent_shell'
    ? `linnya ${command.name} is available only inside a Linnya conversation (the agent's shell), not in this terminal. `
      + 'To use it from here, ask a Linnya agent with: linnya send "<what you need>" --project ID. '
      + 'Run linnya --help to see which commands work where.'
    : `linnya ${command.name} is a terminal command for driving Linnya from outside; it is not available inside a conversation's shell. `
      + 'Run linnya --help to see which commands work here.';
}

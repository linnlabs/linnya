/**
 * 一条命令的短名：可执行名加子命令，到第一个选项为止，例如 `linnya-slides export`、`linnya history workspace:/a.md`。
 *
 * plugin_cli / core_cli 的工具卡标题，和外部命令行调用后留在对话里的那条消息，说的是同一条命令，
 * 所以规则只放这一处，界面和 Host 不各写一份。选项之后常是长 ID 与路径，只在工具卡内容里完整显示。
 */
export function formatCliCommandName(executable: string, argv: readonly string[]): string {
  const firstOption = argv.findIndex(token => token.startsWith('-'));
  const subcommand = firstOption === -1 ? argv : argv.slice(0, firstOption);
  return [executable, ...subcommand].join(' ');
}

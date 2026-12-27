/**
 * 一条命令的短名：到第一个选项为止，例如 `linnya slides export`、`linnya history workspace:/a.md`。
 *
 * 工具卡标题和外部命令行运行后留在对话里的那条消息说的是同一条命令，所以规则只放这一处，
 * 界面和 Host 不各写一份。选项之后常是长 ID 与路径，只在工具卡内容里完整显示。
 */
export function formatLinnyaCommandName(argv: readonly string[]): string {
  const firstOption = argv.findIndex(token => token.startsWith('-'));
  const subcommand = firstOption === -1 ? argv : argv.slice(0, firstOption);
  return ['linnya', ...subcommand].join(' ');
}

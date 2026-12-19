export const PROGRESS_USAGE = [
  'linnya progress show                       查看当前项目指定的进展文档',
  'linnya progress set <workspace:/路径>      指定一份 Markdown 文档为进展文档，替换原来的；之后改名或移动无须重新指定',
  'linnya progress clear                      取消指定，不删除文档',
  '工作台只显示标题之后、下一个标题之前的正文，即返回里的 shownOnWorkbench。这一段直接写现在到哪一步、接下来做什么、在等谁；更新时间工作台自己会显示。',
  'set 与 clear 会写入项目数据，Shell 需要写权限（requires_write_access）。',
].join('\n');

export type ProgressCommand =
  | { readonly kind: 'show' }
  | { readonly kind: 'clear' }
  | { readonly kind: 'set'; readonly locator: string };

export function parseProgressCommand(argv: readonly string[]): ProgressCommand {
  const [action, locator, ...rest] = argv;
  if (action === 'set') {
    if (!locator?.startsWith('workspace:/') || rest.length > 0) throw new Error('set 需要且仅需要一个 workspace:/ 路径');
    return { kind: 'set', locator };
  }
  if ((action === 'show' || action === 'clear') && locator === undefined) return { kind: action };
  throw new Error('参数无效');
}

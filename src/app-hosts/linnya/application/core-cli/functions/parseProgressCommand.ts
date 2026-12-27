import {
  WORKBENCH_HEADLINE_MAX_LENGTH, WorkbenchProjectStatusInputSchema, type WorkbenchProjectStatusInput,
} from '@app/schemas/workbench';

export const PROGRESS_USAGE = [
  'linnya progress show                       查看当前项目状态与指定的进展文档',
  'linnya progress set <workspace:/路径>      指定一份 Markdown 文档为进展文档，替换原来的；之后改名或移动无须重新指定',
  'linnya progress clear                      取消指定，不删除文档',
  'linnya progress status <on_track|at_risk|off_track> "<一句话>"  更新项目状态（按计划、有风险、已误期），写清结论和原因',
  'linnya progress status clear               清除项目状态，保留进展文档',
  '总览只显示标题之后、下一个标题之前的正文，即返回里的 shownOnOverview。这一段直接写现在到哪一步、接下来做什么、在等谁；更新时间总览自己会显示。',
  'set、clear 与 status 会写入项目数据，Shell 需要写权限（requires_write_access）。',
].join('\n');

export type ProgressCommand =
  | { readonly kind: 'show' }
  | { readonly kind: 'clear' }
  | { readonly kind: 'status'; readonly status: WorkbenchProjectStatusInput | null }
  | { readonly kind: 'set'; readonly locator: string };

export function parseProgressCommand(argv: readonly string[]): ProgressCommand {
  const [action, locator, ...rest] = argv;
  if (action === 'status') {
    if (locator === 'clear' && !rest.length) return { kind: 'status', status: null };
    if (rest.length > 1) throw new Error('请把整句话放在一对引号里。');
    const parsed = WorkbenchProjectStatusInputSchema.safeParse({ health: locator, headline: rest[0] });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0] === 'health') throw new Error('状态请用 on_track、at_risk 或 off_track。');
      if (issue?.code === 'too_big') throw new Error(`请将项目状态缩短到 ${WORKBENCH_HEADLINE_MAX_LENGTH} 个字符以内。`);
      if (issue?.code === 'invalid_format') throw new Error('请去掉换行，把结论和原因写在同一行。');
      throw new Error('请在状态词后用引号加上一句话，写清结论和原因。');
    }
    return { kind: 'status', status: parsed.data };
  }
  if (action === 'set') {
    if (!locator?.startsWith('workspace:/') || rest.length > 0) throw new Error('set 需要且仅需要一个 workspace:/ 路径');
    return { kind: 'set', locator };
  }
  if ((action === 'show' || action === 'clear') && locator === undefined) return { kind: action };
  throw new Error('参数无效');
}

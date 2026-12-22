import type { DocumentCommentAnchor, DocumentCommentLabel } from '@app/schemas';

/** 给命令行和 Agent 看的文字；界面按文案键显示自己的语言。 */
export function describeCommentLabel(label: DocumentCommentLabel): string {
  return typeof label === 'string' ? label : label.fallback ?? label.key;
}

/** 内容还对得上时没有要说的，返回 null。 */
export function describeCommentAnchor(anchor: DocumentCommentAnchor): string | null {
  if (anchor === 'deleted') return '内容已删除';
  if (anchor === 'changed') return '原文已改动';
  return null;
}

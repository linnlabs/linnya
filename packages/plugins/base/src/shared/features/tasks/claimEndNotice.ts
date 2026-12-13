import type { HostNotificationSummary } from '@app/schemas';

/** 人怎样结束了这次领取；决定通知里怎么描述新状态。 */
export type BaseClaimEndChange =
  | { readonly kind: 'reclaim' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'status'; readonly label: string }
  | { readonly kind: 'cleared' };

/**
 * 写给原领取对话里 Agent 看的通知，不随界面语言切换：它和技能说明、CLI 回执是同一套 Agent 协议文字。
 * 真机试跑里被放回待办的 Agent 先写完整章、交付被拒后又自己重新领取，所以通知要明说“停止写回、别自己再领”。
 * 行 ID 让 Agent 能和自己 `task mine` / `task claim` 用过的行对上。
 */
export function claimEndNotice(rowId: string, change: BaseClaimEndChange): string {
  const task = `你领取的任务（行 ${rowId}）`;
  const what =
    change.kind === 'reclaim'
      ? `把${task}放回了待办`
      : change.kind === 'cancel'
        ? `把${task}改为取消`
        : change.kind === 'status'
          ? `把${task}改为「${change.label}」`
          : `清空了${task}的状态`;
  return `用户在多维表格里${what}，你的领取已结束。停止这条任务的写回和相关文档修改，告诉用户你做到了哪里；不要自己重新领取，等用户明确让你继续。`;
}

/** 标题固定在撤回时，动作和未命名占位都留给界面按当前语言翻译。 */
export function claimEndSummary(title: string | undefined, change: BaseClaimEndChange): HostNotificationSummary {
  return {
    key: `base.grid.task.claimEnd.${change.kind}`,
    params: {
      title: title ?? { key: 'base.detail.untitled' },
      ...(change.kind === 'status' ? { status: change.label } : {}),
    },
  };
}

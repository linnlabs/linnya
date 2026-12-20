import type { InjectionKey } from 'vue';

/**
 * Conversation 宿主向装配方上报底部输入区（含审批卡与输入框）的实测高度。
 *
 * 这里只描述底部输入区的当前高度，不暴露布局 store、通知条或页面壳。
 * 装配方不提供端口时，宿主不测量也不报错。
 */
export interface ConversationComposerHeightPort {
  readonly reportHeight: (height: number) => void;
}

export const CONVERSATION_COMPOSER_HEIGHT_PORT_KEY:
  InjectionKey<ConversationComposerHeightPort> = Symbol('conversation:composer-height');

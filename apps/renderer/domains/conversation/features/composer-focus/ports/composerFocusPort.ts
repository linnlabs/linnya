import { nextTick } from 'vue';

/** 输入框仅注册聚焦能力；插件和app都看不到Tiptap实例。 */
const participants = new Map<symbol, () => boolean>();
export function registerComposerInputFocus(focus: () => boolean): () => void {
  const id = Symbol('composer-focus');
  participants.set(id, focus);
  return () => { participants.delete(id); };
}
export function focusRegisteredComposerInput(): boolean {
  for (const focus of [...participants.values()].reverse()) if (focus()) return true;
  return false;
}

let isFocusOffered = false;

/**
 * 新对话的第一条消息发出后，居中的输入框换成对话底部的另一个实例。原来那个带着焦点离开时，
 * 把焦点交给同一轮渲染里挂载的下一个；没有人接就作废，不会留到以后抢焦点。
 */
export function offerComposerInputFocus(): void {
  isFocusOffered = true;
  void nextTick(() => { isFocusOffered = false; });
}
export function takeOfferedComposerInputFocus(): boolean {
  const offered = isFocusOffered;
  isFocusOffered = false;
  return offered;
}

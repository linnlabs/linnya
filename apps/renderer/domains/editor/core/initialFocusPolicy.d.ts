import type { Editor } from '@tiptap/core';
import type { EditorState } from '@tiptap/pm/state';

// 首开聚焦策略的实现仍是 JS；这里声明它对外的合同，供阅读位置恢复、引用跳转等 TS 编排和业务测试使用。
export const INITIAL_EDITOR_FOCUS_DELAY_MS: number;
export function countRootBlocksInEditorState(state: EditorState | null | undefined): number;
export function findFirstBaseBlockTextSelectionPos(state: EditorState | null | undefined): number | null;
export function shouldSkipInitialEditorFocus(editor: Editor | null | undefined): boolean;
export function keepPlacedSelectionOnInitialFocus(editor: Editor): void;
export function focusFirstEditableBlock(editor: Editor): boolean;
export function scheduleInitialEditorFocus(params: { editor: Editor; onComplete?: () => void }): ReturnType<typeof setTimeout>;

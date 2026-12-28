import type { Editor } from '@tiptap/core';
import type { EditorState } from '@tiptap/pm/state';
import { setPendingProjectionBatch } from '../store/pendingProjectionBatch';

function beginPendingDispatchBatch(
  editor: Editor,
  options?: { onFlush?: (durationMs: number) => void },
): () => void {
  const view = editor.view;
  const renderedState = view.state;
  const originalUpdateState = view.updateState;
  let latestState: EditorState = renderedState;
  setPendingProjectionBatch(editor, true);
  view.updateState = state => {
    latestState = state;
    view.state = state;
  };
  return () => {
    view.updateState = originalUpdateState;
    // updateState 需要从真正渲染过的状态计算插件/选择区变化，不能把批次末态当作旧状态。
    view.state = renderedState;
    try {
      const started = performance.now();
      view.updateState(latestState);
      options?.onFlush?.(performance.now() - started);
    } finally {
      setPendingProjectionBatch(editor, false);
    }
  };
}

/** 同一调用栈内同步完成投影：不会插入用户输入事件，无需反复切换 setEditable。 */
export function batchPendingDispatchesSync(
  editor: Editor,
  apply: () => undefined,
  options?: { onFlush?: (durationMs: number) => void },
): void {
  const finish = beginPendingDispatchBatch(editor, options);
  try {
    apply();
  } finally {
    finish();
  }
}

/** 由 Editor 串行队列调用；批次内推进真实 state，DOM 和插件视图只协调一次。 */
export async function batchPendingDispatches(
  editor: Editor,
  apply: () => Promise<unknown>,
  options?: { onFlush?: (durationMs: number) => void },
): Promise<void> {
  const view = editor.view;
  const editable = editor.isEditable;
  const focused = view.hasFocus();
  // 异步解析期间不能让用户输入混入投影事务，否则输入会被当作派生更新而漏记 dirty。
  editor.setEditable(false, false);
  const finish = beginPendingDispatchBatch(editor, options);
  try {
    await apply();
  } finally {
    try {
      finish();
    } finally {
      if (!editor.isDestroyed) {
        editor.setEditable(editable, false);
        // 临时锁定会让浏览器把焦点移出正文，不还回去用户接着打的字就丢了；期间点去别处的不抢回。
        if (focused && view.dom.ownerDocument.activeElement === view.dom.ownerDocument.body) view.focus();
      }
    }
  }
}

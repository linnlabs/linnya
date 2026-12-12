import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { NodeSelection, Plugin, PluginKey, Selection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { generateBlockId } from '@/shared/utils/idUtils';
import type { LatexBlockDraft, LatexBlockTarget } from '../definitions/latexEditor';
import { useLatexEditorStore } from '../store/latexEditor';

const draftKey = new PluginKey<LatexBlockDraft | null>('latexBlockDraft');

/** 和图片选择一样，确认前不替换原块。预览仅占用该块的显示位置，不进自动保存和撤销栈。 */
export function createLatexBlockDraftPlugin(editor: Editor) {
  return new Plugin<LatexBlockDraft | null>({
    key: draftKey,
    state: {
      init: () => null,
      apply(tr, draft) {
        const change: LatexBlockDraft | null | undefined = tr.getMeta(draftKey);
        if (change !== undefined) return change;
        if (!draft || !tr.docChanged) return draft;
        // 其他块的修改可以移动锚点，原块被替换后不能再向原位置提交。
        const blockPos = tr.mapping.map(draft.blockPos);
        return tr.doc.nodeAt(blockPos) === draft.blockNode ? { ...draft, blockPos } : null;
      },
    },
    props: {
      decorations(state) {
        const draft = draftKey.getState(state);
        if (!draft) return null;
        const { blockPos, blockNode, anchor } = draft;
        return DecorationSet.create(state.doc, [
          Decoration.widget(blockPos, anchor, { side: -1 }),
          Decoration.node(blockPos, blockPos + blockNode.nodeSize, { style: 'display: none' }),
        ]);
      },
    },
    view: () => ({
      update(view, previous) {
        const draft = draftKey.getState(view.state);
        const before = draftKey.getState(previous);
        if (draft?.anchor === before?.anchor) return;
        // 等事务被接纳、预览锚点挂载之后才打开输入框。新建时没有已提交的公式 ID。
        if (draft) useLatexEditorStore().showPanel(null, '', draft.anchor, editor);
        else useLatexEditorStore().setPanelVisible(false);
      },
    }),
  });
}

export function startLatexBlockDraft(tr: Transaction, { blockPos, blockNode }: LatexBlockTarget): void {
  const anchor = document.createElement('div');
  anchor.className = 'latex-block-view';
  tr.setMeta(draftKey, { blockPos, blockNode, anchor } satisfies LatexBlockDraft);
}

export function discardLatexBlockDraft(editor: Editor): void {
  if (draftKey.getState(editor.state)) editor.view.dispatch(editor.state.tr.setMeta(draftKey, null));
}

export function replaceWithLatexBlock(tr: Transaction, { blockPos, blockNode }: LatexBlockTarget, source: string): void {
  const formula = tr.doc.type.schema.nodes.latexBlock.create({
    id: blockNode.attrs.id || generateBlockId(),
    latexSource: source,
  });
  tr.replaceWith(blockPos, blockPos + blockNode.nodeSize, formula);
  tr.setSelection(NodeSelection.create(tr.doc, blockPos));
  tr.scrollIntoView();
}

export function submitLatexBlockDraft(editor: Editor, source: string): boolean {
  const draft = draftKey.getState(editor.state);
  if (!draft) return false;
  // 空白退出与取消相同。确认有效源码才单独成组，避免连带撤销紧邻的正文输入。
  if (!source.trim()) {
    discardLatexBlockDraft(editor);
    return true;
  }
  const tr = closeHistory(editor.state.tr);
  replaceWithLatexBlock(tr, draft, source);
  tr.setSelection(Selection.near(tr.selection.$to));
  editor.view.dispatch(tr);
  return true;
}

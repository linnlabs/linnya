import { NodeSelection, Selection } from 'prosemirror-state';

export function selectImageNodeAt(tr, pos) {
  const node = tr.doc.nodeAt(pos);
  if (node?.type.name !== 'imageBlock') return false;

  tr.setSelection(NodeSelection.create(tr.doc, pos));
  return true;
}

export function selectInsertedImageNode(tr, insertFrom) {
  const imagePos = tr.mapping.map(insertFrom, -1);
  return selectImageNodeAt(tr, imagePos);
}

/**
 * @param {import('prosemirror-state').EditorState} state
 * @param {number | undefined} imagePos
 */
export function findTextSelectionOutsideImage(state, imagePos) {
  const { selection } = state;
  if (!(selection instanceof NodeSelection)
      || selection.node.type.name !== 'imageBlock'
      || selection.from !== imagePos) return null;

  // 图片边界仍在 rootBlock 内；只找真实文本位置，避免再次选中首图或其他原子块。
  return Selection.findFrom(selection.$to, 1, true)
    ?? Selection.findFrom(selection.$from, -1, true);
}

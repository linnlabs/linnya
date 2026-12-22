import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { getRevisionState } from '../store/revisionState';
import { projectAcceptedRoots, type AcceptedRoots } from '../functions/projectAcceptedRoots';
import { replaceRevisionRoots } from '../functions/revisionProjectionBaseline';
import { findRootBlockPosById } from '../utils/pending/pendingRevisionHelpers';

/** 当前编辑器选区内容的“接受后”投影；只读修订状态，不改文档。 */
export function readAcceptedRoots(editor: Editor, roots: readonly ProseMirrorNode[]): AcceptedRoots {
  const state = getRevisionState(editor);
  return projectAcceptedRoots({
    roots,
    sessions: state.canonicalPendingSessions.value,
    projections: state.projections,
    projectionOnlyRoots: state.projectionOnlyRoots,
    readDocumentRoot: id => {
      const position = findRootBlockPosById(editor, id);
      return position === null ? null : editor.state.doc.nodeAt(position);
    },
  });
}

/**
 * 接受之后的整篇正文：在 `baseline` 上换掉已展开的待审块，不给 `blockId` 时是全部。
 * 整块待删、还没展开显示的块保持原样，它们接受后的文字编辑器里还没有。
 */
export function readAcceptedDocument(editor: Editor, baseline: ProseMirrorNode, blockId?: string): ProseMirrorNode {
  const accepted = new Map<string, ProseMirrorNode>();
  editor.state.doc.forEach(root => {
    const id: unknown = root.attrs.id;
    if (typeof id !== 'string' || (blockId !== undefined && id !== blockId)) return;
    const { roots: [next], pendingBlocks } = readAcceptedRoots(editor, [root]);
    if (pendingBlocks > 0 && next) accepted.set(id, next);
  });
  return replaceRevisionRoots(baseline, accepted);
}

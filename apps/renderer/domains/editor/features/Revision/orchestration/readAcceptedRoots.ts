import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { getRevisionState } from '../store/revisionState';
import { projectAcceptedRoots, type AcceptedRoots } from '../functions/projectAcceptedRoots';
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

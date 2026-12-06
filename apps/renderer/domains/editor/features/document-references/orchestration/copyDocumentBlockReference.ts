import type { Editor } from '@tiptap/core';
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { readReferenceBlockLabel } from '@linnya/markdown-document-core/references';
import { readDocumentReference } from '@plugin/renderer/documentReferences';
import { getCurrentWorkspaceProjectId, showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import { writeReferenceClipboard } from '../adapters/writeReferenceClipboard';
import { formatDocumentReferenceMarkdown } from '../functions/documentReferenceMarkdown';
import { readEditorReferenceRoots } from '../functions/readEditorReferenceRoots';

/**
 * 块菜单“复制这一节/这一段的引用”。剪贴板里是一个行内引用（指向这篇文档的这一块），
 * 粘到别处就是“文档 › 小节”标签；外部应用得到 `[文档 › 小节](项目内路径)`。
 * 引用编号在粘贴时由引用扩展的 transformPasted 换新，这里写的编号不会进入任何文档。
 */
export async function copyDocumentBlockReference(editor: Editor, documentId: string, rootBlock: ProseMirrorNode): Promise<void> {
  const blockId: unknown = rootBlock.attrs.id;
  const projectId = getCurrentWorkspaceProjectId();
  if (typeof blockId !== 'string' || !blockId || !projectId) throw new Error('Block reference needs a saved block in a project document');
  const presentation = await readDocumentReference({ projectId, documentId });
  const label = readReferenceBlockLabel(readEditorReferenceRoots(editor.state.doc), blockId, presentation.title);
  const { schema } = editor.state;
  const reference = schema.nodes.documentReference.create({ documentId, referenceId: crypto.randomUUID(), blockId });
  // 两层都开口：粘贴时并进光标所在的段落，而不是另起一块。
  const slice = new Slice(Fragment.from(schema.nodes.rootBlock.create(null, schema.nodes.baseBlock.create(null, reference))), 2, 2);
  const text = formatDocumentReferenceMarkdown({
    ...presentation,
    title: label && presentation.title ? `${presentation.title} › ${label}` : presentation.title,
  });
  const copied = writeReferenceClipboard({ version: 1, slice: slice.toJSON() }, text);
  showWorkspaceNotification(
    resolveCurrentEditorMessage(copied ? 'editor.documentReference.notice.copied' : 'editor.documentReference.notice.copyFailed'),
    copied ? 'success' : 'error'
  );
}

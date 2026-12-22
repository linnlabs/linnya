import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot';
import type { DocumentReferencePresentation } from '@app/schemas';
import type { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { useFileStore } from '@/app/active-document';
import { getMarkdownDocumentEditorRuntimePort } from '@/shared/ports/markdownDocumentEditorRuntimePort';
import { getWorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';
import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { keepPlacedSelectionOnInitialFocus } from '../../../core/initialFocusPolicy';
import { scrollEditorToBlock } from '../../RenderVirtualization';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import type { DocumentOccurrenceHit, DocumentOccurrenceJump } from '../definitions/documentOccurrenceJump';
import { readOccurrenceRange } from '../functions/readOccurrenceRange';
import { setReferenceReturn, type DocumentReferenceReturn } from '../store/referenceReturnStore';
import { showReferenceTarget, type ReferenceTargetScope } from './referenceTargetHighlight';

export interface DocumentReferenceJump {
  /** 已确认可打开的目标（status 为 available 且有类型）。 */
  readonly target: DocumentReferencePresentation & { readonly nodeType: string };
  readonly projectId: string;
  readonly blockId: string | null;
  /** 从哪篇文档点过来；内嵌编辑器、同一篇里跳转时为 null，不给“回到来源”。 */
  readonly source: DocumentReferenceReturn['source'] | null;
}

// 标题离视口顶端留一点空，不贴着顶边。
const TARGET_SCROLL_MARGIN_PX = 24;

async function openDocument(document: Omit<DocumentReferenceReturn['source'], 'title'> & { readonly title: string | null }): Promise<boolean> {
  return getWorkspaceNavigationPort().openDocumentByNodeType({
    documentId: document.documentId,
    projectId: document.projectId,
    nodeType: document.nodeType,
    displayName: document.title,
  });
}

/** 把选区放到那一处：引用选中整个标签，提及选中那几个字。找不到就留在块首。 */
function selectHit(editor: Editor, rootPos: number, hit: DocumentOccurrenceHit): void {
  const root = editor.state.doc.nodeAt(rootPos);
  const range = root ? readOccurrenceRange(root, rootPos, hit) : null;
  if (!range) return;
  const { doc } = editor.state;
  const selection = hit.kind === 'reference' ? NodeSelection.create(doc, range.from) : TextSelection.create(doc, range.from, range.to);
  editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView());
}

/**
 * 打开文档后定位到一个根块：滚过去，标出范围，光标放在块首或那一处。
 * 打开流程会等正文装好（含恢复上次的阅读位置）才返回，所以之后的定位不会被覆盖。
 * 打开期间又切到了别的文档（更晚的点击顶替了这次）时不再定位，返回 superseded。
 */
async function landOnBlock(documentId: string, blockId: string, scope: ReferenceTargetScope, hit: DocumentOccurrenceHit | null): Promise<'landed' | 'missing' | 'superseded'> {
  if (useFileStore().currentFilePath !== documentId) return 'superseded';
  const editor = getMarkdownDocumentEditorRuntimePort().getReadyEditor();
  if (!editor) return 'superseded';
  const located = await scrollEditorToBlock(editor, blockId, {
    select: 'cursor',
    scrollContainer: resolveEditorScrollRoot(editor),
    scrollMarginTop: TARGET_SCROLL_MARGIN_PX,
  });
  if (!located.ok || located.pos === undefined) return 'missing';
  if (hit) selectHit(editor, located.pos, hit);
  keepPlacedSelectionOnInitialFocus(editor);
  return showReferenceTarget(editor, blockId, scope) ? 'landed' : 'missing';
}

/**
 * 打开引用目标；引用的是一节或一段时，跳到那里、标出整节，并给出回到来源的按钮。
 */
export async function openDocumentReferenceTarget(jump: DocumentReferenceJump): Promise<void> {
  const { target, blockId } = jump;
  const opened = await openDocument({ documentId: target.documentId, projectId: jump.projectId, nodeType: target.nodeType, title: target.title });
  if (!opened || !blockId) return;
  const landed = await landOnBlock(target.documentId, blockId, 'section', null);
  if (landed === 'missing')
    showWorkspaceNotification(resolveCurrentEditorMessage('editor.documentReference.notice.blockMissing'), 'info');
  if (landed === 'landed' && jump.source && jump.source.documentId !== target.documentId)
    setReferenceReturn({ targetDocumentId: target.documentId, source: jump.source });
}

/**
 * 从“被引用”列表跳到来源里的那一处：只标出那一块（来源里的标题块不是被引用的范围），
 * 选中那个引用或那几个字，底部给“回到”列表所在的文档。
 */
export async function openDocumentOccurrence(jump: DocumentOccurrenceJump): Promise<void> {
  const { document, blockId } = jump;
  const opened = await openDocument({ ...document, projectId: jump.projectId });
  if (!opened || !blockId) return;
  const landed = await landOnBlock(document.documentId, blockId, 'block', jump.hit);
  if (landed === 'missing')
    showWorkspaceNotification(resolveCurrentEditorMessage('editor.documentReference.notice.occurrenceMissing'), 'info');
  if (landed === 'landed' && jump.returnTo && jump.returnTo.documentId !== document.documentId)
    setReferenceReturn({ targetDocumentId: document.documentId, source: jump.returnTo });
}

/** “回到来源”：切回来源文档，阅读位置与选区由文档会话按离开时记下的恢复。 */
export async function returnToReferenceSource(value: DocumentReferenceReturn): Promise<void> {
  await openDocument(value.source);
}

import type { DocumentReferencePresentation } from '@app/schemas';
import { useFileStore } from '@/app/active-document';
import { getMarkdownDocumentEditorRuntimePort } from '@/shared/ports/markdownDocumentEditorRuntimePort';
import { getWorkspaceNavigationPort } from '@plugin/renderer/workspaceNavigation';
import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { keepPlacedSelectionOnInitialFocus } from '../../../core/initialFocusPolicy';
import { scrollEditorToBlock } from '../../RenderVirtualization';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import { setReferenceReturn, type DocumentReferenceReturn } from '../store/referenceReturnStore';
import { showReferenceTarget } from './referenceTargetHighlight';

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

/**
 * 打开引用目标；引用的是一节或一段时，跳到那里、标出整节，并给出回到来源的按钮。
 * 打开流程会等目标正文装好（含恢复上次的阅读位置）才返回，所以之后的定位不会被覆盖。
 */
export async function openDocumentReferenceTarget(jump: DocumentReferenceJump): Promise<void> {
  const { target, blockId } = jump;
  await getWorkspaceNavigationPort().openDocumentByNodeType({
    documentId: target.documentId,
    projectId: jump.projectId,
    nodeType: target.nodeType,
    displayName: target.title,
  });
  if (!blockId) return;
  // 打开期间又切到了别的文档（更晚的点击顶替了这次），不再定位。
  if (useFileStore().currentFilePath !== target.documentId) return;
  const editor = getMarkdownDocumentEditorRuntimePort().getReadyEditor();
  if (!editor) return;
  const container = editor.view.dom.closest('.editor-shell');
  const located = await scrollEditorToBlock(editor, blockId, {
    select: 'cursor',
    scrollContainer: container instanceof HTMLElement ? container : null,
    scrollMarginTop: TARGET_SCROLL_MARGIN_PX,
  });
  if (located.ok) keepPlacedSelectionOnInitialFocus(editor);
  if (!located.ok || !showReferenceTarget(editor, blockId)) {
    showWorkspaceNotification(resolveCurrentEditorMessage('editor.documentReference.notice.blockMissing'), 'info');
    return;
  }
  if (jump.source && jump.source.documentId !== target.documentId)
    setReferenceReturn({ targetDocumentId: target.documentId, source: jump.source });
}

/** “回到来源”：切回来源文档，阅读位置与选区由文档会话按离开时记下的恢复。 */
export async function returnToReferenceSource(value: DocumentReferenceReturn): Promise<void> {
  await getWorkspaceNavigationPort().openDocumentByNodeType({
    documentId: value.source.documentId,
    projectId: value.source.projectId,
    nodeType: value.source.nodeType,
    displayName: value.source.title,
  });
}

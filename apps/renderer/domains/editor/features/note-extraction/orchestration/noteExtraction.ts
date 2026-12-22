import { documentSaveNotificationKey } from '@/app/notification';
import type { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  normalizeWorkspaceNodeName,
  type MarkdownBlockExtractionPreview,
  type MarkdownBlockExtractionResult,
} from '@app/schemas';
import type { EditorMessageResolver } from '../../../definitions/editorMessages';
import type { NoteExtractionPort } from '../definitions/noteExtraction';
import { readNoteExtractionBlocker } from '../functions/noteExtractionText';
import {
  closeNoteExtraction,
  failNoteExtraction,
  noteExtractionDialogState as state,
  replaceNoteExtractionPreview,
  setNoteExtractionFolders,
  setNoteExtractionSaving,
  showNoteExtraction,
} from '../store/noteExtractionDialogStore';

export interface NoteExtractionDependencies {
  readonly port: NoteExtractionPort;
  readonly projectId: () => string | null;
  /** 把编辑器里还没保存的输入写进库：预览和抽出都按库里的正文算。 */
  readonly save: (editor: Editor, documentId: string) => Promise<void>;
  /** 抽出后把原文的新正文装回编辑器。 */
  readonly refresh: (editor: Editor, documentId: string) => Promise<void>;
  readonly notify: typeof showWorkspaceNotification;
  readonly message: EditorMessageResolver;
}

interface ExtractionTarget {
  readonly editor: Editor;
  readonly projectId: string;
  readonly documentId: string;
  readonly blockId: string;
  readonly rootBlockPos: number;
}

/** 抽出后光标放在原来那一节的位置（留了引用就是那一段），原文接着能编辑。 */
function placeCaret(editor: Editor, position: number): void {
  if (editor.isDestroyed) return;
  const { doc } = editor.state;
  const selection = TextSelection.near(doc.resolve(Math.min(position + 1, doc.content.size)));
  editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView());
  editor.commands.focus(undefined, { scrollIntoView: false });
}

/**
 * 块菜单“抽成新笔记”：先保存再预览，对话框确认后抽出；抽出由后端一次事务完成，这里只按结果更新对话框和编辑器。
 * 预览之后原文被改过时按最新内容重新预览、让用户再确认，不按旧的说明直接抽。
 */
export function createNoteExtraction(deps: NoteExtractionDependencies) {
  let target: ExtractionTarget | null = null;
  let generation = 0;

  const request = (current: ExtractionTarget) => ({ projectId: current.projectId, documentId: current.documentId, blockId: current.blockId });
  const refuse = (preview: Exclude<MarkdownBlockExtractionPreview, { status: 'ready' }>) => deps.notify(
    preview.status === 'blocked' ? readNoteExtractionBlocker(preview.blocker, deps.message) : deps.message('editor.noteExtraction.unavailable'),
    'warning',
  );

  async function settle(current: ExtractionTarget, result: MarkdownBlockExtractionResult, name: string): Promise<void> {
    switch (result.status) {
      case 'extracted':
        closeNoteExtraction();
        target = null;
        await deps.refresh(current.editor, current.documentId);
        placeCaret(current.editor, current.rootBlockPos);
        deps.notify(deps.message('editor.noteExtraction.extracted', { name }), 'success');
        return;
      case 'changed': {
        const preview = await deps.port.preview(request(current));
        if (preview.status === 'ready') return replaceNoteExtractionPreview(preview, deps.message('editor.noteExtraction.changed'));
        closeNoteExtraction();
        return refuse(preview);
      }
      case 'name_taken':
        return failNoteExtraction(deps.message('editor.noteExtraction.nameTaken'));
      case 'folder_unavailable': {
        const listed = await deps.port.listFolders({ projectId: current.projectId, documentId: current.documentId });
        setNoteExtractionFolders(listed.folders, listed.documentParentId);
        return failNoteExtraction(deps.message('editor.noteExtraction.folderUnavailable'));
      }
      case 'blocked':
      case 'unavailable':
        closeNoteExtraction();
        return refuse(result);
    }
  }

  return {
    async open(editor: Editor, documentId: string, rootBlockPos: number, rootBlock: ProseMirrorNode): Promise<void> {
      const blockId: unknown = rootBlock.attrs.id;
      const projectId = deps.projectId();
      if (typeof blockId !== 'string' || !blockId || !projectId) throw new Error('Note extraction needs a saved block in a project document');
      const token = ++generation;
      const current: ExtractionTarget = { editor, projectId, documentId, blockId, rootBlockPos };
      // 打开前的保存未经过工作区文件处理器，失败时不能继续读旧正文或误报为预览读取失败。
      try {
        await deps.save(editor, documentId);
      } catch (error) {
        console.error('[NoteExtraction] 预览前原文未保存', { documentId, blockId, error });
        deps.notify(deps.message('editor.shortcuts.save.unexpectedError'), 'error', { recoveryKey: documentSaveNotificationKey(documentId) });
        return;
      }
      const [preview, listed] = await Promise.all([
        deps.port.preview(request(current)),
        deps.port.listFolders({ projectId, documentId }),
      ]);
      if (token !== generation) return;
      if (preview.status !== 'ready') return refuse(preview);
      target = current;
      showNoteExtraction({
        preview, folders: listed.folders, folderId: listed.documentParentId,
        name: preview.suggestedName || deps.message('editor.noteExtraction.untitled'),
      });
    },

    async submit(): Promise<void> {
      const current = target;
      const preview = state.preview;
      // 抽出进行中再点（双击、回车连按）不发第二次：一次确认只产生一篇新笔记。
      if (!current || !preview || state.saving) return;
      // 与后端写入同一条规则：先得到最终名称，判空和完成提示才与实际建出的笔记一致。
      const name = normalizeWorkspaceNodeName(state.name);
      if (!name) return failNoteExtraction(deps.message('editor.noteExtraction.nameRequired'));
      setNoteExtractionSaving(true);
      try {
        await deps.save(current.editor, current.documentId);
        const result = await deps.port.extract({
          ...request(current), name, parentFolderId: state.folderId, keep: state.keep,
          expectedVersionNumber: preview.expectedVersionNumber,
          expectedPending: preview.expectedPending.map(item => ({ id: item.id, revision: item.revision })),
        });
        await settle(current, result, name);
      } catch (error) {
        console.error('[NoteExtraction] 抽成新笔记未完成', { documentId: current.documentId, blockId: current.blockId, error });
        failNoteExtraction(deps.message('editor.noteExtraction.failed'));
      } finally {
        setNoteExtractionSaving(false);
      }
    },

    cancel(): void {
      generation += 1;
      target = null;
      closeNoteExtraction();
    },
  };
}

export type NoteExtraction = ReturnType<typeof createNoteExtraction>;

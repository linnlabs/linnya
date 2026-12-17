import { showWorkspaceNotification } from '@plugin/renderer/workspaceRuntime';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import type { MarkdownTableCellClipboardNotifications } from '@/domains/editor/shared/markdown-content';

export function createEmbeddedMarkdownTableCellNotifications(): MarkdownTableCellClipboardNotifications {
  return {
    notifyPaste() {
      showWorkspaceNotification(
        resolveCurrentEditorMessage('editor.tableCell.pasteAsText'),
        'info',
      );
    },
    notifyDrop() {
      showWorkspaceNotification(
        resolveCurrentEditorMessage('editor.tableCell.dropRejected'),
        'info',
      );
    },
  };
}

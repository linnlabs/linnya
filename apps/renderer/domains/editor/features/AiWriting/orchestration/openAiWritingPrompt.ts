import { useNotificationStore } from '@/app/notification';
import type { useUIStore } from '@/shared/stores/ui';
import { resolveCurrentEditorMessage } from '../../../functions/resolveCurrentEditorMessage';
import { useAiWritingStore } from '../store/aiWritingStore';

type AiPromptOpener = Pick<ReturnType<typeof useUIStore>, 'showAiPrompt'>;

/** 打开 AI 写作输入条的唯一入口（空格、快捷键、斜杠菜单）。写作进行中只提示，不打开。 */
export function openAiWritingPrompt(
  uiStore: AiPromptOpener,
  request: Parameters<AiPromptOpener['showAiPrompt']>[0],
): void {
  if (useAiWritingStore().isWriting) {
    useNotificationStore().show(resolveCurrentEditorMessage('editor.aiWriting.inProgress'), 'info');
    return;
  }
  uiStore.showAiPrompt(request);
}

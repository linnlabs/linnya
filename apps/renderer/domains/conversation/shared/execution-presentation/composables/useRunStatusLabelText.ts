import { useLocalization } from '@app/localization';
import { useConversationLocalization } from '../../../ui/useConversationLocalization';
import type { RunStatusLabel } from '../definitions/runStatus';

/** 工具 owner 的文字来自插件注册的文案表，和工具卡标题一样按当前语言解析。 */
export function useRunStatusLabelText(): (label: RunStatusLabel) => string {
  const { conversationMessage } = useConversationLocalization();
  const { message } = useLocalization();
  return label => (label.source === 'conversation'
    ? conversationMessage(label.key)
    : message(label.text.key, label.text.fallback, label.text.params));
}

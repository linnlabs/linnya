import * as contract from '@app/schemas/conversation-attention';
import type { ConversationAttentionControl } from '../../../application/conversation-attention';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

const DEFAULT_SESSION_KEY = 'default';

/**
 * 把通知总开关读写与 Renderer 可见性上报接到 App Server 的 Backend Renderer Request 注册表。
 * 可见性按每个 Renderer 会话独立保存，并在窗口导航、崩溃或销毁（sessionSignal abort）时自动清除。
 */
export function registerConversationAttentionRequests(
  attention: ConversationAttentionControl,
  registry: BackendRendererRequestRegistryPort,
): void {
  const boundSessionCleanups = new Set<string>();

  registry.handle(contract.CONVERSATION_ATTENTION_SETTINGS_GET_CHANNEL, () => (
    contract.ConversationAttentionSettingsSchema.parse(attention.settings.read())
  ));

  registry.handle(contract.CONVERSATION_ATTENTION_SETTINGS_SET_CHANNEL, request => (
    contract.ConversationAttentionSettingsSchema.parse(
      attention.settings.write(contract.ConversationAttentionSettingsSetRequestSchema.parse(request)),
    )
  ));

  registry.handleWithContext(contract.CONVERSATION_ATTENTION_VISIBILITY_REPORT_CHANNEL, (context, request) => {
    const report = contract.ConversationAttentionVisibilityReportSchema.parse(request);
    const sessionKey = context?.rendererSessionId ?? DEFAULT_SESSION_KEY;
    if (context?.sessionSignal && !boundSessionCleanups.has(sessionKey)) {
      boundSessionCleanups.add(sessionKey);
      context.sessionSignal.addEventListener('abort', () => {
        boundSessionCleanups.delete(sessionKey);
        attention.visibility.remove(sessionKey);
      }, { once: true });
    }
    attention.visibility.report(sessionKey, {
      windowFocused: report.window_focused,
      visibleConversationId: report.visible_conversation_id,
    });
    return null;
  });
}

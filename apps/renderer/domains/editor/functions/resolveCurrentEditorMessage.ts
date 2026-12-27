import { resolveLocalizedText, resolveRegisteredMessage, useLocalizationStore } from '@app/localization';
import { ensureEditorLocalizationRegistered } from '../orchestration/ensureEditorLocalizationRegistered';
import { EDITOR_MESSAGE_FALLBACKS } from '../definitions/editorMessageCatalog';
import type { EditorMessageKey, EditorMessageResolver } from '../definitions/editorMessages';

export function resolveCurrentEditorMessage(
  key: EditorMessageKey,
  params?: Parameters<EditorMessageResolver>[1],
): string {
  // 文件选择等非组件入口可能先于编辑器视图请求文案。
  ensureEditorLocalizationRegistered();
  const localizationStore = useLocalizationStore();

  return resolveLocalizedText(
    params === undefined
      ? { key, fallback: EDITOR_MESSAGE_FALLBACKS[key] }
      : { key, fallback: EDITOR_MESSAGE_FALLBACKS[key], params },
    {
      locale: localizationStore.currentLocale,
      fallbackLocale: localizationStore.fallbackLocale,
      resolveMessage: resolveRegisteredMessage,
    },
  );
}

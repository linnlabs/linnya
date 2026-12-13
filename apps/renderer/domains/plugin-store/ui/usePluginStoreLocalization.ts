import { formatStorageBytes, useLocalization } from '@app/localization';
import type { PluginStoreMessageResolver, PluginStoreText } from '../definitions/pluginStoreMessages';
import { createPluginStoreMessageResolver } from '../functions/resolvePluginStoreMessage';

export interface UsePluginStoreLocalizationResult {
  readonly pluginStoreMessage: PluginStoreMessageResolver;
  /** 文案与字节格式化绑定当前语言后的入口，传给需要文案的规则函数。 */
  readonly pluginStoreText: PluginStoreText;
}

export function usePluginStoreLocalization(): UsePluginStoreLocalizationResult {
  const { message, currentLocale } = useLocalization();
  const pluginStoreMessage = createPluginStoreMessageResolver(message);

  return {
    pluginStoreMessage,
    pluginStoreText: {
      message: pluginStoreMessage,
      // 每次调用时才读语言：界面切换语言后无需重新创建入口。
      formatBytes: bytes => formatStorageBytes(bytes, currentLocale.value),
    },
  };
}

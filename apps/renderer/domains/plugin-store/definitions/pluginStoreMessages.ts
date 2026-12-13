import type { MessageParams } from '@app/localization';
import type { PluginStoreMessageKey } from './pluginStoreMessageCatalog';

export type { PluginStoreMessageKey };

export type PluginStoreMessageResolver = (
  key: PluginStoreMessageKey,
  params?: MessageParams,
) => string;

/** 文案解析与字节格式化绑定到当前语言后的一组入口；规则函数只接收它，不直接读本地化 store。 */
export interface PluginStoreText {
  readonly message: PluginStoreMessageResolver;
  readonly formatBytes: (bytes: number) => string;
}

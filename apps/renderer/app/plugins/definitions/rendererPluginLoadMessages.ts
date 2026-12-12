import type { MessageParams } from '@app/localization';
import type { RendererPluginLoadMessageKey } from './rendererPluginLoadMessageCatalog';

export type { RendererPluginLoadMessageKey };

export type RendererPluginLoadMessageResolver = (
  key: RendererPluginLoadMessageKey,
  params?: MessageParams,
) => string;

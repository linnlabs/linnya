import { z } from 'zod';
import { createFileWebConfigStore } from '../web-config/createFileWebConfigStore';
import {
  DEFAULT_WEB_SEARCH_SETTINGS,
  WEB_SEARCH_ENGINE_IDS,
  WEB_SEARCH_KEY_SOURCES,
  type WebSearchConfig,
  type WebSearchSettings,
} from '../../../tools/web/websearch/definitions/webSearchConfig';
import { normalizeWebSearchSettings } from '../../../tools/web/websearch/functions/normalizeWebSearchConfig';
import { projectActiveWebSearchConfig } from '../../../tools/web/websearch/functions/projectActiveWebSearchConfig';
import { resolveWebSearchConfigUpdate } from '../../../tools/web/websearch/functions/resolveWebSearchConfigUpdate';

const SettingsSchema = z
  .object({
    engine: z.enum(WEB_SEARCH_ENGINE_IDS),
    slots: z.partialRecord(
      z.enum(WEB_SEARCH_ENGINE_IDS),
      z
        .object({
          keySource: z.enum(WEB_SEARCH_KEY_SOURCES).optional(),
          byokKey: z.string().min(1).optional(),
          searxngBaseUrl: z.string().optional(),
        })
        .strict()
    ),
  })
  .strict();

export const FileWebSearchConfigStore = createFileWebConfigStore<WebSearchSettings, WebSearchConfig>({
  namespace: 'web-search',
  defaults: DEFAULT_WEB_SEARCH_SETTINGS,
  schema: SettingsSchema,
  normalize: normalizeWebSearchSettings,
  project: projectActiveWebSearchConfig,
  resolve: resolveWebSearchConfigUpdate,
  // 旧偏好只提取非敏感字段，不能把旧文件中的 Key 写入凭据存储。
  previousPreferences(input) {
    const { settings } = z.object({
      version: z.literal(3),
      settings: z.object({
        engine: z.unknown(),
        slots: z.record(z.string(), z.object({
          keySource: z.unknown().optional(),
          searxngBaseUrl: z.unknown().optional(),
        })),
      }),
    }).parse(input);
    return normalizeWebSearchSettings(settings);
  },
});

export type FileWebSearchConfigStore = Awaited<ReturnType<typeof FileWebSearchConfigStore.open>>;

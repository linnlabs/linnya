import { z } from 'zod';
import { createFileWebConfigStore } from '../web-config/createFileWebConfigStore';
import {
  DEFAULT_WEB_READ_SETTINGS,
  WEB_READ_MANAGED_READER_IDS,
  type WebReadConfig,
  type WebReadSettings,
} from '../../../tools/web/webread/definitions/webReadConfig';
import { normalizeWebReadSettings } from '../../../tools/web/webread/functions/normalizeWebReadConfig';
import { projectActiveWebReadConfig } from '../../../tools/web/webread/functions/projectActiveWebReadConfig';
import { resolveWebReadConfigUpdate } from '../../../tools/web/webread/functions/resolveWebReadConfigUpdate';

const SettingsSchema = z
  .object({
    renderEnabled: z.boolean(),
    managedReader: z.enum(WEB_READ_MANAGED_READER_IDS),
    slots: z.partialRecord(
      z.enum(['metaso_reader', 'jina_reader']),
      z
        .object({
          byokKey: z.string().min(1).optional(),
        })
        .strict()
    ),
  })
  .strict();

export const FileWebReadConfigStore = createFileWebConfigStore<WebReadSettings, WebReadConfig>({
  namespace: 'web-read',
  defaults: DEFAULT_WEB_READ_SETTINGS,
  schema: SettingsSchema,
  normalize: normalizeWebReadSettings,
  project: projectActiveWebReadConfig,
  resolve: resolveWebReadConfigUpdate,
  // 旧偏好只提取非敏感字段，不能把旧文件中的 Key 写入凭据存储。
  previousPreferences(input) {
    const { settings } = z.object({
      version: z.literal(1),
      settings: z.object({
        renderEnabled: z.unknown(),
        managedReader: z.unknown(),
        slots: z.record(z.string(), z.unknown()),
      }),
    }).parse(input);
    return normalizeWebReadSettings({ ...settings, slots: {} });
  },
});

export type FileWebReadConfigStore = Awaited<ReturnType<typeof FileWebReadConfigStore.open>>;

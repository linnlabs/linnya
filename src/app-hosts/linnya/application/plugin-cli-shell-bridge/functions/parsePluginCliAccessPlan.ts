import type { BackendPluginCliAccessPlan, BackendPluginCliInputFile } from '@linnya/plugin-host-contract/backend';
import { z } from 'zod';

const PluginCliAccessPlanSchema = z
  .object({
    internalDataAccess: z.enum(['none', 'required', 'write']),
    conversationFiles: z.enum(['none', 'read', 'write']),
    externalFiles: z.enum(['denied', 'read']),
    network: z.literal('denied'),
    guiControl: z.literal('denied'),
    localIpcControl: z.literal('denied'),
    conversationDecisions: z.literal('write').optional(),
    hostInference: z.array(z.enum(['embed', 'text', 'ocr-profile', 'ocr'])).optional(),
  })
  .strict();

const PluginCliInputFilesSchema = z.array(
  z.object({ option: z.string().min(1), path: z.string().min(1) }).strict(),
).default([]);

/** 磁盘插件是运行时 JavaScript，TypeScript contribution 不能充当授权事实。 */
export function parsePluginCliAccessPlan(value: unknown): BackendPluginCliAccessPlan {
  return PluginCliAccessPlanSchema.parse(value);
}

export function parsePluginCliInputFiles(value: unknown): readonly BackendPluginCliInputFile[] {
  return PluginCliInputFilesSchema.parse(value);
}

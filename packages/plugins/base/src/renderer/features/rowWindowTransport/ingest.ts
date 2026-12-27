import { invokeRendererPluginIpc } from '@plugin/renderer/pluginIpcClient';
import type { BaseIngestOperations } from '../../../shared/definitions/ingest';
import {
  ingestBatchesListReplySchema,
  ingestChannel,
  ingestMessageSchema,
  ingestRuleReplySchema,
  ingestRulesListReplySchema,
  ingestSourcePauseReplySchema,
  ingestSourceUnbindReplySchema,
} from '../../../shared/features/ingest/messages';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';

async function request(payload: unknown): Promise<unknown> {
  const reply = await invokeRendererPluginIpc<unknown>(
    basePluginMeta.id,
    ingestChannel,
    ingestMessageSchema.parse(payload)
  );
  if (!reply.success) throw new Error(reply.userMessage?.fallback ?? reply.error);
  return reply.data;
}

export const ingestOperations: BaseIngestOperations = {
  async listRules(input) {
    return ingestRulesListReplySchema.parse(await request({ op: 'listRules', ...input }));
  },
  async listBatches(input) {
    return ingestBatchesListReplySchema.parse(await request({ op: 'listBatches', ...input }));
  },
  async enableRule(input) {
    return ingestRuleReplySchema.parse(await request({ op: 'enableRule', ...input }));
  },
  async pauseRule(input) {
    return ingestRuleReplySchema.parse(await request({ op: 'pauseRule', ...input }));
  },
  async pauseSource(input) {
    return ingestSourcePauseReplySchema.parse(await request({ op: 'pauseSource', ...input }));
  },
  async unbindSource(input) {
    return ingestSourceUnbindReplySchema.parse(await request({ op: 'unbindSource', ...input }));
  },
};

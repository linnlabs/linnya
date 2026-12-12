import {
  invokeRendererPluginGeneration,
  invokeRendererPluginIpc,
} from '@plugin/renderer/pluginIpcClient';
import { z } from 'zod';
import type { BaseGenerationOperations } from '../../../shared/definitions/generation';
import {
  generationChannel,
  generationMessage,
  generationStart,
  recoverableBatch,
  generationProgress,
  referenceImageFields,
  stalePage,
} from '../../../shared/features/generation/messages';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
async function request(payload: unknown, confirmed = false) {
  // 必须在按钮的当前输入事件中同步进入专用门面；普通 IPC 没有确认资格。
  const invoke = confirmed ? invokeRendererPluginGeneration : invokeRendererPluginIpc;
  const reply = await invoke<unknown>(
    basePluginMeta.id,
    generationChannel,
    generationMessage.parse(payload)
  );
  if (!reply.success) {
    if (confirmed && reply.error === 'user_interface_required')
      return { status: 'user_interface_required' };
    throw new Error(reply.userMessage?.fallback ?? reply.error);
  }
  return reply.data;
}
export async function readReferenceImageFields(containerId: string, columnId: string) {
  return referenceImageFields.parse(
    await request({ op: 'listReferenceImageFields', containerId, columnId })
  );
}
export async function suggestGenerationColumnName(containerId: string, candidates: readonly string[]) {
  return z.string().min(1).nullable().parse(
    await request({ op: 'suggestColumnName', containerId, candidates })
  );
}
export const generationOperations: BaseGenerationOperations = {
  async listRecoverable(containerId) {
    return z.array(recoverableBatch).parse(await request({ op: 'listRecoverable', containerId }));
  },
  async configure(target) {
    return z
      .strictObject({ revision: z.int() })
      .parse(await request({ op: 'configure', ...target }));
  },
  async submit(target) {
    return generationStart.parse(await request({ op: 'submit', ...target }, true));
  },
  async resume(containerId, batchId) {
    return generationStart.parse(await request({ op: 'resume', containerId, batchId }, true));
  },
  async retry(containerId, batchId, rowIds) {
    return generationStart.parse(
      await request({ op: 'retry', containerId, batchId, rowIds }, true)
    );
  },
  async progress(containerId, batchId) {
    return generationProgress.parse(await request({ op: 'progress', containerId, batchId }));
  },
  async stop(containerId, batchId) {
    await request({ op: 'stop', containerId, batchId });
  },
  async cancelItem(containerId, batchId, rowId) {
    await request({ op: 'cancelItem', containerId, batchId, rowId });
  },
  async release(containerId, batchId) {
    await request({ op: 'release', containerId, batchId });
  },
  async stale(target) {
    return stalePage.parse(await request({ op: 'rowIds' in target ? 'staleRows' : 'stale', ...target }));
  },
};

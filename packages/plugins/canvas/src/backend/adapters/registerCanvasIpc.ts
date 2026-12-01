import { z } from 'zod';
import type { BackendPluginIpcHandlerRegistrar } from '@plugin/backend/pluginContribution';
import { assertPluginRuntimeEnabled } from '@plugin/backend/pluginRuntime';
import {
  readBackendPluginRendererContext,
  type BackendPluginRendererContext,
} from '@plugin/backend/pluginIpcRuntime';
import {
  CANVAS_PLUGIN_ID,
  CanvasChangesRequestSchema,
  CanvasEditingRequestSchema,
  CanvasReadRequestSchema,
  CanvasUndoRequestSchema,
  CanvasCloseRequestSchema,
  CanvasGroupsRequestSchema,
  CanvasCloseGroupRequestSchema,
  CanvasReviewRequestSchema,
  CanvasWithdrawGroupRequestSchema,
  CanvasResolveApprovalRequestSchema,
  CanvasReadImageRequestSchema,
  CanvasHistoryPreviewRequestSchema,
  CanvasHistoryBudgetRequestSchema,
  isCanvasUserFailureCode,
} from '../../shared';
import { Logger } from '@plugin/backend/workspaceRuntime';
import { projectCanvasBusinessFailure } from './projectCanvasCliFailure';
import { createCanvasLedgerCommit } from './createCanvasLedgerCommit';
import {
  readCanvasClipboard,
  readCanvasSelectionContext,
} from '../orchestration/readCanvasSelectionContext';
import type { CanvasIpcServices } from '../definitions/canvasIpcServices';
import { readCanvasTagCatalog } from '../features/canvasDocument';
import type { CanvasDatabase } from '../definitions/canvasDatabase';

export const CANVAS_IPC_CHANNELS = [
  'canvas:read',
  'canvas:commit',
  'canvas:changes',
  'canvas:editing',
  'canvas:undo',
  'canvas:close',
  'canvas:groups',
  'canvas:complete-group',
  'canvas:review',
  'canvas:withdraw',
  'canvas:approval',
  'canvas:import-image',
  'canvas:prepare-image',
  'canvas:read-image',
  'canvas:context',
  'canvas:clipboard',
  'canvas:arrange',
  'canvas:cancel-arrange',
  'canvas:history-preview',
  'canvas:history-budget',
  'canvas:tags',
] as const;

/** 每个 channel 的业务处理；外层统一做启用检查、取消与失败投影。 */
function createCanvasIpcHandlers(database: CanvasDatabase, services: () => CanvasIpcServices) {
  return {
    'canvas:read': (payload: unknown, context?: BackendPluginRendererContext) => {
      const input = CanvasReadRequestSchema.parse(payload);
      return services().runtime.read(input.documentId, undefined, input.viewId, context);
    },
    // 改内容的请求把入口给的行动账本登记口传进提交事务，执行者是用户。
    'canvas:commit': (payload: unknown, context?: BackendPluginRendererContext) =>
      services().runtime.commit(payload, context?.recordDocumentChange),
    'canvas:changes': (payload: unknown) => {
      const input = CanvasChangesRequestSchema.parse(payload);
      return services().runtime.changes(input.documentId, input.afterSequence);
    },
    'canvas:editing': (payload: unknown) => {
      services().runtime.protect(CanvasEditingRequestSchema.parse(payload));
      return null;
    },
    'canvas:undo': (payload: unknown, context?: BackendPluginRendererContext) =>
      services().runtime.undo(
        CanvasUndoRequestSchema.parse(payload),
        context?.recordDocumentChange
      ),
    'canvas:close': (payload: unknown) => {
      const input = CanvasCloseRequestSchema.parse(payload);
      services().arrangement.close(input.documentId, input.viewId);
      services().runtime.close(input.documentId, input.viewId);
      return null;
    },
    'canvas:groups': (payload: unknown) => {
      const input = CanvasGroupsRequestSchema.parse(payload);
      services().runtime.assertDocument(input.documentId);
      return services().runtime.editing.listGroups(input.documentId, Date.now(), input.viewId);
    },
    'canvas:complete-group': (payload: unknown) => {
      const input = CanvasCloseGroupRequestSchema.parse(payload);
      services().runtime.assertDocument(input.documentId);
      services().runtime.editing.closeGroup(input);
      return null;
    },
    'canvas:review': (payload: unknown) => {
      const input = CanvasReviewRequestSchema.parse(payload);
      services().runtime.assertDocument(input.documentId);
      services().runtime.editing.reviewElement(input);
      return null;
    },
    'canvas:withdraw': (payload: unknown, context?: BackendPluginRendererContext) => {
      const input = CanvasWithdrawGroupRequestSchema.parse(payload);
      services().runtime.assertDocument(input.documentId);
      return services().runtime.editing.withdraw(
        input,
        Date.now(),
        createCanvasLedgerCommit(context?.recordDocumentChange)
      );
    },
    'canvas:approval': (payload: unknown, context?: BackendPluginRendererContext) => {
      const input = CanvasResolveApprovalRequestSchema.parse(payload);
      services().runtime.assertDocument(input.documentId);
      return services().runtime.editing.resolveApproval(
        input,
        Date.now(),
        context?.recordDocumentChange
      );
    },
    'canvas:import-image': (payload: unknown, context?: BackendPluginRendererContext) =>
      services().images.importImage(payload, context?.recordDocumentChange),
    'canvas:prepare-image': (payload: unknown) => services().images.prepareImage(payload),
    'canvas:read-image': (payload: unknown) =>
      services().images.readImage(CanvasReadImageRequestSchema.parse(payload)),
    'canvas:arrange': (payload: unknown, context?: BackendPluginRendererContext) =>
      services().arrangement.arrange(payload, context?.recordDocumentChange),
    'canvas:cancel-arrange': (payload: unknown) => {
      services().arrangement.cancel(payload);
      return null;
    },
    'canvas:clipboard': (payload: unknown) => readCanvasClipboard(database, payload),
    'canvas:history-preview': (payload: unknown) => {
      const value = CanvasHistoryPreviewRequestSchema.parse(payload);
      return services().runtime.history.preview(value.documentId, value.versionId);
    },
    'canvas:history-budget': (payload: unknown) => {
      const value = CanvasHistoryBudgetRequestSchema.parse(payload);
      return services().runtime.history.budget(value.documentId);
    },
    'canvas:context': (payload: unknown) => readCanvasSelectionContext(database, payload),
    'canvas:tags': (payload: unknown) => readCanvasTagCatalog(database, payload),
  };
}

export function registerCanvasIpc(input: {
  readonly database: CanvasDatabase;
  readonly services: () => CanvasIpcServices;
  readonly register: BackendPluginIpcHandlerRegistrar;
}): void {
  const { database, register, services } = input;
  const logger = new Logger('CanvasIpc');
  const handlers = createCanvasIpcHandlers(database, services);
  for (const channel of CANVAS_IPC_CHANNELS) {
    register(CANVAS_PLUGIN_ID, channel, async (event, payload) => {
      assertPluginRuntimeEnabled({
        pluginId: CANVAS_PLUGIN_ID,
        pluginName: 'Canvas',
        action: '操作画布',
      });
      try {
        const context = readBackendPluginRendererContext(event);
        context?.signal.throwIfAborted();
        return { success: true, data: await handlers[channel](payload, context) };
      } catch (error) {
        const business = projectCanvasBusinessFailure(error);
        const code =
          error instanceof z.ZodError || business
            ? business?.code === 'document_missing'
              ? 'missing'
              : 'validation'
            : 'crash';
        if (code === 'crash') logger.error('Canvas IPC 处理失败', { channel, error });
        return {
          success: false,
          // 用户可能遇到的失败只回传编号，文案由知道界面语言的 Renderer 决定；其余保留原文。
          error:
            (business && isCanvasUserFailureCode(business.code)
              ? business.code
              : business?.message) ??
            (error instanceof z.ZodError ? 'canvas_invalid_request' : 'canvas_operation_failed'),
          diagnostic: { code, reason: business?.code, pluginId: CANVAS_PLUGIN_ID, channel },
        };
      }
    });
  }
}

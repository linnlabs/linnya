import type { JsonValue, RecordClaimRevocationTarget } from '@app/schemas';
import { agentReviewTransport } from '../agentReview';
import { z } from 'zod';
import { generationOperations } from './generation';
import {
  tagsResult,
  columnMessage,
  createManyResult,
  previewResult,
} from '../../../shared/features/columnManagement/messages';
import { changeResult } from '../../../shared/features/columnManagement/changeResult';
import {
  layoutSchema,
  type ViewChange,
  type ViewSettings,
} from '../../../shared/features/baseDocument/layout';
import {
  invokeRendererPluginIpc,
  invokeRendererPluginClaimRevocation,
} from '@plugin/renderer/pluginIpcClient';
import { onRendererPluginPush } from '@plugin/renderer/pluginPushClient';
import { tableDisplayName } from '../../shared/functions/tableDisplayName';
import {
  gridMessageSchema,
  assetId,
  imageChoices,
  agentChoices,
  tableChoices,
  relationChoices,
  linkedRowSchema,
  rowEditSchema,
  rowBatchSchema,
  setColumnResult,
  pasteReceiptSchema,
  chunkReceiptSchema,
  savedColumnsSchema,
} from '../../../shared/features/gridOperations/messages';
import type {
  BaseCellWrite,
  BaseRowWindowSource,
  BaseColumnOperations,
  BaseGridOperations,
  BaseTableChange,
  BaseRowQuery,
  BaseRowWindowRequest,
  BaseWindowRow,
} from '../../../shared/definitions/rowWindow';
import type { BaseClaimEndOptions } from '../../../shared/definitions/tasks';
import { basePluginMeta } from '../../../shared/manifest/basePlugin';
import {
  changesSchema,
  deltaSchema,
  backlinksResult,
  historyResult,
  countSchema,
  statisticsResult,
  groupsResult,
  findResult,
  pageSchema,
  rowChanged,
  rowInvoke,
  writeReceiptSchema,
} from '../../../shared/features/rowWindow/messages';

export { readReferenceImageFields, suggestGenerationColumnName } from './generation';

async function invoke(message: unknown) {
  const reply = await invokeRendererPluginIpc<unknown>(basePluginMeta.id, rowInvoke, message);
  if (!reply.success) throw new Error(reply.userMessage?.fallback ?? reply.error);
  return reply.data;
}
export function subscribeRendererTable(
  containerId: string,
  listener: (change: BaseTableChange) => void,
  onError: (error: unknown) => void,
  ready?: () => void
) {
  const subscriptionId = crypto.randomUUID();
  const request = { containerId, subscriptionId };
  let closed = false;
  const off = onRendererPluginPush(basePluginMeta.id, rowChanged, payload => {
    const change = changesSchema.parse(payload);
    if (change.subscriptionId === subscriptionId) listener(change);
  });
  const registered = invoke({ op: 'watch', request });
  void registered
    .then(() => {
      if (!closed) ready?.();
    })
    .catch(error => {
      if (!closed) onError(error);
    });
  return () => {
    closed = true;
    off();
    // 快速切页可能早于登记回执。先确认登记完成再释放，以免遗留后端监听。
    void registered
      .then(
        () => invoke({ op: 'unwatch', request }),
        () => undefined
      )
      .catch(error => {
        // 视图已取消订阅，释放失败只留诊断，不能在下一张表上弹出旧页面的读取错误。
        console.warn('[base:row-window] 取消行窗口订阅失败', { containerId, subscriptionId, error });
      });
  };
}
export async function readWindowDelta(
  request: BaseRowWindowRequest,
  known: readonly Pick<BaseWindowRow, 'rowId' | 'version'>[]
) {
  return deltaSchema.parse(await invoke({ op: 'delta', request, known }));
}
export async function readCurrentLayout(containerId: string) {
  return layoutSchema
    .safeExtend({
      taskTable: z.literal(true).optional(),
      taskTarget: z.object({ projectId: z.string(), statusId: z.string() }).optional(),
    })
    .parse(await invoke({ op: 'layout', request: { containerId } }));
}
export function createBaseRendererRowSource(
  /** 这次写格会结束对话领取时，返回授权所需的项目和结束选项；不结束领取返回 undefined。 */
  claimRevocation?: (
    request: BaseCellWrite
  ) => ({ readonly projectId: string } & BaseClaimEndOptions) | undefined,
  confirmBatch?: (
    changes: readonly BaseCellWrite[]
  ) => Promise<readonly RecordClaimRevocationTarget[] | null>
): BaseRowWindowSource &
  Required<
    Pick<BaseRowWindowSource, 'statistics' | 'groups' | 'find' | 'subscribeTable' | 'generation'>
  > & {
    operations: BaseGridOperations &
      Required<Pick<BaseGridOperations, 'moveRows' | 'deleteRows' | 'restoreRows'>>;
    columnOperations: BaseColumnOperations;
  } {
  async function confirmAndWrite(message: object, changes: readonly BaseCellWrite[]) {
    const targets = await confirmBatch?.(changes);
    if (!targets) return null;
    // 点击确认时同步取得这一批行的授权，通知和停答选项与后端逐行提交的内容完全相同。
    const claimEnds = Object.fromEntries(
      targets.map(({ id, notice, stopActiveRun }) => [id, { notice, stopActiveRun }])
    );
    const reply = await invokeRendererPluginClaimRevocation<unknown>(
      basePluginMeta.id,
      rowInvoke,
      targets,
      { ...message, claimEnds }
    );
    if (!reply.success) throw new Error(reply.userMessage?.fallback ?? reply.error);
    return reply.data;
  }
  return {
    generation: generationOperations,
    agentReview: agentReviewTransport,
    async readBacklinks(containerId, rowId) {
      return backlinksResult.parse(
        await invoke({ op: 'backlinks', request: { containerId, rowId } })
      );
    },
    async readHistory(containerId, rowId) {
      return historyResult.parse(await invoke({ op: 'history', request: { containerId, rowId } }));
    },
    columnOperations: {
      async createMany(request) {
        return createManyResult.parse(await invoke(columnMessage.parse({ op: 'columnCreateMany', request })));
      },
      async listTags(containerId) {
        return tagsResult.parse(await invoke({ op: 'columnTags', request: { containerId } }))
          .result;
      },
      async previewType(request) {
        return previewResult.parse(await invoke({ op: 'columnPreview', request }));
      },
      async apply(request) {
        return changeResult.parse(
          await invoke(columnMessage.parse({ op: 'columnChange', request }))
        );
      },
    },
    operations: {
      async moveBoardCard(request) {
        const message = { op: 'moveBoardCard', request };
        const revocation = claimRevocation?.(request);
        if (!revocation) return rowEditSchema.parse(await invoke(message));
        // 拖到别的泳道结束领取：与改状态格同一授权方式，改值、结束领取、落位在后端一个事务里完成。
        const { projectId, ...claimEnd } = revocation;
        const reply = await invokeRendererPluginClaimRevocation<unknown>(
          basePluginMeta.id,
          rowInvoke,
          { projectId, id: request.rowId, expectedRevision: request.expectedVersion, ...claimEnd },
          { ...message, claimEnd }
        );
        if (!reply.success) throw new Error(reply.userMessage?.fallback ?? reply.error);
        return rowEditSchema.parse(reply.data);
      },
      async addRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'addRow', request }));
      },
      async appendRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'appendRow', request }));
      },
      async moveRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'moveRow', request }));
      },
      async moveRows(request) {
        return rowBatchSchema.parse(await invoke({ op: 'moveRows', request }));
      },
      async restoreRows(request) {
        return rowBatchSchema.parse(await invoke({ op: 'restoreRows', request }));
      },
      async deleteRows(request) {
        return rowBatchSchema.parse(await invoke({ op: 'deleteRows', request }));
      },
      async createLinkedRow(request) {
        return linkedRowSchema.parse(await invoke({ op: 'createLinkedRow', request }));
      },
      async duplicateRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'duplicateRow', request }));
      },
      async restoreRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'restoreRow', request }));
      },
      async deleteRow(request) {
        return rowEditSchema.parse(await invoke({ op: 'deleteRow', request }));
      },
      async writeCellChunks(request) {
        const rows = new Map<string, Array<(typeof request.cells)[number]>>();
        for (const cell of request.cells) {
          const row = rows.get(cell.rowId);
          if (row) row.push(cell);
          else rows.set(cell.rowId, [cell]);
        }
        // 同一行所有格子必须在同一版提交；IPC 每次只等一小批。
        const pending = [...rows.values()];
        let committedRows = 0;
        for (let i = 0; i < pending.length; i += 50) {
          const receipt = chunkReceiptSchema.parse(
            await invoke({
              op: 'writeCellChunks',
              request: { ...request, cells: pending.slice(i, i + 50).flat() },
            })
          );
          if (!receipt.ok)
            return { ...receipt, committedRows: committedRows + receipt.committedRows };
          committedRows += receipt.result.committedRows;
        }
        return { ok: true, result: { committedRows } };
      },
      saveViewStatistics({ statistics, ...target }) {
        return saveViewSettings({ ...target, patch: { statistics } });
      },
      async setColumnValues(request) {
        const message = { op: 'setColumnValues', request };
        const result = setColumnResult.parse(await invoke(message));
        if (result.ok || result.code !== 'user_interface_required' || !confirmBatch) return result;
        const ids = new Set(result.issues?.map(issue => issue.rowId));
        const { containerId, columnId, value } = request;
        const confirmed = await confirmAndWrite(
          message,
          request.rows
            .filter(row => ids.has(row.rowId))
            .map(row => ({ ...row, containerId, columnId, value }))
        );
        return confirmed === null
          ? { ok: false, code: 'cancelled', message: 'base.grid.task.batchCancelled' }
          : setColumnResult.parse(confirmed);
      },
      async writeCells(request) {
        const message = { op: 'writeCells', request };
        const result = pasteReceiptSchema.parse(await invoke(message));
        if (result.ok || result.code !== 'user_interface_required' || !confirmBatch) return result;
        const confirmed = await confirmAndWrite(
          message,
          request.cells.flatMap((cell, i) =>
            result.cells[i].code === 'user_interface_required'
              ? [{ ...cell, containerId: request.containerId }]
              : []
          )
        );
        return confirmed === null
          ? { ...result, code: 'cancelled', message: 'base.grid.task.batchCancelled' }
          : pasteReceiptSchema.parse(confirmed);
      },
      async saveViewColumns(request) {
        return savedColumnsSchema.parse(await invoke({ op: 'saveViewColumns', request }));
      },
    },
    async readWindow(request) {
      return pageSchema.parse(await invoke({ op: 'window', request }));
    },
    async statistics(request, columnIds) {
      return statisticsResult.parse(await invoke({ op: 'statistics', request, columnIds }));
    },
    async groups(request, columnId) {
      return groupsResult.parse(await invoke({ op: 'groups', request, columnId }));
    },
    async find(request, search) {
      return findResult.parse(await invoke({ op: 'find', request, search }));
    },
    async count(request) {
      return countSchema.parse(await invoke({ op: 'count', request }));
    },
    async locate(request, rowId) {
      return countSchema.nullable().parse(await invoke({ op: 'locate', request, rowId }));
    },
    async writeCell(request) {
      const message = { op: 'write', request };
      const revocation = claimRevocation?.(request);
      if (revocation) {
        const { projectId, ...claimEnd } = revocation;
        // 结束领取的授权只在当前点击内有效，不能先异步读取领取者或角色。
        const reply = await invokeRendererPluginClaimRevocation<unknown>(
          basePluginMeta.id,
          rowInvoke,
          {
            projectId,
            id: request.rowId,
            expectedRevision: request.expectedVersion,
            ...claimEnd,
          },
          { ...message, claimEnd }
        );
        if (!reply.success) throw new Error(reply.userMessage?.fallback ?? reply.error);
        return writeReceiptSchema.parse(reply.data);
      }
      return writeReceiptSchema.parse(await invoke(message));
    },
    subscribeTable: subscribeRendererTable,
    subscribe(containerId, listener) {
      return subscribeRendererTable(
        containerId,
        event => event.rows?.forEach(listener),
        error => console.error(error)
      );
    },
  };
}

/**
 * 不套当前视图的计数。页面数据源的 count 会换成当前视图的筛选，列设置要按整张表判断时
 * （例如评分上限调低前数超限的格）走这里。
 */
export async function countTableRows(query: BaseRowQuery) {
  return countSchema.parse(await invoke({ op: 'count', request: query }));
}

/**
 * 按整张表读几行，不套当前视图：重复值可能落在被筛掉的行上。
 * 每行先定位再读一行，只用于重复值列表这类最多几条的场合。已不在表里的行不出现在结果里。
 */
export async function readTableRowsById(
  containerId: string,
  columnIds: readonly string[],
  rowIds: readonly string[]
): Promise<readonly BaseWindowRow[]> {
  const query: BaseRowQuery = { containerId, sorts: [] };
  const rows = await Promise.all(
    [...new Set(rowIds)].map(async rowId => {
      const index = countSchema.nullable().parse(await invoke({ op: 'locate', request: query, rowId }));
      if (index === null) return null;
      const page = pageSchema.parse(
        await invoke({
          op: 'window',
          request: { ...query, columnIds: [...columnIds], window: { kind: 'range', start: index, limit: 1 } },
        })
      );
      const row = page.rows[0];
      return row?.rowId === rowId ? row : null;
    })
  );
  return rows.filter(row => row !== null);
}

/** 可关联的表；名字去掉文档树里的扩展名，选择器、列头菜单和新建行提示里只给人看表名。 */
export async function readRelationTables(containerId: string, columnId?: string) {
  return tableChoices
    .parse(await invoke({ op: 'relationTables', request: { containerId, columnId } }))
    .map(table => ({ ...table, name: tableDisplayName(table.name) }));
}
export async function searchRelationTargets(request: {
  containerId: string;
  columnId: string;
  query: string;
}) {
  const { containerId, columnId, query } = request;
  return relationChoices.parse(
    await invoke({ op: 'relationCandidates', request: { containerId, columnId, query } })
  );
}
export async function saveViewSettings(request: {
  containerId: string;
  viewId: string | null;
  expectedLayoutRevision: number;
  patch: ViewSettings;
}) {
  return savedColumnsSchema.parse(
    await invoke(gridMessageSchema.parse({ op: 'saveViewSettings', request }))
  );
}

export async function appendTableRow(
  containerId: string,
  cells?: Readonly<Record<string, JsonValue>>
) {
  return rowEditSchema.parse(
    await invoke({ op: 'appendRow', request: { containerId, ...(cells ? { cells } : {}) } })
  );
}
export async function editTableView(
  containerId: string,
  expectedLayoutRevision: number,
  change: ViewChange
) {
  return countSchema.parse(
    await invoke({ op: 'editView', request: { containerId, expectedLayoutRevision, change } })
  );
}

export async function readAssignableAgents(containerId: string) {
  return agentChoices.parse(await invoke({ op: 'assigneeAgents', request: { containerId } }));
}

export async function adoptTableImage(containerId: string, bytes: string, fileName: string) {
  return assetId.parse(
    await invoke({ op: 'adoptImage', request: { containerId, bytes, fileName } })
  );
}
export async function listProjectImagePage(request: {
  containerId: string;
  query: string;
  afterAssetId?: string;
}) {
  return imageChoices.parse(await invoke({ op: 'imageChoices', request }));
}
export async function readImageThumbnail(containerId: string, assetId: string) {
  return z
    .string()
    .startsWith('data:image/png;base64,')
    .nullable()
    .parse(await invoke({ op: 'imageThumbnail', request: { containerId, assetId } }));
}

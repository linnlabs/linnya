import { readFile } from 'node:fs/promises';
import { parseFileLocator } from '@app/schemas/file-locator';
import type { BackendPluginCliExecutionContext } from '@plugin/backend/pluginCli';
import { Logger, publishWorkspaceDocumentUpdated } from '@plugin/backend/workspaceRuntime';
import { baseFileType } from '../../../shared/manifest/basePlugin';
import { resolveWorkspaceDocumentPath } from '@plugin/backend/workspaceDocumentProjection';
import { z } from 'zod';
import { baseDatabase } from '../../../backend/adapters/baseHost';
import { requireBaseProject, readLayout } from '../../../backend/features/baseDocument/content';
import { viewChangeSchema } from '../../../backend/features/baseDocument/layout';
import { editLayout } from '../../../backend/features/baseDocument/editLayout';
import { viewProjection } from '../../../backend/features/baseDocument/columns';
import type { BaseRowsFor } from '../../../backend/features/rowWindow/runtime';
import { projectRow } from '../../../backend/features/rowWindow/source';
import { writeRowBatch } from '../../../backend/features/recordWrites/batch';
import type { BaseCommand } from './parse';

async function readInput(
  context: BackendPluginCliExecutionContext,
  locator: string
): Promise<unknown> {
  if (!context.stageConversationFile) throw new Error('当前宿主没有交付会话文件读取能力。');
  const staged = await context.stageConversationFile(locator);
  return JSON.parse(await readFile(staged.file.path, { encoding: 'utf8', signal: context.signal }));
}
export async function executeBaseCommand(
  command: BaseCommand,
  context: BackendPluginCliExecutionContext,
  rowsFor: BaseRowsFor
) {
  const projectId = context.projectId;
  if (!projectId) throw new Error('需要当前会话的项目身份。');
  const db = baseDatabase(context.hostContext);
  const locator = command.table.startsWith('workspace:')
    ? parseFileLocator(command.table)
    : undefined;
  const table =
    locator?.kind === 'workspace'
      ? resolveWorkspaceDocumentPath(db, { projectId, path: locator.locator })?.id
      : command.table;
  if (!table) throw new Error('找不到当前项目的表路径。');
  requireBaseProject(db, table, projectId);
  const file = command.file !== undefined ? await readInput(context, command.file) : undefined;
  context.signal.throwIfAborted();
  if (command.kind === 'layout')
    return { ok: true as const, result: { tableId: table, ...readLayout(db, table) } };
  if (
    command.kind === 'viewAdd' ||
    command.kind === 'viewUpdate' ||
    command.kind === 'viewDelete'
  ) {
    const change =
      command.kind === 'viewAdd'
        ? { kind: 'add', view: file }
        : command.kind === 'viewUpdate'
          ? { kind: 'update', id: command.viewId, patch: file }
          : { kind: 'remove', id: command.viewId };
    const next = editLayout(
      db,
      projectId,
      table,
      command.revision,
      viewChangeSchema.parse(change),
      context.recordDocumentChange
    );
    if (next.revision !== command.revision) {
      // 命令持有最外层事务。提交后再通知打开该表的消费者，以免它们重读到旧布局。
      try {
        publishWorkspaceDocumentUpdated({
          projectId,
          documentId: table,
          nodeType: baseFileType.nodeType,
          mutationKind: 'incremental',
          versionNumber: next.revision,
        });
      } catch (error) {
        new Logger('BaseDocument').error('布局已提交，文档更新通知失败', {
          documentId: table,
          error: String(error),
        });
      }
    }
    return {
      ok: true as const,
      result: { tableId: table, revision: next.revision, views: next.views },
    };
  }
  const runtime = rowsFor(db, projectId, {
    agentRunId: context.agentRunId,
    conversationId: context.conversationId,
  });
  switch (command.kind) {
    case 'rows': {
      const { view, columns } = viewProjection(runtime.layoutFor(table), command.viewId);
      return {
        ok: true as const,
        result: await runtime.source.readWindow({
          containerId: table,
          sorts: view?.order.sorts ?? [],
          filter: view?.filter,
          columnIds: columns.map(c => c.columnId),
          window: command.window,
        }),
      };
    }
    case 'row': {
      const layout = runtime.layoutFor(table),
        row = runtime.access.records.read(command.rowId);
      if (!row || row.inTrash || row.containerId !== table)
        return { ok: false as const, code: 'record_unavailable', message: '目标行已不在这张表。' };
      return {
        ok: true as const,
        result: {
          ...projectRow(
            row,
            layout.columns.map(c => c.columnId)
          ),
          positionKey: row.positionKey,
        },
      };
    }
    case 'batch':
      return writeRowBatch(
        runtime,
        table,
        z.array(z.unknown()).parse(file),
        command.mode,
        context.signal
      );
    case 'single':
      return writeRowBatch(runtime, table, [command.item], 'atomic', context.signal);
    case 'add':
      return writeRowBatch(runtime, table, [{ op: 'add', cells: file }], 'atomic', context.signal);
  }
}

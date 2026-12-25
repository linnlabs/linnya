import { issueSummary } from '../../../backend/features/recordWrites/preflightRows';
import { upsertRows, upsertInput } from '../../../backend/features/recordWrites/upsert';
import {
  commitIngestBatch,
  describeSourceLocks,
  readLayoutWithSources,
  enableIngestRule,
  getIngestBatchReceipt,
  listIngestBatchReceipts,
  listIngestRules,
  pauseIngestRule,
  pauseIngestSource,
  previewIngestBatch,
  saveIngestRule,
  unbindIngestSource,
} from '../../../backend/features/ingest';
import {
  ingestPayloadSchema,
  ingestRuleSpecSchema,
} from '../../../shared/features/ingest/messages';
import { createLinkedRow } from '../../../backend/features/rowWindow/createLinkedRow';
import { isFindableColumn } from '../../../shared/definitions/columnTypes';
import { duplicateRow } from '../../../backend/features/gridOperations/duplicateRow';
import { readCursorTime } from '../../../backend/features/rowWindow/source';
import { atQueryTime } from '../../../shared/features/rowWindow/filter';
import { newView } from '../../../backend/features/baseDocument/newView';
import { openCsvExport } from '../../../backend/features/csv/exportView';
import { importCsv, previewCsv } from '../../../backend/features/csv/importView';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { link, open, readFile, unlink, writeFile } from 'node:fs/promises';
import { formatConversationFileLocator } from '@app/schemas/file-locator';
import { relationTitles, titleField } from '../../../backend/features/rowWindow/relationTitles';
import { readStale } from '../../../backend/features/generation/selection';
import { actOnTask } from '../../../backend/features/tasks/actions';
import { TaskFailure } from '../../../backend/features/tasks/functions/resolveTaskBindings';
import { queryTasks } from '../../../backend/features/tasks/query';
import { readTaskNotes } from '../../../backend/features/tasks/noteHistory';
import { taskBindings } from '../../../backend/features/tasks/functions/resolveTaskBindings';
import { handoffCaller } from '../../../backend/features/tasks/gridProjection';
import {
  isHumanAction,
  type TaskCaller,
} from '../../../backend/features/tasks/functions/taskRules';
import { executeColumnMessage } from '../../../backend/features/columnManagement/executeMessage';
import { describeAgentRules } from '../../../shared/features/agentAccess/columnAccess';
import { agentColumnChangeProblem } from '../../../backend/features/columnManagement/agentColumnAccess';
import { changeColumn, createColumns } from '../../../backend/features/columnManagement/manageColumns';
import { cliCreateSpec, cliCreateSpecs } from '../columns/parse';
import { toTaskOptions } from '../../../shared/features/tasks/taskOptions';
import { parseFileLocator } from '@app/schemas/file-locator';
import type { BackendPluginCliExecutionContext } from '@plugin/backend/pluginCli';
import { resolveWorkspaceDocumentPath } from '@plugin/backend/workspaceDocumentProjection';
import { z } from 'zod';
import { baseDatabase } from '../../../backend/adapters/baseHost';
import { requireBaseProject, readLayout } from '../../../backend/features/baseDocument/content';
import {
  newViewSchema,
  viewOrderSchema,
  viewPatchSchema,
  type ViewChange,
} from '../../../shared/features/baseDocument/layout';
import { readFileContent, readJson } from '../arguments/readArguments';
import { editLayout } from '../../../backend/features/baseDocument/editLayout';
import { viewProjection } from '../../../backend/features/baseDocument/columns';
import type { BaseRowsFor } from '../../../backend/features/rowWindow/runtime';
import { projectRow, projectRowValues } from '../../../backend/features/rowWindow/presentation';
import { setColumnValues } from '../../../backend/features/gridOperations/setColumnValues';
import { setColumnInput } from '../../../shared/features/gridOperations/messages';
import { writeRowBatch } from '../../../backend/features/recordWrites/batch';
import { resolveColumn } from '../../../backend/features/recordWrites/prepareChange';
import type { BaseCommand } from './parse';
import { withDisplayText } from './readableRows';
import { findMatches } from './findMatches';
import {
  createAgentChangeRecorder,
  reviewedRecordPort,
} from '../../../backend/features/agentReview';

async function readInput(
  context: BackendPluginCliExecutionContext,
  locator: string
): Promise<unknown> {
  if (!context.stageConversationFile) throw new Error('当前宿主未提供会话文件读取能力。');
  const staged = await context.stageConversationFile(locator);
  const text = await readFile(staged.file.path, { encoding: 'utf8', signal: context.signal });
  return readJson(`文件 ${locator}`, text);
}
export async function executeBaseCommand(
  command: BaseCommand,
  context: BackendPluginCliExecutionContext,
  openRows: BaseRowsFor,
  conversationRoot: string
) {
  const projectId = context.projectId;
  if (!projectId) throw new Error('需要当前会话的项目身份。');
  const db = baseDatabase(context.hostContext);
  const recorder = createAgentChangeRecorder(context);
  const rowsFor: BaseRowsFor = (database, project) =>
    openRows(
      database,
      project,
      false,
      undefined,
      recorder && (records => reviewedRecordPort(database, projectId, records, recorder))
    );
  context.signal.throwIfAborted();
  const cli = { db, project: projectId, conversationId: context.conversationId };
  function caller(records: ReturnType<BaseRowsFor>['access']['records']): TaskCaller {
    const identity = handoffCaller(records);
    if (identity.kind === 'user' || identity.conversationId !== context.conversationId)
      throw new TaskFailure('conversation_required', '任务命令需要宿主提供当前对话。');
    return {...identity,executorName:context.externalSender?.name};
  }
  if (command.kind === 'taskAction' && isHumanAction(command.request.action))
    throw new TaskFailure('user_interface_required', '请在界面中修改任务状态或审核任务。');
  if (command.kind === 'taskProject') {
    const { records } = rowsFor(db, projectId).access;
    return {
      ok: true as const,
      result: queryTasks(db, projectId, records, command.action, caller(records)),
    };
  }
  function tableId(input: string, project: string) {
    const locator = input.startsWith('workspace:') ? parseFileLocator(input) : undefined;
    const id =
      locator?.kind === 'workspace'
        ? resolveWorkspaceDocumentPath(db, { projectId: project, path: locator.locator })?.id
        : input;
    if (!id) throw new Error('当前项目中未找到指定的表路径。');
    requireBaseProject(db, id, project);
    return id;
  }
  const table = tableId(command.table, projectId);
  if (command.kind === 'csvExport') {
    const csv = openCsvExport(db, rowsFor(db, projectId), table, command.viewId, context.signal);
    const name = 'table-' + randomUUID() + '.csv';
    const file = path.join(conversationRoot, name);
    const staged = file + '.tmp';
    const handle = await open(staged, 'wx');
    try {
      let bytes: number;
      try {
        await writeFile(handle, csv.chunks, { signal: context.signal });
        bytes = (await handle.stat()).size;
      } finally {
        await handle.close();
      }
      context.signal?.throwIfAborted();
      // link 保留原来的独占创建合同，任何失败都不会公布不完整的 CSV。
      await link(staged, file);
      return {
        ok: true as const,
        result: {
          file: formatConversationFileLocator(name),
          count: csv.count,
          bytes,
          unresolvedAssetIds: csv.unresolvedAssetIds,
        },
      };
    } finally {
      await unlink(staged);
    }
  }
  if (command.kind === 'csvPreview' || command.kind === 'csvImport') {
    if (!context.stageConversationFile) throw new Error('当前宿主未提供会话文件读取能力。');
    const staged = await context.stageConversationFile(command.file);
    const text = await readFile(staged.file.path, { encoding: 'utf8', signal: context.signal });
    const runtime = rowsFor(db, projectId);
    if (command.kind === 'csvPreview') {
      const preview = previewCsv(
        db,
        projectId,
        runtime,
        table,
        text,
        {
          match: command.match,
          skipInvalidRows:command.skipInvalidRows,
          fields: command.fields,
          createTypes: command.createTypes,
          percentPlain: command.percentPlain,
        },
        cli
      );
      return {
        ok: true as const,
        result: {
          ...preview,
          ...issueSummary(preview.issues, preview.issuesTotal),
        },
      };
    }
    const result = await importCsv(
      db,
      projectId,
      runtime,
      { ...command, containerId: table, text },
      context.signal,
      cli
    );
    return result.ok
      ? { ok: true as const, result }
      : {
          ok: false as const,
          code: 'code' in result && typeof result.code==='string'?result.code:'csv_import_failed',
          message: result.message ?? '导入失败。',
          result,
        };
  }
  if (command.kind === 'taskList' || command.kind === 'taskAction') {
    const access = rowsFor(db, projectId).access;
    return {
      ok: true as const,
      result:
        command.kind === 'taskList'
          ? queryTasks(
              db,
              projectId,
              access.records,
              command.action,
              caller(access.records),
              table,
              command.viewId
            )
          : actOnTask(db, projectId, access, table, caller(access.records), command.request),
    };
  }
  if (command.kind === 'generationStale')
    return {
      ok: true as const,
      result: readStale(db, projectId, rowsFor(db, projectId).access.records, {
        ...command,
        columnId: resolveColumn(readLayout(db, table), command.columnId).columnId,
        containerId: table,
      }),
    };
  const file =
    'file' in command && command.file !== undefined
      ? await readInput(context, command.file)
      : undefined;
  context.signal.throwIfAborted();
  if (command.kind === 'ingestRuleSave') {
    const spec = readFileContent(command.file, ingestRuleSpecSchema, file);
    return { ok: true as const, result: saveIngestRule(db, projectId, table, spec) };
  }
  if (command.kind === 'ingestRuleList') {
    return {
      ok: true as const,
      result: listIngestRules(db, projectId, table, {
        sourceId: command.sourceId,
        includeUnbound: command.includeUnbound,
      }),
    };
  }
  if (command.kind === 'ingestRuleEnable') {
    return { ok: true as const, result: enableIngestRule(db, projectId, table, command.rule) };
  }
  if (command.kind === 'ingestRulePause') {
    return { ok: true as const, result: pauseIngestRule(db, projectId, table, command.rule) };
  }
  if (command.kind === 'ingestSourcePause') {
    return {
      ok: true as const,
      result: pauseIngestSource(db, projectId, table, command.sourceId),
    };
  }
  if (command.kind === 'ingestSourceUnbind') {
    return {
      ok: true as const,
      result: unbindIngestSource(db, projectId, table, command.sourceId, { draftsOnly: true }),
    };
  }
  if (command.kind === 'ingestBatchGet') {
    return {
      ok: true as const,
      result: getIngestBatchReceipt(db, projectId, table, command.rule, command.batchId),
    };
  }
  if (command.kind === 'ingestBatchList') {
    return {
      ok: true as const,
      result: listIngestBatchReceipts(db, projectId, table, {
        ruleKey: command.rule,
        sourceId: command.sourceId,
        limit: command.limit,
      }),
    };
  }
  if (command.kind === 'columnAdd') {
    const allowSimilar = command.allowSimilar ? { allowSimilar: true } : {};
    const target = { containerId: table, expectedLayoutRevision: command.expectedLayoutRevision };
    if (!Array.isArray(file))
      return changeColumn(
        db,
        projectId,
        {
          ...readFileContent(command.file, cliCreateSpec, file),
          ...allowSimilar,
          kind: 'create',
          ...target,
        },
        context.recordDocumentChange
      );
    return createColumns(
      db,
      projectId,
      {
        ...target,
        columns: readFileContent(command.file, cliCreateSpecs, file).map(spec => ({
          ...spec,
          ...allowSimilar,
        })),
      },
      context.recordDocumentChange
    );
  }
  if (command.kind === 'column') {
    const message = command.message(table, file);
    // 权限、预览和实际变更必须指向同一字段。文件中的嵌套引用仍使用稳定 ID。
    if ('columnId' in message.request)
      message.request.columnId = resolveColumn(readLayout(db, table), message.request.columnId).columnId;
    const problem = agentColumnChangeProblem(db, message);
    if (problem) return { ok: false as const, ...problem };
    const receipt = executeColumnMessage(
      db,
      projectId,
      message,
      context.recordDocumentChange,
      recorder && message.op === 'columnChange' && message.request.kind === 'duplicate'
        ? rowsFor(db, projectId).access.records.duplicateField
        : undefined
    );
    if (receipt.ok && 'column' in receipt.result) {
      // 改型后的列投影只供界面的编辑列对话框接着编辑；命令行要看列定义读整张表的结构。
      return { ok: true as const, result: { ...receipt.result, column: undefined } };
    }
    if (receipt.ok && 'unclaimableOptionIds' in receipt.result && receipt.result.options) {
      const {options,unclaimableOptionIds}=receipt.result;
      return {ok:true as const,result:{...receipt.result,options:toTaskOptions(options,unclaimableOptionIds)}};
    }
    return receipt;
  }
  if (command.kind === 'view') {
    const layout = readLayout(db, table);
    return {
      ok: true as const,
      result: { revision: layout.revision, view: viewProjection(layout, command.viewId).view },
    };
  }
  if (command.kind === 'layout') {
    const layout = readLayoutWithSources(db, table);
    // 与默认网格和 read rows 使用同一个视图顺序。隐藏列也属于表结构，按绑定顺序列在末尾。
    const visible = viewProjection(layout).columns;
    const visibleIds = new Set(visible.map(column => column.columnId));
    const hidden = layout.columns.filter(column => !visibleIds.has(column.columnId));
    const columns = [...visible, ...hidden].map(column =>
      column.taskRole === 'status'
        ? { ...column, options: toTaskOptions(column.options ?? [], column.unclaimableOptionIds) }
        : column
    );
    return {
      ok: true as const,
      result: {
        tableId: table,
        ...layout,
        columns,
        ...describeAgentRules(layout),
        ...describeSourceLocks(layout),
      },
    };
  }
  if (
    command.kind === 'viewAdd' ||
    command.kind === 'viewUpdate' ||
    command.kind === 'viewReorder' ||
    command.kind === 'viewDelete'
  ) {
    let change: ViewChange;
    switch (command.kind) {
      case 'viewAdd':
        change = {
          kind: 'add',
          view: newView(readLayout(db, table), readFileContent(command.file, newViewSchema, file)),
        };
        break;
      case 'viewUpdate':
        change = {
          kind: 'update',
          id: command.viewId,
          patch:
            command.file === undefined
              ? { coverColumnId: undefined }
              : readFileContent(command.file, viewPatchSchema, file),
        };
        break;
      case 'viewReorder':
        change = { kind: 'reorder', ids: readFileContent(command.file, viewOrderSchema, file) };
        break;
      case 'viewDelete':
        change = { kind: 'remove', id: command.viewId };
        break;
    }
    const next = editLayout(
      db,
      projectId,
      table,
      command.revision,
      change,
      context.recordDocumentChange
    );
    return {
      ok: true as const,
      result: { tableId: table, revision: next.revision, views: readLayout(db, table).views },
    };
  }
  const runtime = rowsFor(db, projectId);
  const ingestCaller = {
    conversationId: context.conversationId,
    agentRunId: context.agentRunId,
    externalSender: context.externalSender,
  };
  switch (command.kind) {
    case 'ingestPreview':
      return {
        ok: true as const,
        result: previewIngestBatch(
          runtime,
          table,
          command.rule,
          readFileContent(command.file, ingestPayloadSchema, file),
          ingestCaller
        ),
      };
    case 'ingestCommit':
      return commitIngestBatch(
        runtime,
        table,
        command.rule,
        command.batchId,
        readFileContent(command.file, ingestPayloadSchema, file),
        ingestCaller,
        context.signal
      );
    case 'upsert':
      return upsertRows(runtime, table, command.key, readFileContent(command.file, upsertInput, file),
        context.conversationId, command.intent, context.signal);
    case 'setColumn':
      return setColumnValues(
        runtime,
        {
          containerId: table,
          columnId: resolveColumn(runtime.layoutFor(table), command.columnId).columnId,
          ...readFileContent(command.file, setColumnInput, file),
        },
        { kind: 'cli', conversationId: context.conversationId },
        context.signal
      );
    case 'createLinkedRow':
      return createLinkedRow(runtime, {
        containerId: table,
        columnId: resolveColumn(runtime.layoutFor(table), command.columnId).columnId,
        rowId: command.rowId,
        expectedVersion: command.expectedVersion,
        targetTableId: tableId(command.targetTable, projectId),
        title: command.title,
      }, { conversationId: context.conversationId });
    case 'duplicateRow':
      return duplicateRow(
        runtime,
        { containerId: table, rowId: command.rowId, expectedVersion: command.expectedVersion },
        { conversationId: context.conversationId }
      );
    case 'backlinks':
      return {
        ok: true as const,
        result: await runtime.source.readBacklinks(table, command.rowId),
      };
    case 'rows':
    case 'statistics':
    case 'groups':
    case 'find': {
      const layout = runtime.layoutFor(table);
      const { view, columns } = viewProjection(layout, command.viewId);
      const asOf =
        (command.kind === 'rows' && command.window.kind === 'cursor'
          ? readCursorTime(command.window.after)
          : undefined) ?? Date.now();
      const query = {
        containerId: table,
        groupDateUnit: view?.group?.dateUnit,
        groupOrder: view?.group?.order,
        sorts: view?.order.sorts ?? [],
        asOf,
        filter: atQueryTime(view?.filter, asOf),
      };
      const notices = view?.invalidReferences ? { invalidReferences: view.invalidReferences } : {};
      if (command.kind === 'statistics')
        return { ok: true as const, result: await runtime.source.statistics(query) };
      const groupKey = command.kind === 'groups' ? undefined : command.groupKey;
      function groupColumnId() {
        if (view?.group) return view.group.columnId;
        const missing = view?.invalidReferences?.find(r => r.usage === 'group');
        throw new Error(
          missing ? `分组字段「${missing.label}」已失效。` : '当前视图未设置分组列。'
        );
      }
      if (command.kind === 'groups')
        return {
          ok: true as const,
          result: { ...(await runtime.source.groups(query, groupColumnId())), ...notices },
        };
      const scoped = {
        ...query,
        group: groupKey !== undefined ? { columnId: groupColumnId(), key: groupKey } : undefined,
      };
      if (command.kind === 'find') {
        const columnIds =
          command.columnIds?.map(key => resolveColumn(layout, key).columnId) ??
          columns.filter(c => isFindableColumn(c.type)).map(c => c.columnId);
        if (!columnIds.length)
          throw new Error(
            '此视图中暂无可查找的可见列，请使用 --field 指定本表中支持查找的列。'
          );
        const found = await runtime.source.find(scoped, {
          columnIds,
          text: command.text,
          fromIndex: command.fromIndex,
          limit: command.limit,
        });
        const titleColumnId = titleField(layout.columns);
        return {
          ok: true as const,
          result: {
            ...found,
            matches: await findMatches(runtime.source, scoped, found.indices, titleColumnId),
            ...notices,
          },
        };
      }
      const page = await runtime.source.readWindow({
        ...scoped,
        columnIds: columns.map(c => c.columnId),
        window: command.window,
      });
      const readable = withDisplayText(page.rows, columns, runtime.access);
      return {
        ok: true as const,
        result: {
          ...page,
          ...readable,
          // 每格来源约 250 字节，成页读时比内容本身还大；只有要追来源时才用 --sources 带上。
          rows: command.sources
            ? readable.rows
            : readable.rows.map(({ sources: _omitted, ...row }) => row),
          ...notices,
        },
      };
    }
    case 'row':
      return db
        .transaction(() => {
          const layout = runtime.layoutFor(table),
            row = runtime.access.records.read(command.rowId);
          if (!row || row.containerId !== table)
            return {
              ok: false as const,
              code: 'record_unavailable',
              message: '目标记录已不在本表中。',
            };
          // 只在追溯来源时查询每格的写入者。清格也有来源，要和格值在同一个读事务里取。
          const { access } = runtime;
          const { columns } = layout;
          const title = relationTitles(db, access.records);
          const detail = command.sources
            ? projectRow(
                row,
                columns,
                access,
                title,
                access.records.readCellSources(table, [row.id], columns.map(c => c.columnId))
              )
            : { ...projectRowValues(row, columns, access, title), inTrash: row.inTrash };
          const {
            columnLabels,
            rows: [projected],
          } = withDisplayText([detail], columns, access);
          // 任务行带上交付说明、退回意见和通过时留的话，Agent 不用另找交接历史。
          // 回收站里的行也能读，但它已不是活动任务，没有交接历史可给。
          const notes = !row.inTrash && taskBindings(layout)
            ? { taskNotes: readTaskNotes(db, projectId, runtime.access.records, table, row.id, 'cli') }
            : {};
          return {
            ok: true as const,
            result: { ...projected, positionKey: row.positionKey, columnLabels, ...notes },
          };
        })
        .deferred();
    case 'batch':
      return writeRowBatch(
        runtime,
        table,
        readFileContent(command.file, z.array(z.unknown()), file),
        command.mode,
        context.signal,
        cli
      );
    case 'single':
      return writeRowBatch(runtime, table, [command.item], 'atomic', context.signal, cli);
    case 'add':
      return writeRowBatch(
        runtime,
        table,
        [{ op: 'add', cells: file }],
        'atomic',
        context.signal,
        cli
      );
  }
}

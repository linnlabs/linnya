import { claimEndOptions } from '../tasks/messages';
import { JsonValueSchema } from '@app/schemas';
import { z } from 'zod';
import { viewChangeSchema, visibleColumnSchema, viewSettingsSchema } from '../baseDocument/layout';
const id = z.string().min(1),
  version = z.int().nonnegative(),
  container = z.strictObject({ containerId: id });
const address = z.strictObject({ rowId: id, columnId: id });
const cell = address.extend({ expectedVersion: version, value: JsonValueSchema });
const expectedCell = cell.extend({ expectedValue: JsonValueSchema.optional() });
const row = container.extend({ rowId: id, expectedVersion: version });
const batch = container.extend({ rows: z.array(row.omit({ containerId: true })) });
export const setColumnInput = z.strictObject({ rows: batch.shape.rows, value: JsonValueSchema });
const claimEnds = z.record(id, claimEndOptions).optional();
const paste = container.extend({ cells: z.array(cell) });
export const gridMessageSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('editView'),
    request: container.extend({ expectedLayoutRevision: version, change: viewChangeSchema }),
  }),
  z.strictObject({
    op: z.literal('moveBoardCard'),
    request: container.extend({ ...expectedCell.shape, afterRowId: id.nullable() }),
    claimEnd: claimEndOptions.optional(),
  }),
  z.strictObject({
    op: z.literal('saveViewSettings'),
    request: container.extend({
      viewId: id.nullable(),
      expectedLayoutRevision: version,
      patch: viewSettingsSchema,
    }),
  }),
  z.strictObject({
    op: z.literal('adoptImage'),
    request: container.extend({ bytes: z.base64().min(1), fileName: z.string().min(1).optional() }),
  }),
  z.strictObject({
    op: z.literal('imageChoices'),
    request: container.extend({ query: z.string(), afterAssetId: id.optional() }),
  }),
  z.strictObject({ op: z.literal('imageThumbnail'), request: container.extend({ assetId: id }) }),
  z.strictObject({ op: z.literal('assigneeAgents'), request: container }),
  z.strictObject({
    op: z.literal('relationTables'),
    request: container.extend({ columnId: id.optional() }),
  }),
  z.strictObject({
    op: z.literal('relationCandidates'),
    request: container.extend({ columnId: id, query: z.string(), rowId: id.optional() }),
  }),
  z.strictObject({
    op: z.literal('addRow'),
    request: container.extend({
      afterRowId: id.nullable(),
      cells: z.record(id, JsonValueSchema).optional(),
    }),
  }),
  z.strictObject({
    op: z.literal('createLinkedRow'),
    request: row.extend({
      columnId: id,
      targetTableId: id,
      title: z.string().trim().min(1),
      expectedValue: JsonValueSchema.optional(),
    }),
  }),
  z.strictObject({
    op: z.literal('appendRow'),
    request: container.extend({ cells: z.record(id, JsonValueSchema).optional() }),
  }),
  z.strictObject({
    op: z.literal('setColumnValues'),
    claimEnds,
    request: batch.extend({ columnId: id, value: JsonValueSchema }),
  }),
  z.strictObject({ op: z.literal('deleteRows'), request: batch }),
  z.strictObject({ op: z.literal('restoreRows'), request: batch }),
  z.strictObject({
    op: z.literal('moveRows'),
    request: batch.extend({ afterRowId: id.nullable() }),
  }),
  z.strictObject({ op: z.literal('restoreRow'), request: row }),
  z.strictObject({ op: z.literal('duplicateRow'), request: row }),
  z.strictObject({ op: z.literal('deleteRow'), request: row }),
  z.strictObject({ op: z.literal('moveRow'), request: row.extend({ afterRowId: id.nullable() }) }),
  z.strictObject({ op: z.literal('writeCellChunks'), request: paste }),
  z.strictObject({
    op: z.literal('writeCells'),
    claimEnds,
    request: container.extend({ cells: z.array(expectedCell) }),
  }),
  z.strictObject({
    op: z.literal('saveViewColumns'),
    request: container.extend({
      viewId: id.nullable(),
      expectedLayoutRevision: version,
      visibleColumns: z.array(visibleColumnSchema),
    }),
  }),
]);
export type GridMessage = z.infer<typeof gridMessageSchema>;
const conflict = z.strictObject({ rowId: id, title: z.string().nullable() });
const failure = z.strictObject({ ok: z.literal(false), code: id, message: id });
// 界面按 version 判断能否撤销；记录端口和 CLI 用 revision 表示同一行版本冲突。
const rowFailureCode = id.transform(code =>
  code === 'revision_conflict' ? 'version_conflict' : code
);
const rowFailure = failure.extend({ code: rowFailureCode, conflict: conflict.optional() });
export const rowEditSchema = z.discriminatedUnion('ok', [
  rowFailure,
  z.strictObject({ ok: z.literal(true), result: z.strictObject({ rowId: id, version }) }),
]);
export const linkedRowSchema = z.discriminatedUnion('ok', [
  rowFailure,
  z.strictObject({ ok: z.literal(true), result: z.strictObject({ targetRowId: id, version }) }),
]);
const writtenRows = z.strictObject({
  ok: z.literal(true),
  result: z.array(z.strictObject({ rowId: id, version })),
});
const batchFailure = rowFailure.extend({ conflicts: z.array(address).optional() });
export const rowBatchSchema = z.discriminatedUnion('ok', [batchFailure, writtenRows]);
export const setColumnResult = z.discriminatedUnion('ok', [
  failure.extend({
    conflict: conflict.optional(),
    rowId: id.optional(),
    issues: z.array(z.strictObject({ rowId: id, code: id })).optional(),
  }),
  writtenRows,
]);
export const savedColumnsSchema = z.discriminatedUnion('ok', [
  failure,
  z.strictObject({
    ok: z.literal(true),
    result: z.strictObject({ viewId: id, revision: version }),
  }),
]);
export const pasteReceiptSchema = z.discriminatedUnion('ok', [
  rowFailure.extend({ cells: z.array(address.extend({ code: rowFailureCode })) }),
  z.strictObject({
    ok: z.literal(true),
    result: z.array(address.extend({ version, value: JsonValueSchema })),
  }),
]);

export const chunkReceiptSchema = z.discriminatedUnion('ok', [
  batchFailure.extend({ committedRows: version, rowId: id.optional(), columnId: id.optional() }),
  z.strictObject({ ok: z.literal(true), result: z.strictObject({ committedRows: version }) }),
]);

export const tableChoices = z.array(z.strictObject({ id, name: id }));
export const relationChoices = z.array(
  z.strictObject({ kind: z.enum(['record', 'document']), id, title: id, subtitle: id })
);

export const agentChoices = z.array(z.strictObject({ id, displayName: id }));

export const assetId = id;
export const imageChoices = z.strictObject({
  items: z.array(z.strictObject({ assetId: id, originalName: id.nullable() })),
  nextAfterAssetId: id.nullable(),
});

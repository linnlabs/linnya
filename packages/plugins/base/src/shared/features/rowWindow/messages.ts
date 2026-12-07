import { JsonValueSchema, ProjectFieldConditionSchema } from '@app/schemas';
import { z } from 'zod';
export const rowInvoke = 'base:rows';
export const rowChanged = 'base:row-changed';
const id = z.string().min(1),
  index = z.int().nonnegative();
export const sortSchema = z.strictObject({ columnId: id, direction: z.enum(['asc', 'desc']) });
export const filterSchema = z.strictObject({
  match: z.enum(['all', 'any']),
  conditions: z.array(ProjectFieldConditionSchema),
});
export const querySchema = z.strictObject({
  containerId: id,
  sorts: z.array(sortSchema),
  filter: filterSchema.optional(),
});
const limit = z.int().positive();
const windowSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('range'), start: index, limit }),
  z.strictObject({ kind: z.literal('cursor'), after: id, limit }),
]);
export const windowRequestSchema = querySchema.extend({
  window: windowSchema,
  columnIds: z.array(id),
});
const cellWrite = z.strictObject({
  containerId: id,
  rowId: id,
  columnId: id,
  expectedVersion: index,
  value: JsonValueSchema,
});
export const backlinksResult = z.array(z.object({ id, fieldId: id }));
export const rowMessageSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('backlinks'),
    request: z.strictObject({ containerId: id, rowId: id.optional() }),
  }),
  z.strictObject({ op: z.literal('layout'), request: z.strictObject({ containerId: id }) }),
  z.strictObject({ op: z.literal('window'), request: windowRequestSchema }),
  z.strictObject({ op: z.literal('count'), request: querySchema }),
  z.strictObject({ op: z.literal('locate'), request: querySchema, rowId: id }),
  z.strictObject({ op: z.literal('write'), request: cellWrite }),
]);
export const rowSchema = z.strictObject({
  rowId: id,
  version: index,
  cells: z.record(z.string(), JsonValueSchema),
  inTrash: z.boolean(),
  sources: z.record(
    id,
    z
      .discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('user') }),
        z.strictObject({ kind: z.literal('run'), runId: z.string() }),
        z.strictObject({
          kind: z.literal('generation'),
          batchId: z.string(),
          modelId: z.string(),
          inputRevision: z.int(),
          settingsRevision: z.int(),
        }),
      ])
      .nullable()
  ),
  presentation: z
    .record(
      id,
      z.strictObject({ text: z.string(), sortKey: z.union([z.string(), z.number(), z.null()]) })
    )
    .optional(),
});
export const pageSchema = z.strictObject({
  start: index,
  rows: z.array(rowSchema),
  nextCursor: id.nullable(),
});
export const countSchema = index;
export const changeSchema = z.strictObject({ containerId: id, rowId: id, version: index });
export const writeReceiptSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    result: z.strictObject({ rowId: id, columnId: id, version: index }),
  }),
  z.strictObject({
    ok: z.literal(false),
    code: z.enum(['version_conflict', 'invalid_value', 'not_found']),
    message: z.string(),
  }),
]);

export const changesSchema = z.strictObject({
  changes: z.array(changeSchema),
  targetsChanged: z.literal(true).optional(),
});

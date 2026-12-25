import { SemanticRecordCellSourceSchema } from '@app/schemas/semantic-field-values';
import { SEMANTIC_OPTION_COLORS, SemanticTargetSchema } from '@app/schemas/semantic-field-values';
import { claimEndOptions, taskRow } from '../tasks/messages';
import { filterSchema } from './conditions';
import { JsonValueSchema } from '@app/schemas';
import { BASE_GROUP_ORDERS } from '../../definitions/view';
import { z } from 'zod';
export const rowInvoke = 'base:rows';
export const rowChanged = 'base:row-changed';
const id = z.string().min(1),
  index = z.int().nonnegative();
export const sortSchema = z.strictObject({ columnId: id, direction: z.enum(['asc', 'desc']) });
export const groupKey = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  SemanticTargetSchema,
  z.strictObject({ kind: z.literal('unavailable') }),
]);
const version = z.strictObject({
  dataRevision: index,
  definitionRevision: index,
  orderRevision: index,
});
export const groupsResult = z.strictObject({
  groups: z.array(
    z.strictObject({ key: groupKey, count: index, label: z.string().nullable().optional() })
  ),
  version,
});
export const statisticsResult = z.strictObject({
  count: index,
  columns: z.record(
    id,
    z.strictObject({
      filled: index,
      unfilled: index,
      numeric: z
        .strictObject({
          sum: z.number(),
          min: z.number().nullable(),
          max: z.number().nullable(),
          average: z.number().nullable(),
        })
        .optional(),
    })
  ),
});
export const findResult = z.strictObject({ indices: z.array(index), version });
const search = z.strictObject({
  columnIds: z.array(id).min(1),
  text: id,
  fromIndex: index,
  limit: z.int().positive(),
});
export const querySchema = z.strictObject({
  containerId: id,
  sorts: z.array(sortSchema).max(3),
  asOf: z.int().optional(),
  groupDateUnit: z.enum(['day', 'week', 'month']).optional(),
  groupOrder: z.enum(BASE_GROUP_ORDERS).optional(),
  group: z.strictObject({ columnId: id, key: groupKey }).optional(),
  filter: filterSchema.optional(),
});
export const orderedRowIdsSchema = z.array(id);
export const visibleGroups = z.strictObject({ columnId: id, keys: z.array(groupKey) });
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
  expectedValue: JsonValueSchema.optional(),
});
export const backlinksResult = z.array(
  z.object({
    id,
    fieldId: id,
    fieldLabel: z.string().optional(),
    source: z
      .object({
        projectId: id,
        containerId: id,
        rowId: id,
        tableName: z.string(),
        rowTitle: z.string(),
        side: z
          .object({ text: z.string(), color: z.enum(SEMANTIC_OPTION_COLORS).nullable() })
          .optional(),
        staleSince: index.nullable().optional(),
      })
      .optional(),
  })
);
const historyText = z.string();
export const historyResult = z.object({
  projectId: id,
  entries: z.array(
    z.object({
      entryId: index,
      at: index,
      action: z.enum(['create', 'set_props', 'trash', 'restore', 'revoke_claim']),
      actor: z.object({
        kind: z.enum(['user', 'agent', 'plugin', 'external', 'automation']),
        name: z.string().nullable(),
        conversationId: id.nullable(),
      }),
      columnIds: z.array(id),
      changes: z
        .array(
          z.object({
            columnId: id,
            label: z.string().nullable(),
            beforeText: historyText,
            afterText: historyText,
            before: JsonValueSchema.nullable(),
            restorable: z.boolean(),
          })
        )
        .nullable(),
    })
  ),
  truncated: z.boolean(),
});
export const rowMessageSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('history'),
    request: z.strictObject({ containerId: id, rowId: id }),
  }),
  z.strictObject({
    op: z.literal('backlinks'),
    request: z.strictObject({ containerId: id, rowId: id.optional() }),
  }),
  z.strictObject({
    op: z.enum(['watch', 'unwatch']),
    request: z.strictObject({ containerId: id, subscriptionId: id }),
  }),
  z.strictObject({ op: z.literal('layout'), request: z.strictObject({ containerId: id }) }),
  z.strictObject({
    op: z.literal('delta'),
    request: windowRequestSchema,
    known: z.array(z.strictObject({ rowId: id, version: index })),
  }),
  z.strictObject({ op: z.literal('window'), request: windowRequestSchema }),
  z.strictObject({ op: z.literal('statistics'), request: querySchema, columnIds: z.array(id).optional() }),
  z.strictObject({ op: z.literal('groups'), request: querySchema, columnId: id }),
  z.strictObject({ op: z.literal('find'), request: querySchema, search }),
  z.strictObject({ op: z.literal('count'), request: querySchema }),
  z.strictObject({
    op: z.literal('orderRows'),
    request: querySchema.omit({ group: true }),
    rowIds: orderedRowIdsSchema,
    groups: visibleGroups.optional(),
  }),
  z.strictObject({ op: z.literal('locate'), request: querySchema, rowId: id }),
  z.strictObject({ op: z.literal('write'), request: cellWrite, claimEnd: claimEndOptions.optional() }),
]);
export const rowSchema = z.strictObject({
  task: taskRow.optional(),
  rowId: id,
  version: index,
  cells: z.record(z.string(), JsonValueSchema),
  inTrash: z.boolean(),
  sources: z.record(id, SemanticRecordCellSourceSchema.nullable()),
  presentation: z
    .record(
      id,
      z.strictObject({
        text: z.string(),
        sortKey: z.union([z.string(), z.number(), z.null()]),
        relationItems: z.array(
          SemanticTargetSchema.extend({ title: z.string(), inTrash: z.boolean().optional() })
        ).optional(),
      })
    )
    .optional(),
});
export const pageSchema = z.strictObject({
  start: index,
  rows: z.array(rowSchema),
  nextCursor: id.nullable(),
});
export const deltaSchema = pageSchema
  .omit({ rows: true })
  .extend({ rowIds: z.array(id), updates: z.array(rowSchema) });
export const countSchema = index;
export const changeSchema = z.strictObject({ containerId: id, rowId: id, version: index });
export const writeReceiptSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    result: z.strictObject({ rowId: id, columnId: id, version: index }),
  }),
  z.strictObject({
    ok: z.literal(false),
    code: z.enum([
      'version_conflict',
      'invalid_value',
      'not_found',
      'unique_conflict',
      'source_column_locked',
    ]),
    message: z.string(),
    conflict: z.strictObject({ rowId: id, title: z.string().nullable() }).optional(),
  }),
]);

export const changesSchema = z.strictObject({
  subscriptionId: id,
  rows: z.array(changeSchema).nullable(),
  definitionChanged: z.boolean(),
  relationTargetsChanged: z.boolean(),
});

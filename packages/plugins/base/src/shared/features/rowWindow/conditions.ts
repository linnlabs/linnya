import { ProjectFieldConditionSchema } from '@app/schemas';
import {
  SemanticTargetSchema,
  type SemanticRecordCondition,
} from '@app/schemas/semantic-field-values';
import { z } from 'zod';
import type { BaseView } from '../../definitions/view';

const id = z.string().min(1);
const operand = z.union([z.number(), z.string()]);
const field = z.strictObject({ fieldId: id });
const condition = z.discriminatedUnion('kind', [
  field.extend({ kind: z.literal('equals'), value: z.union([operand, z.boolean()]) }),
  field.extend({ kind: z.enum(['not_equals', 'gt', 'lt']), value: operand }),
  field.extend({ kind: z.literal('due'), asOf: z.int() }),
  field.extend({ kind: z.literal('checked'), value: z.boolean() }),
  field.extend({ kind: z.enum(['contains', 'not_contains']), value: z.string() }),
  field.extend({ kind: z.literal('between'), min: operand, max: operand }),
  field.extend({ kind: z.enum(['empty', 'not_empty']) }),
  field.extend({ kind: z.enum(['any_of', 'none_of']), optionIds: z.array(id).min(1) }),
  field.extend({ kind: z.literal('references'), target: SemanticTargetSchema }),
  field.extend({
    kind: z.literal('actor_is'),
    actor: z.union([
      z.strictObject({ kind: z.enum(['agent', 'user']), id }),
      z.strictObject({ kind: z.enum(['external', 'automation', 'plugin']) }),
    ]),
  }),
]) satisfies z.ZodType<SemanticRecordCondition>;
const kind = z.enum(['all', 'any']);
const relativeDates = z
  .array(
    z.union([
      field.extend({ period: z.enum(['today', 'this_week', 'this_month', 'overdue']) }),
      field.extend({ period: z.enum(['next_days', 'past_days']), days: z.int().positive() }),
    ])
  )
  .optional();
const child = z.strictObject({ kind, terms: z.array(condition), relativeDates });
export const filterSchema: z.ZodType<BaseView['filter']> = z.union([
  z.strictObject({ kind, terms: z.array(z.union([condition, child])), relativeDates }),
  z.strictObject({ match: kind, conditions: z.array(ProjectFieldConditionSchema) }),
]);
export function filterFields(filter: BaseView['filter']) {
  if ('conditions' in filter) return filter.conditions.map(c => c.field);
  return [
    ...(filter.relativeDates ?? []).map(c => c.fieldId),
    ...filter.terms.flatMap(t =>
      'terms' in t ? [...t.terms, ...(t.relativeDates ?? [])].map(c => c.fieldId) : [t.fieldId]
    ),
  ];
}

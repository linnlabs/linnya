import * as z from 'zod';
import {
  COLOR_LOGIC_IDS,
  DIRECTION_BOLDNESS,
  DIRECTION_FAMILIES,
  DIRECTION_SCENARIOS,
  DirectionDrawRequestSchema,
  IMAGE_STRATEGY_IDS,
  TYPE_STRATEGY_IDS,
} from './directionContract';
import { COVER_COMPOSITION_IDS } from './coverComposition';

/** ppt_direction 的正式参数就是发方向请求本身。 */
export const PptDirectionToolArgsSchema = DirectionDrawRequestSchema;
export type PptDirectionToolArgs = z.infer<typeof PptDirectionToolArgsSchema>;

const NamedEntrySchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
}).strict();

/** 发出的是一个灵感：工具卡显示名称和一句话，基准按编号、版本和封面写法对账。 */
export const PptDirectionInspirationDataSchema = z.object({
  kind: z.literal('inspiration'),
  drawId: z.string().trim().min(1),
  scenario: z.enum(DIRECTION_SCENARIOS),
  boldness: z.enum(DIRECTION_BOLDNESS),
  inspiration: z.object({
    id: z.string().trim().min(1),
    version: z.number().int().positive(),
    name: z.string().trim().min(1),
    summary: z.string().trim().min(1),
  }).strict(),
  cover: NamedEntrySchema,
  alternatives: z.array(NamedEntrySchema).max(2),
  rejectedIds: z.array(z.string().trim().min(1)),
}).strict();

/** 场景还没有合适的灵感时（过渡期）发出的手法卡与各轴取值。 */
export const PptDirectionCardDataSchema = z.object({
  kind: z.literal('card'),
  drawId: z.string().trim().min(1),
  poolVersion: z.string().trim().min(1),
  scenario: z.enum(DIRECTION_SCENARIOS),
  boldness: z.enum(DIRECTION_BOLDNESS),
  card: z.object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    family: z.enum(DIRECTION_FAMILIES),
  }).strict(),
  colorLogic: z.enum(COLOR_LOGIC_IDS),
  hueBin: z.number().int().min(0).max(11).nullable(),
  typeStrategy: z.enum(TYPE_STRATEGY_IDS),
  imageStrategy: z.enum(IMAGE_STRATEGY_IDS),
  coverComposition: z.enum(COVER_COMPOSITION_IDS),
  motif: z.string().trim().min(1).nullable(),
  rejectedIds: z.array(z.string().trim().min(1)),
}).strict();

/** 工具卡与基准共用的轻量结果：只放身份与取值，说明文字在 observation 里。 */
export const PptDirectionToolDataSchema = z.discriminatedUnion('kind', [
  PptDirectionInspirationDataSchema,
  PptDirectionCardDataSchema,
]);
export type PptDirectionToolData = z.infer<typeof PptDirectionToolDataSchema>;

export const PptDirectionToolResultSchema = z.object({
  data: PptDirectionToolDataSchema,
  observation: z.string().trim().min(1),
}).strict();
export type PptDirectionToolResult = z.infer<typeof PptDirectionToolResultSchema>;

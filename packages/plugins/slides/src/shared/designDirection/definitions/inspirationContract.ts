import * as z from 'zod';
import { DIRECTION_FAMILIES, DIRECTION_SCENARIOS } from './directionContract';

/**
 * 灵感：一整套可以照用的视觉系统，由“说明 + 能运行的占位样张 + 元数据”组成。
 *
 * 和手法卡的区别：手法卡只讲方法，颜色、字体、构图由 Agent 自己定；灵感把颜色、字体和版面骨架
 * 一起给出，Agent 照用，只按内容挑页型。程序只读元数据（适配哪些场景、多大胆、要不要大量图片、
 * 封面有哪几种写法），说明和样张原样交给 Agent。
 *
 * 内置灵感放在插件资源 `resources/inspirations/<id>/`（inspiration.json、inspiration.md、sample.js），
 * 不打进 backend 入口包。
 */

const InspirationIdSchema = z.string().regex(/^[a-z][a-z0-9-]{1,47}$/u, '灵感编号只用小写字母、数字和连字符');

/** 每个场景的推荐权重：不写或 0 不进入该场景，3 最常用。 */
const InspirationScenarioWeightsSchema = z.partialRecord(
  z.enum(DIRECTION_SCENARIOS),
  z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
);

/**
 * 一种封面写法，对应样张里的一页（`slideKey`）。第一种是默认写法；
 * 程序按本机历史给出其中一种，其余页型照用。
 */
export const InspirationCoverSchema = z.object({
  id: InspirationIdSchema,
  name: z.string().trim().min(1).max(20),
  slideKey: z.string().trim().min(1).max(40),
}).strict();
export type InspirationCover = z.infer<typeof InspirationCoverSchema>;

/** 稿子离不开多少图片：`heavy` 多数页靠照片或实物；`some` 少数页有照片；`none` 基本不用照片。 */
export const INSPIRATION_IMAGE_USES = ['heavy', 'some', 'none'] as const;
export type InspirationImageUse = (typeof INSPIRATION_IMAGE_USES)[number];

/** 强调色从哪来：`fixed` 照用说明里的颜色；`photo` 从封面照片取色，只替换说明里写明的那一个颜色。 */
export const INSPIRATION_ACCENT_SOURCES = ['fixed', 'photo'] as const;
export type InspirationAccentSource = (typeof INSPIRATION_ACCENT_SOURCES)[number];

export const InspirationMetaSchema = z.object({
  id: InspirationIdSchema,
  /** 说明、样张或元数据改动后递增；稿子在 theme.direction 里记下用的是哪一版。 */
  version: z.number().int().positive(),
  name: z.string().trim().min(1).max(12),
  /** 一句话，给用户看的工具卡和给 Agent 的开头都用它。 */
  summary: z.string().trim().min(1).max(80),
  /** 同一批推荐的几个灵感分属不同家族，避免一个推荐、两个备选长得差不多。 */
  family: z.enum(DIRECTION_FAMILIES),
  scenarios: InspirationScenarioWeightsSchema,
  /** 1 稳妥、2 适中、3 大胆；与手法卡同一口径。 */
  boldness: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  imageUse: z.enum(INSPIRATION_IMAGE_USES),
  accent: z.enum(INSPIRATION_ACCENT_SOURCES),
  covers: z.array(InspirationCoverSchema).min(1).max(4),
}).strict().superRefine((meta, context) => {
  const ids = new Set(meta.covers.map((cover) => cover.id));
  const keys = new Set(meta.covers.map((cover) => cover.slideKey));
  if (ids.size !== meta.covers.length || keys.size !== meta.covers.length) {
    context.addIssue({ code: 'custom', path: ['covers'], message: '封面写法的 id 和 slideKey 都不能重复' });
  }
});
export type InspirationMeta = z.infer<typeof InspirationMetaSchema>;

/** 一个可以交给 Agent 的灵感：元数据加说明与样张原文。 */
export interface Inspiration {
  readonly meta: InspirationMeta;
  /** inspiration.md 原文。 */
  readonly guide: string;
  /** sample.js 原文：占位文字和占位图片，能直接编译。 */
  readonly sample: string;
}

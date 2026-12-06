import { z } from 'zod';

export const VisualRectSchema = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
const color = z.tuple([z.number(), z.number(), z.number()]).readonly();
export const VisualVectorPaintSchema = z.object({
  fill: z.string(), stroke: z.string(), color, background: color,
  strokeWidth: z.string(), strokeLinecap: z.string(), strokeLinejoin: z.string(), strokeDasharray: z.string(), strokeDashoffset: z.string(), vectorEffect: z.string(),
  opacity: z.string(), fillOpacity: z.string(), strokeOpacity: z.string(),
  transform: z.string(), visibility: z.string(), filter: z.string(), clipPath: z.string(), maskImage: z.string(),
});
export const VisualDocumentVectorSchema = z.object({
  id: z.string(), geometryKind: z.literal('document-reference-icon'), rect: VisualRectSchema,
  viewBox: VisualRectSchema, preserveAspectRatio: z.string().nullable(), transform: z.string().nullable(),
  childNames: z.array(z.string()), paint: VisualVectorPaintSchema,
  paths: z.array(z.object({ d: z.string().nullable(), transform: z.string().nullable(), paint: VisualVectorPaintSchema })),
});
export type VisualDocumentVector = z.infer<typeof VisualDocumentVectorSchema>;
export const VisualFontFactsSchema = z.object({ fontShorthand: z.string(), fontFamily: z.string(), fontSize: z.string(), fontStyle: z.string(),
  fontWeight: z.string(), fontStretch: z.string(), fontVariantNumeric: z.string(), fontQuery: z.string(), fontAvailable: z.boolean() });
const style = VisualFontFactsSchema.extend({ lineHeight: z.string(), letterSpacing: z.string(), direction: z.string(),
  fontFeatureSettings: z.string(), fontVariationSettings: z.string(), transform: z.string(), visibility: z.string(),
  color, background: color });
const glyph = { id: z.string(), text: z.string(), rects: z.array(VisualRectSchema), style };
const grapheme = z.discriminatedUnion('geometryKind', [
  z.object({ ...glyph, geometryKind: z.literal('range') }),
  z.object({ ...glyph, geometryKind: z.literal('marker-gutter'), marker: z.object({ listItem: VisualRectSchema, list: VisualRectSchema,
    firstLine: VisualRectSchema, paddingInlineStart: z.number().positive(), position: z.literal('outside'), listStyleType: z.literal('disc') }) }),
]);
export const VisualTextLayoutSchema = z.object({
  version: z.literal(4), dpr: z.number().positive(), fontsStatus: z.literal('loaded'), width: z.number().positive(),
  graphemes: z.array(grapheme),
  vectors: z.array(VisualDocumentVectorSchema),
  lines: z.array(z.object({ id: z.string(), rect: VisualRectSchema, graphemeIds: z.array(z.string()) })),
});
export type VisualTextLayout = z.infer<typeof VisualTextLayoutSchema>;
export type VisualRect = z.infer<typeof VisualRectSchema>;
export type VisualColor = readonly [number, number, number];
export interface VisualImage { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
export interface VisualInkMoment { mass: number; x: number; y: number }
export interface VisualMonochromePixels {
  readonly legacyMask: Uint8Array;
  /** 正数是同一fg/bg模型身份，0未准入，-1表示冲突或严格字簇覆盖。 */
  readonly structureOwner: Int32Array;
  readonly referenceContrast: Float64Array;
  readonly actualContrast: Float64Array;
}
export interface VisualStructureFacts {
  readonly model: 'per-pixel-qualified-rgb-mean';
  readonly union: number;
  readonly residual: number;
  readonly residualRatio: number;
  readonly modeledPixels: number;
}
export interface VisualCoverage {
  readonly model: 'contrast-max' | 'rgb-alpha-mean' | 'fixed-reference-glyph-weights';
  readonly referenceMass: number; readonly actualMass: number; readonly massRatio: number;
  readonly referenceCentroid: { readonly x: number; readonly y: number } | null;
  readonly actualCentroid: { readonly x: number; readonly y: number } | null;
  readonly positionDelta: number | null;
}
export const VISUAL_NEGATIVES = ['missing-han', 'missing-punctuation', 'missing-emoji', 'clip-last-line', 'shift-one-pixel', 'wrong-size', 'red-to-blue', 'emoji-hue', 'emoji-grayscale', 'non-text-stripe', 'missing-marker', 'text-opacity', 'missing-document-icon', 'document-icon-color', 'document-icon-shift'] as const;
export const VisualNegativeSchema = z.enum(VISUAL_NEGATIVES);
export type VisualNegative = z.infer<typeof VisualNegativeSchema>;

/**
 * 页面参考图的文字抗锯齿方式。Windows Chromium 的不透明 DOM 文字走 ClearType 彩色次像素，
 * 画布位图是透明 Canvas，只能灰阶；macOS 两边都是灰阶。由采集环境声明，不从图像猜。
 */
export type VisualReferenceAntialias = 'subpixel' | 'grayscale';

// 初始候选界限在GPU采集前固定。不能因某张Windows图未过而扩大；正/负例报告用于校准审阅。
// 唯一例外是下面的 subpixelGlyphCentroidPhysicalPx，由用户决定，理由写在该项旁边。
export const VISUAL_TEXT_LIMITS = Object.freeze({
  layoutPhysicalPx: 0.125,
  contrastFloor: 24,
  centroidPhysicalPx: 0.5,
  // 用户 2026-12-05 决定：参考图是彩色次像素、比较图是灰阶时，两种抗锯齿量出的小字形墨迹中心天然差约半个物理像素
  // （Windows 深色红纸上的“。”量到 0.50018），排版位置本身正确。只对这一类比较的单个字形放到 0.75；
  // 整行位置、文档图标和灰阶参考仍用 centroidPhysicalPx。用当次 Windows 截图核对过：8 个正例全过，15 个反例仍全部被拒。
  subpixelGlyphCentroidPhysicalPx: 0.75,
  massRatioMin: 0.7,
  massRatioMax: 1.35,
  graphemeResidualRatio: 0.2,
  lineResidualRatio: 0.05,
  solidColorDelta: 8,
  // 参考实色内核只取离前景4以内的像素，验收仍按solidColorDelta(8)：两者之间留出余量，参考像素恰在8上时，
  // 光栅1–2个色阶的差不会把“保住”翻成“没保住”。这是收紧取样，不是放宽验收界限。
  solidCoreDelta: 4,
  solidCoverage: 0.9,
  outsideColorDelta: 8,
});

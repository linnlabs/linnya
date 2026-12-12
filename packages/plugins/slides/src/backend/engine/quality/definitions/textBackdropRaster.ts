/**
 * 文字下方底图的渲染合同：quality 规划要画哪几张，inspection 编排调页面光栅化画出来再交回 quality。
 *
 * 照片、磨砂底图、图表、SVG 的像素 quality 自己算不出来；这些文字的对比度改读真实渲染的底图。
 * 底图只画文字下方的非文字层，所以读到的就是“字下面是什么颜色”，不会把字本身的笔画算进去。
 */

/** 一次底图渲染：同一页的文字尽量共用一张图。 */
export interface TextBackdropRenderPlan {
  readonly slideNumber: number;
  /**
   * 只画 zIndex 低于它的非文字层；取这批文字里最高的那个 zIndex。
   * 比批内某段文字高、又低于它的层都不碰那段文字的框，所以这张图在每段文字的框内都等于它自己的底。
   */
  readonly belowZIndex: number;
  readonly textNodeIds: readonly string[];
}

/** 渲染出的整页底图。 */
export interface TextBackdropRaster {
  readonly widthPx: number;
  readonly heightPx: number;
  /** 非预乘 RGBA，行优先，每像素 4 字节，覆盖整页。 */
  readonly rgba: Uint8Array;
}

/** 文字 nodeId → 它的底图；同一张图可以被多段文字共用。 */
export type TextBackdropRasters = ReadonlyMap<string, TextBackdropRaster>;

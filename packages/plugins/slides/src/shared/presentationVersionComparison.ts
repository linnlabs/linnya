import type { SlideBox } from './deckSpec/boxes';
import type { RenderSlideSize, SlideRenderModel } from './renderModel';

/** 一处改动在页面上的位置，单位英寸；rotate 与元素自身的旋转角一致（度）。 */
export interface PresentationComparisonMark extends SlideBox {
  readonly rotate?: number;
}

export interface PresentationComparisonVersion {
  readonly versionId: string;
  readonly createdAt: number;
  readonly slideSize: RenderSlideSize;
}

export interface PresentationComparedPage {
  readonly pageNumber: number;
  readonly slide: SlideRenderModel;
  readonly marks: readonly PresentationComparisonMark[];
}

/**
 * 两版里一页的对应关系。没变和只换了位置的页不带画面：界面只用一行字交代，
 * 几十页的文稿不必把每页的图片都送到前端。
 */
export type PresentationPageComparison =
  | { readonly kind: 'same'; readonly beforePageNumber: number; readonly afterPageNumber: number }
  | { readonly kind: 'moved'; readonly beforePageNumber: number; readonly afterPageNumber: number }
  | {
      readonly kind: 'changed';
      /** 页面元素没变时说明变的是什么；这两种情况画面上没有可圈的位置。 */
      readonly scope: 'content' | 'background' | 'notes';
      readonly before: PresentationComparedPage;
      readonly after: PresentationComparedPage;
    }
  | { readonly kind: 'added'; readonly after: PresentationComparedPage }
  | { readonly kind: 'removed'; readonly before: PresentationComparedPage };

/** 历史面板的逐页对比：before 总是较早的一版，after 总是较新的一版。 */
export interface PresentationVersionComparison {
  readonly before: PresentationComparisonVersion;
  readonly after: PresentationComparisonVersion;
  /** 用户选中的是哪一边。选中旧版时另一边是当前版本；选中当前版本时另一边是它的上一版。 */
  readonly selected: 'before' | 'after';
  /** 按较新一版的页序排列，已删除的页排在它原来的位置附近。 */
  readonly pages: readonly PresentationPageComparison[];
}

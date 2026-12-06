import type { CanvasCamera, CanvasCard, CanvasRectangle } from '../../../shared';

export interface CanvasMapLabelText {
  readonly text: string;
  readonly width: number;
}
export interface CanvasMapLabelCollisionIndex {
  blocksAnchor(x: number, y: number, lineHeight: number): boolean;
  intersects(bounds: CanvasRectangle): boolean;
  insert(bounds: CanvasRectangle): void;
}

export interface CanvasMapLabelNeighborIndex {
  /** 标题行 [y, y+height) 右侧 reach 以内最近一张卡的左边缘（屏幕 px）；没有则为 null。 */
  nearestRight(query: {
    readonly x: number;
    readonly y: number;
    readonly height: number;
    readonly reach: number;
    readonly owner: CanvasRectangle;
  }): number | null;
}

export interface CanvasMapLabelsInput {
  /** 有标题的卡，按展示优先序排列。 */
  readonly cards: readonly CanvasCard[];
  /** 截短标题时要让开的卡：全部卡片，含概览里保留缩略图、不出标题的图片卡。 */
  readonly obstacles: Iterable<CanvasCard>;
  readonly camera: CanvasCamera;
  readonly width: number;
  readonly height: number;
  readonly dark: boolean;
  readonly visible: boolean;
  readonly readTitle?: (card: CanvasCard) => string;
  readonly readOpacity?: (id: CanvasCard['id']) => number;
}
export type CanvasMapLabelsProjection = Pick<
  CanvasMapLabelsInput,
  'cards' | 'camera' | 'width' | 'height' | 'dark'
>;

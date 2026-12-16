import type { Container, Graphics, NineSliceSprite, Sprite } from 'pixi.js';
import type { CanvasMotionView } from '../CanvasSceneMotion';
import type { CanvasCardMarks } from '../canvasCardMarks';

export interface CanvasCardView extends CanvasMotionView {
  /** 卡片材质的投影，纸材质隐藏（纸的贴地阴影烘在纸面贴图里）。 */
  readonly shadow: NineSliceSprite;
  readonly background: NineSliceSprite;
  /** 独立于纸色的发丝边框（卡片材质和分区共用），深浅主题不随纸色变暗。 */
  readonly border: NineSliceSprite;
  readonly body: Container;
  readonly label: Sprite;
  /** 图片卡把位图裁在纸面里（内缩与圆角同纸面）；其他卡的正文有内边距，不需要常驻遮罩。 */
  paperClip: Graphics | null;
  visibleAfterRender: number;
  firstVisibleAfterRender: number;
  rasterScope: string | undefined;
  /** 状态印签与卡下标签；卡片带标签时才创建。 */
  marks: CanvasCardMarks | null;
}

/** 拖动和改尺寸预览只读取卡片显示副本的这几个字段。 */
export type CanvasCardPreviewView = Pick<
  CanvasCardView,
  'card' | 'container' | 'body' | 'paperClip'
>;
